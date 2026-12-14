import { randomUUID } from "crypto";
import { RawEmailContent } from "./extractor";

// Mock mode: used when a mailbox account's IMAP credentials aren't configured yet, so the
// full Collector flow (polling -> extraction -> validation -> dedup -> inventory) can still be
// demoed/tested end-to-end per account. See the README section "About the eSIM Collector".
let mockCounter = 0;

function randomIccid() {
  let digits = "89";
  for (let i = 0; i < 18; i++) digits += Math.floor(Math.random() * 10);
  return digits;
}

function randomMsisdn() {
  // 62800... is a made-up range, so demo numbers never collide with real ones.
  let digits = "62800";
  for (let i = 0; i < 7; i++) digits += Math.floor(Math.random() * 10);
  return digits;
}

export function generateMockEmails(count = 1, senderEmail = "esim-noreply@providerx.example"): RawEmailContent[] {
  const emails: RawEmailContent[] = [];
  for (let i = 0; i < count; i++) {
    mockCounter += 1;
    const iccid = randomIccid();
    const msisdn = randomMsisdn();
    const matchingId = randomUUID().slice(0, 8).toUpperCase();
    const activationCode = `LPA:1$smdp.providerx.example$${matchingId}`;

    emails.push({
      messageId: `mock-${Date.now()}-${mockCounter}@providerx.example`,
      subject: `Your new eSIM is ready (${iccid})`,
      sender: `Provider X <${senderEmail}>`,
      receivedAt: new Date(),
      text: `ICCID: ${iccid}\nMSISDN: ${msisdn}\nActivation Code: ${activationCode}`,
      attachments: [{ filename: "qr-code.png", contentType: "image/png" }],
    });
  }
  return emails;
}
