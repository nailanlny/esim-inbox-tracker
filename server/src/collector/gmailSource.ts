import type { gmail_v1 } from "googleapis";
import { google } from "googleapis";
import { MailboxAccount } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { getGoogleOAuthClient } from "./googleOAuth";
import { RawEmailAttachment, RawEmailContent } from "./extractor";
import { decryptSecret, encryptSecret } from "../lib/secretBox";

export function isGmailAccountConnected(account: MailboxAccount): boolean {
  return Boolean(account.gmailRefreshToken);
}

function decodeMimePart(payload: gmail_v1.Schema$MessagePart | undefined): { text: string; html?: string } {
  let text = "";
  let html: string | undefined;

  function walk(part: gmail_v1.Schema$MessagePart | undefined) {
    if (!part) return;
    const data = part.body?.data;
    if (data && part.mimeType === "text/plain") {
      text += Buffer.from(data, "base64url").toString("utf-8");
    } else if (data && part.mimeType === "text/html") {
      html = (html ?? "") + Buffer.from(data, "base64url").toString("utf-8");
    }
    for (const child of part.parts ?? []) walk(child);
  }
  walk(payload);
  return { text, html };
}

function findHeader(headers: gmail_v1.Schema$MessagePartHeader[] | undefined, name: string): string | undefined {
  return headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? undefined;
}

// Attachments (including inline images like a QR code) can be nested arbitrarily deep in the
// MIME tree (e.g. multipart/related inside multipart/alternative) - walk the whole thing rather
// than only checking top-level parts.
function collectAttachmentParts(payload: gmail_v1.Schema$MessagePart | undefined): gmail_v1.Schema$MessagePart[] {
  const found: gmail_v1.Schema$MessagePart[] = [];
  function walk(part: gmail_v1.Schema$MessagePart | undefined) {
    if (!part) return;
    if (part.filename && (part.body?.attachmentId || part.body?.data)) found.push(part);
    for (const child of part.parts ?? []) walk(child);
  }
  walk(payload);
  return found;
}

async function fetchAttachmentContent(
  gmail: gmail_v1.Gmail,
  messageId: string,
  part: gmail_v1.Schema$MessagePart
): Promise<Buffer | undefined> {
  // Small attachments (like a QR code image) are usually inlined directly in body.data; larger
  // ones only carry an attachmentId and need a separate fetch.
  if (part.body?.data) return Buffer.from(part.body.data, "base64url");
  if (part.body?.attachmentId) {
    const { data } = await gmail.users.messages.attachments.get({
      userId: "me",
      messageId,
      id: part.body.attachmentId,
    });
    if (data.data) return Buffer.from(data.data, "base64url");
  }
  return undefined;
}

// Shared by fetchNewEmailsFromGmail (fetching a batch of unread messages) and
// fetchEmailByRfc822MessageId (re-fetching one specific message, e.g. for a backfill script) -
// both need the same full-message decode once they have a Gmail internal message id.
async function buildEmailFromMessageId(gmail: gmail_v1.Gmail, messageId: string): Promise<RawEmailContent> {
  const full = await gmail.users.messages.get({ userId: "me", id: messageId, format: "full" });
  const payload = full.data.payload;
  const headers = payload?.headers ?? undefined;
  const { text, html } = decodeMimePart(payload ?? undefined);

  const attachmentParts = collectAttachmentParts(payload ?? undefined);
  const attachments: RawEmailAttachment[] = await Promise.all(
    attachmentParts.map(async (p) => ({
      filename: p.filename ?? "attachment",
      contentType: p.mimeType ?? "application/octet-stream",
      content: await fetchAttachmentContent(gmail, messageId, p),
    }))
  );

  return {
    messageId: findHeader(headers, "Message-Id") || `gmail-${messageId}`,
    subject: findHeader(headers, "Subject") || "(no subject)",
    sender: findHeader(headers, "From") || "unknown",
    receivedAt: full.data.internalDate ? new Date(Number(full.data.internalDate)) : new Date(),
    text,
    html,
    attachments,
  };
}

export const GMAIL_FETCH_PER_POLL = 100;

// Gmail ids (per mailbox account) this process already handed to the Collector. A read message
// keeps matching `newer_than:1d` for a day; without this every 5-minute poll would download the
// whole day's mail again just to find it already logged. In memory only - after a restart the
// first polls re-fetch the last day once and processEmail's Message-ID dedup skips it.
const handledGmailMessages = new Map<string, number>();
const HANDLED_GMAIL_MESSAGE_TTL_MS = 2 * 24 * 60 * 60 * 1000;

function isGmailMessageHandled(accountId: string, gmailId: string): boolean {
  return handledGmailMessages.has(`${accountId}:${gmailId}`);
}

function markGmailMessageHandled(accountId: string, gmailId: string) {
  const now = Date.now();
  handledGmailMessages.set(`${accountId}:${gmailId}`, now);
  for (const [key, at] of handledGmailMessages) {
    if (now - at > HANDLED_GMAIL_MESSAGE_TTL_MS) handledGmailMessages.delete(key);
  }
}

// Gmail lists newest first: skip the handled ones, take the oldest `limit` of the rest.
export function pickGmailMessagesToFetch(
  newestFirstIds: string[],
  isHandled: (id: string) => boolean,
  limit: number
): string[] {
  return newestFirstIds
    .filter((id) => !isHandled(id))
    .reverse()
    .slice(0, limit);
}

async function listAllGmailMessageIds(gmail: gmail_v1.Gmail, q: string): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const { data } = await withRateLimitRetry(() =>
      gmail.users.messages.list({ userId: "me", q, maxResults: 500, pageToken })
    );
    for (const message of data.messages ?? []) if (message.id) ids.push(message.id);
    pageToken = data.nextPageToken ?? undefined;
  } while (pageToken);
  return ids;
}

function getGmailClient(account: MailboxAccount) {
  const oauth2Client = getGoogleOAuthClient();
  oauth2Client.setCredentials({ refresh_token: decryptSecret(account.gmailRefreshToken!) });
  return { gmail: google.gmail({ version: "v1", auth: oauth2Client }), oauth2Client };
}

// eSIM Collector: polls one Gmail mailbox account via the Gmail API
// (OAuth) instead of raw IMAP. Fetches unread messages; `onEmail` is awaited (it should durably
// record an outcome, e.g. an EmailLog row) *before* the UNREAD label is removed, mirroring the
// IMAP source's mark-after-processing order - a crash mid-batch leaves the message unread so
// it's retried next poll instead of silently lost.
//
// Query also includes `newer_than:1d`, not just `is:unread`: a message that gets marked read
// before this poll runs (opened in a phone's Gmail app, previewed, read by a human checking the
// inbox, etc.) would otherwise drop out of `is:unread` forever and never be seen again - no
// FAILED log, nothing, since the Collector would never even fetch it. Re-including the last day
// of mail (regardless of read state) catches those stragglers; `processEmail`'s Message-ID dedup
// (service.ts) makes re-fetching already-logged mail a cheap no-op, so this is safe to widen.
//
// Every page of the search is listed, not just the first one: Gmail lists newest first, and when a
// provider sends hundreds of barcodes in a day the first page can be all already-logged mail - the
// unread ones further down would never be reached. Messages this process
// already handled are skipped without a fetch, the rest go oldest first (so eSIM ids follow
// arrival order), at most GMAIL_FETCH_PER_POLL per poll so a "Sync Now" doesn't run for minutes -
// a bigger backlog drains over the next polls.
export async function fetchNewEmailsFromGmail(
  account: MailboxAccount,
  onEmail: (email: RawEmailContent) => Promise<void>
): Promise<number> {
  const { gmail, oauth2Client } = getGmailClient(account);

  const ids = await listAllGmailMessageIds(gmail, "is:unread OR newer_than:1d");
  const toFetch = pickGmailMessagesToFetch(ids, (id) => isGmailMessageHandled(account.id, id), GMAIL_FETCH_PER_POLL);

  let count = 0;
  for (const id of toFetch) {
    const email = await withRateLimitRetry(() => buildEmailFromMessageId(gmail, id));
    count += 1;
    await onEmail(email);
    await withRateLimitRetry(() =>
      gmail.users.messages.modify({ userId: "me", id, requestBody: { removeLabelIds: ["UNREAD"] } })
    );
    markGmailMessageHandled(account.id, id);
  }

  // googleapis can transparently mint a new access token from the refresh token; persist it so
  // future syncs don't have to re-mint one immediately, and so its expiry is visible in the UI.
  const credentials = oauth2Client.credentials;
  if (credentials.access_token && credentials.access_token !== decryptSecret(account.gmailAccessToken)) {
    await prisma.mailboxAccount.update({
      where: { id: account.id },
      data: {
        gmailAccessToken: encryptSecret(credentials.access_token),
        gmailTokenExpiry: credentials.expiry_date ? new Date(credentials.expiry_date) : null,
      },
    });
  }

  return count;
}

// Re-fetches one specific already-seen email by its RFC822 Message-ID header (not Gmail's own
// internal message id, which isn't stored on EmailLog) - used by one-off backfill scripts to
// reprocess an email that was logged before some extraction/storage rule existed yet. Read-only:
// unlike fetchNewEmailsFromGmail, this never touches the UNREAD label, since re-fetching a past
// message shouldn't affect its mailbox state.
export async function fetchEmailByRfc822MessageId(
  account: MailboxAccount,
  rfc822MessageId: string
): Promise<RawEmailContent | null> {
  const { gmail } = getGmailClient(account);

  const list = await gmail.users.messages.list({ userId: "me", q: `rfc822msgid:${rfc822MessageId}`, maxResults: 1 });
  const message = list.data.messages?.[0];
  if (!message?.id) return null;

  return buildEmailFromMessageId(gmail, message.id);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRateLimitError(err: unknown): boolean {
  const code = (err as { code?: number; status?: number })?.code ?? (err as { status?: number })?.status;
  return code === 403 || code === 429;
}

async function withRateLimitRetry<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (err) {
      if (!isRateLimitError(err) || attempt >= 5) throw err;
      await sleep(2000 * 2 ** attempt);
    }
  }
}

// Runs an arbitrary Gmail search (e.g. by sender/date range) and returns every matching message,
// regardless of its read/label state - used by one-off reconciliation scripts to audit a mailbox
// against what's already in EmailLog and catch anything the regular unread-based poll missed
// (see fetchNewEmailsFromGmail). Read-only: never touches labels.
//
// Each message (plus its attachments) is its own Gmail API call, so a wide search over a busy day
// easily runs into the "Units per minute per user" quota if fired back-to-back - paced with a
// small delay and retried with backoff on a rate-limit response, rather than aborting the whole
// batch on the first 403.
export async function searchGmailMessages(
  account: MailboxAccount,
  query: string,
  maxResults = 200
): Promise<RawEmailContent[]> {
  const { gmail } = getGmailClient(account);

  const list = await gmail.users.messages.list({ userId: "me", q: query, maxResults });
  const messages = list.data.messages ?? [];

  const emails: RawEmailContent[] = [];
  for (const message of messages) {
    if (!message.id) continue;
    emails.push(await withRateLimitRetry(() => buildEmailFromMessageId(gmail, message.id!)));
    await sleep(300);
  }
  return emails;
}
