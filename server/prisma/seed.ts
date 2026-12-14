import "dotenv/config";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";
import { nextEsimInternalId, nextPhysicalSimInternalId } from "../src/lib/internalId";

// Seeds an admin user (from ADMIN_EMAIL / ADMIN_PASSWORD), a demo mailbox, and - outside
// production - a few FAKE eSIMs, physical SIMs and devices so every screen has something to show.
// All numbers below are made up (62800000000x is not a real numbering range).

// A tiny 1x1 PNG used as a stand-in "QR image" for the demo records.
const FAKE_QR_IMAGE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

async function main() {
  const isProduction = process.env.NODE_ENV === "production";
  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) {
    if (isProduction) throw new Error("ADMIN_EMAIL and ADMIN_PASSWORD must be set before seeding production");
    console.warn("ADMIN_EMAIL / ADMIN_PASSWORD not set - using the local demo login admin@example.com / ChangeMe123!");
  }
  const adminEmail = process.env.ADMIN_EMAIL || "admin@example.com";
  const adminPassword = process.env.ADMIN_PASSWORD || "ChangeMe123!";
  const passwordHash = await bcrypt.hash(adminPassword, 10);

  const admin = await prisma.user.upsert({
    where: { email: adminEmail },
    create: { name: "Super Admin", email: adminEmail, passwordHash, role: "SUPER_ADMIN" },
    update: {},
  });

  const mailboxEmail = process.env.DEDICATED_EMAIL || "esim-inbox@example.com";
  const mailbox = await prisma.mailboxAccount.upsert({
    where: { dedicatedEmail: mailboxEmail },
    create: {
      label: "Demo Provider - Primary",
      dedicatedEmail: mailboxEmail,
      providerType: "IMAP",
      pollingIntervalMinutes: Number(process.env.DEFAULT_POLLING_INTERVAL_MINUTES ?? 5),
      status: "IDLE",
    },
    update: {},
  });

  if (isProduction || (await prisma.esim.count()) > 0) {
    console.log(`Seed complete. Login: ${adminEmail}`);
    return;
  }

  const devices = await Promise.all(
    [
      { label: "DEMO-PHONE-01", brand: "Samsung", model: "Galaxy A54", esimSlotCount: 2, physicalSimSlotCount: 1 },
      { label: "DEMO-PHONE-02", brand: "Google", model: "Pixel 8", esimSlotCount: 1, physicalSimSlotCount: 1 },
    ].map((data) => prisma.device.create({ data }))
  );

  const now = Date.now();
  const demoEsims = [
    { status: "RECEIVED" },
    { status: "AVAILABLE" },
    { status: "ASSIGNED", deviceId: devices[0].id },
    { status: "INVALID" },
    { status: "AVAILABLE" },
  ];
  for (const [i, demo] of demoEsims.entries()) {
    const n = i + 1;
    const receivedAt = new Date(now - (demoEsims.length - i) * 86_400_000);
    const iccid = `8900000000000000${String(n).padStart(3, "0")}`;
    const activationCode = `LPA:1$smdp.example.com$DEMO-${String(n).padStart(4, "0")}`;
    const esim = await prisma.esim.create({
      data: {
        internalId: await nextEsimInternalId(),
        msisdn: `62800000000${n}`,
        iccid,
        qrCodeData: activationCode,
        qrImagePath: FAKE_QR_IMAGE,
        activationCode,
        smDpAddress: "smdp.example.com",
        provider: "Demo Provider",
        receivedAt,
        status: demo.status,
        deviceId: demo.deviceId,
        mailboxAccountId: mailbox.id,
        sourceEmailRef: `<demo-${n}@example.com>`,
        barcodes: {
          create: { sequence: 1, qrCodeData: activationCode, qrImagePath: FAKE_QR_IMAGE, activationCode, iccid, receivedAt },
        },
        statusHistory: {
          create: [
            { fromStatus: null, toStatus: "RECEIVED", note: "Collected from demo email", changedAt: receivedAt },
            ...(demo.status !== "RECEIVED" ? [{ fromStatus: "RECEIVED", toStatus: demo.status, changedById: admin.id }] : []),
          ],
        },
      },
    });
    await prisma.emailLog.create({
      data: {
        messageId: esim.sourceEmailRef,
        subject: `Your eSIM activation (demo ${n})`,
        sender: "Demo Provider <esim@provider.example>",
        receivedAt,
        result: "SUCCESS",
        esimId: esim.id,
        mailboxAccountId: mailbox.id,
      },
    });
  }

  for (const n of [1, 2]) {
    await prisma.physicalSim.create({
      data: {
        internalId: await nextPhysicalSimInternalId(),
        iccid: `8900000000000001${String(n).padStart(3, "0")}`,
        msisdn: `62800000010${n}`,
        provider: "Demo Provider",
        status: n === 1 ? "ASSIGNED" : "AVAILABLE",
        deviceId: n === 1 ? devices[1].id : undefined,
      },
    });
  }

  console.log(
    isProduction
      ? `Seed complete. Login: ${adminEmail}`
      : `Seed complete with demo data. Login: ${adminEmail} / ${process.env.ADMIN_PASSWORD ? "(ADMIN_PASSWORD)" : adminPassword}`
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
