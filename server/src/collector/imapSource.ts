import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { RawEmailContent } from "./extractor";

export interface ImapAccountConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
}

// eSIM Collector: polls one mailbox account's dedicated inbox for unread
// (UNSEEN) emails. `onEmail` is awaited (it should durably record an outcome, e.g. an EmailLog
// row) *before* the message is marked Seen - if the process crashes between fetching and
// recording, the email stays unread and gets retried on the next poll instead of being silently
// lost (marking Seen upfront, before processing, was the previous - riskier - behavior).
//
// Search also includes the last day of mail regardless of Seen state, not just UNSEEN: a message
// that gets marked Seen before this poll runs (opened from another mail client, a human checking
// the inbox, etc.) would otherwise drop out of the UNSEEN search forever and never be retried -
// see the matching comment on fetchNewEmailsFromGmail. `processEmail`'s Message-ID dedup makes
// re-fetching already-logged mail a cheap no-op.
export async function fetchNewEmailsFromImap(
  config: ImapAccountConfig,
  onEmail: (email: RawEmailContent) => Promise<void>
): Promise<number> {
  const client = new ImapFlow({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: {
      user: config.user,
      pass: config.password,
    },
    logger: false,
  });

  let count = 0;

  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const found = await client.search({ or: [{ seen: false }, { since: oneDayAgo }] });
      const uids = Array.isArray(found) ? found : [];

      for (const uid of uids) {
        const message = await client.fetchOne(uid, { source: true });
        if (!message || !message.source) continue;

        const parsed = await simpleParser(message.source);
        const email: RawEmailContent = {
          messageId: parsed.messageId || `imap-${uid}-${Date.now()}`,
          subject: parsed.subject || "(no subject)",
          sender: parsed.from?.text || "unknown",
          receivedAt: parsed.date || new Date(),
          text: parsed.text || "",
          html: typeof parsed.html === "string" ? parsed.html : undefined,
          attachments: (parsed.attachments || []).map((a) => ({
            filename: a.filename || "attachment",
            contentType: a.contentType,
            content: a.content,
          })),
        };

        count += 1;
        await onEmail(email);
        await client.messageFlagsAdd(uid, ["\\Seen"]);
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout();
  }

  return count;
}
