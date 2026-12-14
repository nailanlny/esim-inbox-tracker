import { MailboxAccount } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { collectorProviderSenders, IN_DEVICE_STATUSES, isCollectorProviderSender, isIgnoredCollectorSender } from "../constants";
import { nextEsimInternalId } from "../lib/internalId";
import { OPEN_BARCODE_REQUEST, recordBarcode } from "../lib/esimBarcode";
import { extractEsimData, RawEmailContent } from "./extractor";
import { fetchNewEmailsFromImap } from "./imapSource";
import { fetchNewEmailsFromGmail, isGmailAccountConnected } from "./gmailSource";
import { generateMockEmails } from "./mockSource";
import { decryptSecret } from "../lib/secretBox";

export interface SyncResult {
  emailsFetched: number;
  esimsCollected: number;
  failed: number;
  duplicates: number;
}

type ProcessOutcome = "SUCCESS" | "DUPLICATE" | "FAILED" | "IGNORED";

function isImapAccountConfigured(account: MailboxAccount): boolean {
  return Boolean(account.imapHost && account.imapUser && account.imapPassword);
}

// Records the outcome of processing one email. Wrapped in try/catch because two concurrent
// syncs for the same mailbox (e.g. a manual "Sync Now" racing the scheduled poll) could both
// pass the "not already logged" check for the same Message-ID before either commits - without
// this, the loser's unique-constraint violation would throw, aborting the rest of that sync
// batch and incorrectly flipping the mailbox to ERROR. On that race, defer to whichever side won.
async function recordEmailLog(data: {
  messageId: string;
  subject: string;
  sender: string;
  receivedAt: Date;
  result: ProcessOutcome;
  errorMessage?: string;
  esimId?: string;
  mailboxAccountId: string;
}): Promise<ProcessOutcome> {
  try {
    const log = await prisma.emailLog.create({ data });
    return log.result as ProcessOutcome;
  } catch {
    const existing = await prisma.emailLog.findUnique({ where: { messageId: data.messageId } });
    return (existing?.result as ProcessOutcome | undefined) ?? "FAILED";
  }
}

// Collector pipeline: poll email -> detect new -> extract -> validate & dedup -> store
export async function processEmail(email: RawEmailContent, mailboxAccountId: string): Promise<ProcessOutcome> {
  // Not an eSIM sender - skipped without a trace (no EmailLog, no Inventory record).
  if (isIgnoredCollectorSender(email.sender)) return "IGNORED";

  // Business rule: every email is processed exactly once, keyed by Message-ID
  const existingLog = await prisma.emailLog.findUnique({ where: { messageId: email.messageId } });
  if (existingLog) return existingLog.result as ProcessOutcome;

  // Not the provider's eSIM address - kept in Logs (so a provider changing its address shows up)
  // but never read for a barcode.
  if (!isCollectorProviderSender(email.sender)) {
    return recordEmailLog({
      messageId: email.messageId,
      subject: email.subject,
      sender: email.sender,
      receivedAt: email.receivedAt,
      result: "IGNORED",
      errorMessage: `Not sent by the eSIM provider (${collectorProviderSenders().join(", ")})`,
      mailboxAccountId,
    });
  }

  const extracted = extractEsimData(email);

  // No QR indicator at all (neither a QR image nor GSMA activation text) -> processing failed
  if (!extracted.hasQrAttachment) {
    return recordEmailLog({
      messageId: email.messageId,
      subject: email.subject,
      sender: email.sender,
      receivedAt: email.receivedAt,
      result: "FAILED",
      errorMessage: "Email has no QR code/attachment",
      mailboxAccountId,
    });
  }

  // No MSISDN at all - nothing to identify this eSIM by, so there's nothing useful to put in
  // Inventory. This only shows up in Logs for Ops to investigate.
  if (!extracted.msisdn) {
    return recordEmailLog({
      messageId: email.messageId,
      subject: email.subject,
      sender: email.sender,
      receivedAt: email.receivedAt,
      result: "FAILED",
      errorMessage: "Could not extract an MSISDN (phone number) from this email",
      mailboxAccountId,
    });
  }

  // A QR was found and the MSISDN is known, but nothing else could be extracted (no image
  // bytes, no LPA text, no ICCID, no provider reference number) - still recorded as a FAILED
  // eSIM in Inventory (instead of only a Logs entry) so Ops sees which phone number needs
  // follow-up, not just that some email failed. Whatever text fields the email did carry
  // (activation code, SM-DP+ Address, PUK) are kept - only the QR is missing.
  if (!extracted.qrImagePath && !extracted.qrCodeData && !extracted.iccid && !extracted.providerRef) {
    // A number the app already has: its new barcode arrived but couldn't be read. No second
    // (FAILED) record - flag the existing one so Ops uploads the barcode by hand.
    const known = await prisma.esim.findFirst({
      where: { msisdn: extracted.msisdn, status: { not: "DUPLICATE" } },
      orderBy: { createdAt: "desc" },
    });
    if (known) {
      const errorMessage = "New barcode email arrived but the QR couldn't be read - upload it manually";
      try {
        await flagUnreadableBarcode(known, errorMessage);
      } catch {
        // Still logged below - the flag is a convenience, the EmailLog is the record.
      }
      return recordEmailLog({
        messageId: email.messageId,
        subject: email.subject,
        sender: email.sender,
        receivedAt: email.receivedAt,
        result: "FAILED",
        errorMessage,
        esimId: known.id,
        mailboxAccountId,
      });
    }

    try {
      const internalId = await nextEsimInternalId();
      const esim = await prisma.esim.create({
        data: {
          internalId,
          msisdn: extracted.msisdn,
          provider: extracted.provider ?? "Provider X",
          activationCode: extracted.activationCode,
          smDpAddress: extracted.smDpAddress,
          puk: extracted.puk,
          receivedAt: email.receivedAt,
          status: "FAILED",
          sourceEmailRef: email.messageId,
          mailboxAccountId,
        },
      });

      await prisma.esimStatusHistory.create({
        data: { esimId: esim.id, toStatus: "FAILED", note: "QR code could not be read / incomplete data" },
      });

      return recordEmailLog({
        messageId: email.messageId,
        subject: email.subject,
        sender: email.sender,
        receivedAt: email.receivedAt,
        result: "FAILED",
        errorMessage: "QR code could not be read / incomplete data",
        esimId: esim.id,
        mailboxAccountId,
      });
    } catch (err) {
      return recordEmailLog({
        messageId: email.messageId,
        subject: email.subject,
        sender: email.sender,
        receivedAt: email.receivedAt,
        result: "FAILED",
        errorMessage: err instanceof Error ? err.message : "Unknown error while saving the eSIM",
        mailboxAccountId,
      });
    }
  }

  // Dedup: an ICCID/QR code may only be registered once. Not every provider
  // sends an ICCID (e.g. some providers only send a "No. Pendaftaran" reference), so fall back to
  // that provider reference number when ICCID is absent.
  let duplicate = extracted.iccid
    ? await prisma.esim.findUnique({ where: { iccid: extracted.iccid } })
    : extracted.providerRef
      ? await prisma.esim.findUnique({ where: { providerRef: extracted.providerRef } })
      : null;

  // A new barcode for a number the app already has (re-issued after its profile was taken out of a
  // phone) joins that number's record as its next barcode instead of becoming a second record.
  const existing = duplicate
    ? null
    : await prisma.esim.findFirst({
        where: { msisdn: extracted.msisdn, status: { not: "DUPLICATE" } },
        orderBy: { createdAt: "desc" },
      });
  // The same barcode sent again (e.g. a forwarded copy of a provider email without an ICCID to dedup on) is still a
  // duplicate, not a new barcode.
  const sameBarcodeAgain =
    existing &&
    (await prisma.esimBarcode.findFirst({
      where: {
        esimId: existing.id,
        OR: [
          ...(extracted.activationCode ? [{ activationCode: extracted.activationCode }] : []),
          ...(extracted.qrCodeData ? [{ qrCodeData: extracted.qrCodeData }] : []),
        ],
      },
    }));
  if (sameBarcodeAgain) duplicate = existing;

  // A duplicate (same ICCID/provider reference, or the same barcode sent again) is NOT a new
  // number: no second eSIM record (that would inflate the eSIM count, e.g. when a provider
  // re-sends a barcode). Only the email is logged as DUPLICATE, linked to the
  // original eSIM.
  if (duplicate) {
    return recordEmailLog({
      messageId: email.messageId,
      subject: email.subject,
      sender: email.sender,
      receivedAt: email.receivedAt,
      result: "DUPLICATE",
      esimId: duplicate.id,
      mailboxAccountId,
    });
  }

  if (existing) {
    try {
      const esimId = await attachNewBarcode(existing, extracted, email);
      return recordEmailLog({
        messageId: email.messageId,
        subject: email.subject,
        sender: email.sender,
        receivedAt: email.receivedAt,
        result: "SUCCESS",
        esimId,
        mailboxAccountId,
      });
    } catch (err) {
      return recordEmailLog({
        messageId: email.messageId,
        subject: email.subject,
        sender: email.sender,
        receivedAt: email.receivedAt,
        result: "FAILED",
        errorMessage: err instanceof Error ? err.message : "Unknown error while saving the new barcode",
        mailboxAccountId,
      });
    }
  }

  try {
    const internalId = await nextEsimInternalId();
    const status = "AVAILABLE";

    const esim = await prisma.esim.create({
      data: {
        internalId,
        msisdn: extracted.msisdn,
        iccid: extracted.iccid,
        providerRef: extracted.providerRef,
        provider: extracted.provider ?? "Provider X",
        qrCodeData: extracted.qrCodeData,
        qrImagePath: extracted.qrImagePath,
        activationCode: extracted.activationCode,
        smDpAddress: extracted.smDpAddress,
        puk: extracted.puk,
        receivedAt: email.receivedAt,
        status,
        sourceEmailRef: email.messageId,
        mailboxAccountId,
      },
    });

    await prisma.esimStatusHistory.create({
      data: { esimId: esim.id, toStatus: status, note: "Auto-created by eSIM Collector" },
    });
    await prisma.$transaction((tx) =>
      recordBarcode(tx, esim.id, { ...barcodeFields(extracted), sourceEmailRef: email.messageId, receivedAt: email.receivedAt })
    );

    return recordEmailLog({
      messageId: email.messageId,
      subject: email.subject,
      sender: email.sender,
      receivedAt: email.receivedAt,
      result: "SUCCESS",
      esimId: esim.id,
      mailboxAccountId,
    });
  } catch (err) {
    return recordEmailLog({
      messageId: email.messageId,
      subject: email.subject,
      sender: email.sender,
      receivedAt: email.receivedAt,
      result: "FAILED",
      errorMessage: err instanceof Error ? err.message : "Unknown error while saving the eSIM",
      mailboxAccountId,
    });
  }
}

type Extracted = ReturnType<typeof extractEsimData>;
type ExistingEsim = NonNullable<Awaited<ReturnType<typeof prisma.esim.findFirst>>>;

function barcodeFields(extracted: Extracted) {
  return {
    qrCodeData: extracted.qrCodeData ?? null,
    qrImagePath: extracted.qrImagePath ?? null,
    activationCode: extracted.activationCode ?? null,
    smDpAddress: extracted.smDpAddress ?? null,
    puk: extracted.puk ?? null,
    iccid: extracted.iccid ?? null,
    providerRef: extracted.providerRef ?? null,
  };
}

// The new barcode becomes the eSIM's current one (the old one stays in its barcode history).
// Normal case - Ops requested it and the number is out of its phone: back to AVAILABLE. If nobody
// requested it in the app (operator forgot) it's still attached, but flagged for Ops to check. If
// The app still has the number in a device, its status is left alone and flagged too: the record
// no longer matches the phone, and only Ops can tell which side is right.
async function attachNewBarcode(existing: ExistingEsim, extracted: Extracted, email: RawEmailContent) {
  const fields = barcodeFields(extracted);
  const inDevice = IN_DEVICE_STATUSES.includes(existing.status);
  return prisma.$transaction(async (tx) => {
    const { barcode, request } = await recordBarcode(tx, existing.id, {
      ...fields,
      sourceEmailRef: email.messageId,
      receivedAt: email.receivedAt,
    });
    const status = inDevice ? existing.status : "AVAILABLE";
    const checks = [
      !request && "not requested in the app - check",
      inDevice && "eSIM is still recorded in a device - check",
    ].filter(Boolean);
    await tx.esim.update({
      where: { id: existing.id },
      data: {
        ...fields,
        status,
        needsNewBarcode: false,
        barcodeReviewNeeded: existing.barcodeReviewNeeded || checks.length > 0,
      },
    });
    await tx.esimStatusHistory.create({
      data: {
        esimId: existing.id,
        fromStatus: existing.status,
        toStatus: status,
        note: [`New barcode received (Barcode ${barcode.sequence})`, ...checks].join(" - "),
      },
    });
    if (request?.requestedById) {
      await tx.notification.create({
        data: {
          userId: request.requestedById,
          kind: "BARCODE_RECEIVED",
          title: `New barcode received - ${existing.internalId}`,
          message: `Barcode ${barcode.sequence} for ${existing.msisdn ?? existing.internalId} arrived from the provider.`,
          esimId: existing.id,
        },
      });
    }
    return existing.id;
  });
}

async function flagUnreadableBarcode(esim: ExistingEsim, note: string) {
  await prisma.$transaction(async (tx) => {
    await tx.esim.update({ where: { id: esim.id }, data: { barcodeReviewNeeded: true } });
    await tx.esimStatusHistory.create({ data: { esimId: esim.id, fromStatus: esim.status, toStatus: esim.status, note } });
    const request = await tx.esimBarcodeRequest.findFirst({ where: { esimId: esim.id, ...OPEN_BARCODE_REQUEST } });
    if (request?.requestedById) {
      await tx.notification.create({
        data: {
          userId: request.requestedById,
          kind: "BARCODE_UNREADABLE",
          title: `Barcode needs a manual upload - ${esim.internalId}`,
          message: `The provider's email for ${esim.msisdn ?? esim.internalId} arrived, but its QR couldn't be read.`,
          esimId: esim.id,
        },
      });
    }
  });
}

// Syncs a single mailbox account. Called by that account's own scheduled
// poll, by its per-account "Sync Now", and (fanned out across every active account) by the
// Inventory page's global "Sync Now".
export async function runCollectorSyncForAccount(accountId: string): Promise<SyncResult> {
  await prisma.mailboxAccount.update({ where: { id: accountId }, data: { status: "RUNNING" } });

  const result: SyncResult = { emailsFetched: 0, esimsCollected: 0, failed: 0, duplicates: 0 };

  const onEmail = async (email: RawEmailContent) => {
    const outcome = await processEmail(email, accountId);
    if (outcome === "IGNORED") return;
    result.emailsFetched += 1;
    if (outcome === "SUCCESS") result.esimsCollected += 1;
    else if (outcome === "DUPLICATE") result.duplicates += 1;
    else result.failed += 1;
  };

  try {
    const account = await prisma.mailboxAccount.findUniqueOrThrow({ where: { id: accountId } });

    if (account.providerType === "GMAIL_OAUTH" && isGmailAccountConnected(account)) {
      await fetchNewEmailsFromGmail(account, onEmail);
    } else if (account.providerType === "IMAP" && isImapAccountConfigured(account)) {
      await fetchNewEmailsFromImap(
        {
          host: account.imapHost!,
          port: account.imapPort ?? 993,
          secure: account.imapSecure,
          user: account.imapUser!,
          password: decryptSecret(account.imapPassword!),
        },
        onEmail
      );
    } else {
      // Mock mode: no real credentials configured yet for this mailbox account.
      const emails = generateMockEmails(Math.random() < 0.6 ? 1 : 0, collectorProviderSenders()[0]);
      for (const email of emails) await onEmail(email);
    }

    const fresh = await prisma.mailboxAccount.findUniqueOrThrow({ where: { id: accountId } });
    await prisma.mailboxAccount.update({
      where: { id: accountId },
      data: {
        status: "IDLE",
        lastSyncAt: new Date(),
        lastSuccessfulSyncAt: new Date(),
        totalEmailProcessed: fresh.totalEmailProcessed + result.emailsFetched,
        totalEsimCollected: fresh.totalEsimCollected + result.esimsCollected,
        lastErrorMessage: null,
      },
    });
  } catch (err) {
    // Collector failed to access this mailbox (credentials/connection issue)
    await prisma.mailboxAccount.update({
      where: { id: accountId },
      data: {
        status: "ERROR",
        lastSyncAt: new Date(),
        lastErrorMessage: err instanceof Error ? err.message : "Unknown collector error",
      },
    });
  }

  return result;
}

// Syncs every active mailbox account in parallel - used by the Inventory page's global "Sync
// Now" button. Mailboxes are fully independent (each updates only its own row), so there's no
// reason to make one mailbox's network latency block the others; allSettled means one mailbox
// erroring doesn't stop the rest from syncing.
export async function runCollectorSyncAll(): Promise<SyncResult & { accountsSynced: number }> {
  const accounts = await prisma.mailboxAccount.findMany({ where: { isActive: true } });
  const settled = await Promise.allSettled(accounts.map((account) => runCollectorSyncForAccount(account.id)));

  const total: SyncResult = { emailsFetched: 0, esimsCollected: 0, failed: 0, duplicates: 0 };
  for (const outcome of settled) {
    if (outcome.status !== "fulfilled") continue;
    total.emailsFetched += outcome.value.emailsFetched;
    total.esimsCollected += outcome.value.esimsCollected;
    total.failed += outcome.value.failed;
    total.duplicates += outcome.value.duplicates;
  }

  return { ...total, accountsSynced: accounts.length };
}
