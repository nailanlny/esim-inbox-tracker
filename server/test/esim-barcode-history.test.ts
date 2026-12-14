import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Server } from "node:http";
import express from "express";
import { startTestPostgres } from "./helpers/postgres";

// A re-issued barcode for a number the app already has joins that number's record (Barcode 2, 3,
// ...) instead of becoming a new record - requested in the app or not.
process.env.JWT_SECRET = "esim-barcode-history-test-only";
process.env.COLLECTOR_ALLOWED_SENDERS = "esim@provider.example";
process.env.COLLECTOR_IGNORED_SENDERS = "billing@provider.example";

let prisma: typeof import("../src/lib/prisma").prisma;
let processEmail: typeof import("../src/collector/service").processEmail;
let server: Server;
let baseUrl: string;
let token: string;
let userId: string;
let mailboxId: string;
let sequence = 0;
let database: Awaited<ReturnType<typeof startTestPostgres>>;

before(async () => {
  database = await startTestPostgres("app-esim-barcode");
  ({ prisma } = await import("../src/lib/prisma"));
  ({ processEmail } = await import("../src/collector/service"));
  const { signAuthToken } = await import("../src/lib/auth");
  const { esimsRouter } = await import("../src/routes/esims");
  const user = await prisma.user.create({ data: { email: "admin@example.test", name: "Admin", passwordHash: "unused", role: "ADMIN" } });
  userId = user.id;
  token = signAuthToken({ sub: user.id, email: user.email, name: user.name, role: user.role });
  const mailbox = await prisma.mailboxAccount.create({ data: { label: "Test mailbox", dedicatedEmail: "esim@example.test" } });
  mailboxId = mailbox.id;
  const app = express();
  app.use(express.json());
  app.use("/esims", esimsRouter);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await prisma?.$disconnect();
  await database?.stop();
});

async function request(method: string, route: string, body?: object) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

// Like a typical provider email: MSISDN + activation code, no ICCID or provider reference to dedup on.
function providerEmail(msisdn: string, code: string) {
  sequence += 1;
  return {
    messageId: `<barcode-${sequence}@provider.example>`,
    subject: "Your eSIM",
    sender: "Provider <esim@provider.example>",
    receivedAt: new Date(),
    text: `MSISDN: ${msisdn}\nActivation Code: LPA:1$smdp.provider.example$${code}`,
    attachments: [{ filename: "qr-code.png", contentType: "image/png" }],
  };
}

async function esimsFor(msisdn: string) {
  return prisma.esim.findMany({ where: { msisdn }, include: { barcodes: { orderBy: { sequence: "asc" } } } });
}

async function installThenRelease(esimId: string) {
  const device = await prisma.device.create({ data: { label: `Device-${esimId}`, esimSlotCount: 2 } });
  assert.equal((await request("PATCH", `/esims/${esimId}/status`, { status: "ASSIGNED", deviceId: device.id })).status, 200);
  assert.equal((await request("PATCH", `/esims/${esimId}/status`, { status: "AVAILABLE" })).status, 200);
}

test("requested new barcode: attached as Barcode 2, request fulfilled, back to AVAILABLE, requester notified", async () => {
  const msisdn = "6280000010001";
  assert.equal(await processEmail(providerEmail(msisdn, "FIRST1"), mailboxId), "SUCCESS");
  const [esim] = await esimsFor(msisdn);
  assert.equal(esim.barcodes.length, 1);

  await installThenRelease(esim.id);
  const released = await request("GET", `/esims?barcode=released&search=${esim.internalId}`);
  assert.equal(released.body.total, 1);

  const created = await request("POST", `/esims/${esim.id}/barcode-requests`, { note: "operator A" });
  assert.equal(created.status, 201);
  assert.equal((await request("POST", `/esims/${esim.id}/barcode-requests`, {})).status, 409);
  const waiting = await request("GET", `/esims?barcode=waiting&search=${esim.internalId}`);
  assert.equal(waiting.body.items[0].openBarcodeRequest.note, "operator A");

  assert.equal(await processEmail(providerEmail(msisdn, "SECOND2"), mailboxId), "SUCCESS");
  const [after] = await esimsFor(msisdn);
  assert.equal((await esimsFor(msisdn)).length, 1, "no second record for the same number");
  assert.deepEqual(after.barcodes.map((b) => b.sequence), [1, 2]);
  assert.match(after.activationCode ?? "", /SECOND2/);
  assert.equal(after.status, "AVAILABLE");
  assert.equal(after.needsNewBarcode, false);
  assert.equal(after.barcodeReviewNeeded, false);
  assert.equal((await request("GET", `/esims?barcode=waiting&search=${esim.internalId}`)).body.total, 0);
  const notification = await prisma.notification.findFirst({ where: { userId, esimId: esim.id } });
  assert.equal(notification?.kind, "BARCODE_RECEIVED");

  const detail = await request("GET", `/esims/${esim.id}`);
  assert.equal(detail.body.barcodes.length, 2);
  assert.ok(detail.body.barcodeRequests[0].fulfilledAt);
});

test("unrequested new barcode is still attached, flagged for review until marked checked", async () => {
  const msisdn = "6280000010002";
  await processEmail(providerEmail(msisdn, "FIRST3"), mailboxId);
  const [esim] = await esimsFor(msisdn);
  await installThenRelease(esim.id);

  assert.equal(await processEmail(providerEmail(msisdn, "SECOND4"), mailboxId), "SUCCESS");
  const [after] = await esimsFor(msisdn);
  assert.equal(after.barcodes.length, 2);
  assert.equal(after.status, "AVAILABLE");
  assert.equal(after.barcodeReviewNeeded, true);
  assert.equal((await request("GET", `/esims?barcode=review&search=${esim.internalId}`)).body.total, 1);

  assert.equal((await request("POST", `/esims/${esim.id}/barcode-review/resolve`)).status, 200);
  assert.equal((await request("GET", `/esims?barcode=review&search=${esim.internalId}`)).body.total, 0);
});

test("new barcode for a number still in a device keeps its status, flagged for review", async () => {
  const msisdn = "6280000010003";
  await processEmail(providerEmail(msisdn, "FIRST5"), mailboxId);
  const [esim] = await esimsFor(msisdn);
  const device = await prisma.device.create({ data: { label: "Device-still-in", esimSlotCount: 2 } });
  await request("PATCH", `/esims/${esim.id}/status`, { status: "ASSIGNED", deviceId: device.id });
  await request("POST", `/esims/${esim.id}/barcode-requests`, {});

  await processEmail(providerEmail(msisdn, "SECOND6"), mailboxId);
  const [after] = await esimsFor(msisdn);
  assert.equal(after.barcodes.length, 2);
  assert.equal(after.status, "ASSIGNED");
  assert.equal(after.deviceId, device.id);
  assert.equal(after.barcodeReviewNeeded, true);
});

test("the same barcode sent again is a DUPLICATE email only: no Barcode 2, no second eSIM record", async () => {
  const msisdn = "6280000010004";
  await processEmail(providerEmail(msisdn, "SAME7"), mailboxId);
  const resent = providerEmail(msisdn, "SAME7");
  assert.equal(await processEmail(resent, mailboxId), "DUPLICATE");
  const records = await esimsFor(msisdn);
  assert.equal(records.length, 1, "the eSIM count must not grow");
  assert.equal(records[0].status, "AVAILABLE");
  assert.equal(records[0].barcodes.length, 1);
  const log = await prisma.emailLog.findUnique({ where: { messageId: resent.messageId } });
  assert.equal(log?.result, "DUPLICATE");
  assert.equal(log?.esimId, records[0].id);
});

test("a re-sent new barcode after FAILED -> AVAILABLE does not add a record", async () => {
  const msisdn = "6280000010011";
  const failed = await prisma.esim.create({
    data: { internalId: "ESIM-900011", msisdn, receivedAt: new Date(), status: "FAILED", sourceEmailRef: "<failed-11@provider.example>" },
  });
  assert.equal(await processEmail(providerEmail(msisdn, "NEW11"), mailboxId), "SUCCESS");
  assert.equal((await prisma.esim.findUniqueOrThrow({ where: { id: failed.id } })).status, "AVAILABLE");
  assert.equal(await processEmail(providerEmail(msisdn, "NEW11"), mailboxId), "DUPLICATE");
  const records = await esimsFor(msisdn);
  assert.equal(records.length, 1);
  assert.equal(records[0].status, "AVAILABLE");
});

test("mail from an ignored sender is skipped: no EmailLog, no eSIM", async () => {
  const msisdn = "6280000010009";
  const email = { ...providerEmail(msisdn, "CORP9"), sender: "Provider Billing <Billing@provider.example>" };
  assert.equal(await processEmail(email, mailboxId), "IGNORED");
  assert.equal(await prisma.emailLog.count({ where: { messageId: email.messageId } }), 0);
  assert.equal((await esimsFor(msisdn)).length, 0);
});

test("mail from a non-provider sender (our own reply quoting a banner) is logged IGNORED and adds no barcode", async () => {
  const msisdn = "6280000010010";
  await processEmail(providerEmail(msisdn, "REAL10"), mailboxId);
  const reply = {
    ...providerEmail(msisdn, "BANNER10"),
    subject: "Re: Request to re-issue the eSIM QR code",
    sender: "Ops Team <ops@customer.example>",
  };
  assert.equal(await processEmail(reply, mailboxId), "IGNORED");
  assert.equal((await prisma.emailLog.findUnique({ where: { messageId: reply.messageId } }))?.result, "IGNORED");
  const records = await esimsFor(msisdn);
  assert.equal(records.length, 1);
  assert.equal(records[0].barcodes.length, 1);
  assert.equal(records[0].barcodeReviewNeeded, false);
});

test("only Admin and above can request a new barcode", async () => {
  const { signAuthToken } = await import("../src/lib/auth");
  const ops = await prisma.user.create({ data: { email: "ops@example.test", name: "Ops", passwordHash: "unused", role: "OPERATIONS_ADMIN" } });
  const opsToken = signAuthToken({ sub: ops.id, email: ops.email, name: ops.name, role: ops.role });
  const esim = await prisma.esim.findFirstOrThrow({ where: { msisdn: "6280000010004", status: { not: "DUPLICATE" } } });
  const response = await fetch(`${baseUrl}/esims/${esim.id}/barcode-requests`, {
    method: "POST",
    headers: { Authorization: `Bearer ${opsToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(response.status, 403);
});

test("provider email whose QR can't be read flags the known number instead of creating a FAILED record", async () => {
  const msisdn = "6280000010005";
  await processEmail(providerEmail(msisdn, "FIRST8"), mailboxId);
  const [esim] = await esimsFor(msisdn);
  await installThenRelease(esim.id);
  await request("POST", `/esims/${esim.id}/barcode-requests`, {});

  sequence += 1;
  const unreadable = {
    messageId: `<barcode-${sequence}@provider.example>`,
    subject: "Your eSIM",
    sender: "Provider <esim@provider.example>",
    receivedAt: new Date(),
    text: `MSISDN: ${msisdn}`,
    attachments: [{ filename: "qr-code.png", contentType: "image/png" }],
  };
  assert.equal(await processEmail(unreadable, mailboxId), "FAILED");
  const records = await esimsFor(msisdn);
  assert.equal(records.length, 1, "no separate FAILED record");
  assert.equal(records[0].barcodeReviewNeeded, true);
  assert.equal((await prisma.emailLog.findUnique({ where: { messageId: unreadable.messageId } }))?.esimId, esim.id);
  const notification = await prisma.notification.findFirst({ where: { esimId: esim.id, kind: "BARCODE_UNREADABLE" } });
  assert.ok(notification);
});

test("manual upload: becomes the current barcode, answers the open request, clears the flags", async () => {
  const esim = await prisma.esim.findFirstOrThrow({ where: { msisdn: "6280000010005" } });
  const form = new FormData();
  form.append("qrImage", new Blob([Buffer.from("%PDF-1.4 test")], { type: "application/pdf" }), "barcode.pdf");
  form.append("activationCode", "LPA:1$smdp.provider.example$MANUAL9");
  const response = await fetch(`${baseUrl}/esims/${esim.id}/barcodes`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  assert.equal(response.status, 201);

  const [after] = await esimsFor("6280000010005");
  assert.deepEqual(after.barcodes.map((b) => b.sequence), [1, 2]);
  assert.match(after.qrImagePath ?? "", /^data:application\/pdf;base64,/);
  assert.equal(after.qrCodeData, null);
  assert.match(after.activationCode ?? "", /MANUAL9/);
  assert.equal(after.status, "AVAILABLE");
  assert.equal(after.needsNewBarcode, false);
  assert.equal(after.barcodeReviewNeeded, false);
  const requests = await prisma.esimBarcodeRequest.findMany({ where: { esimId: esim.id } });
  assert.equal(requests[0].barcodeId, after.barcodes[1].id);
});

test("unreadable QR on a new number: FAILED record still keeps the activation code, SM-DP+ Address and PUK", async () => {
  const msisdn = "6280000010099";
  sequence += 1;
  const outcome = await processEmail(
    {
      messageId: `<barcode-${sequence}@provider.example>`,
      subject: "Your eSIM",
      sender: "Provider <esim@provider.example>",
      receivedAt: new Date(),
      text: `MSISDN: ${msisdn}\nSM-DP+ Address: rsp.provider.example\nActivation Code: AB-123CDE-4FG5HIJ\nKode PUK: 12345678`,
      attachments: [{ filename: "qr-code.png", contentType: "image/png" }],
    },
    mailboxId
  );
  assert.equal(outcome, "FAILED");
  const [esim] = await esimsFor(msisdn);
  assert.equal(esim.status, "FAILED");
  assert.equal(esim.activationCode, "AB-123CDE-4FG5HIJ");
  assert.equal(esim.smDpAddress, "rsp.provider.example");
  assert.equal(esim.puk, "12345678");
});
