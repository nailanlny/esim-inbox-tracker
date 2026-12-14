import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Server } from "node:http";
import express from "express";
import { startTestPostgres } from "./helpers/postgres";

process.env.JWT_SECRET = "bulk-actions-test-only";

let prisma: typeof import("../src/lib/prisma").prisma;
let server: Server;
let baseUrl: string;
let token: string;

before(async () => {
  await startTestPostgres("app-bulk-actions");
  ({ prisma } = await import("../src/lib/prisma"));
  const { signAuthToken } = await import("../src/lib/auth");
  const { esimsRouter } = await import("../src/routes/esims");
  const user = await prisma.user.create({
    data: { email: "superadmin@example.test", name: "SuperAdmin", passwordHash: "unused", role: "SUPER_ADMIN" },
  });
  token = signAuthToken({ sub: user.id, email: user.email, name: user.name, role: user.role });
  const app = express();
  app.use(express.json());
  app.use("/esims", esimsRouter);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(() => {
  server?.close();
});

test("bulk status update moves numbers to INVALID and frees devices", async () => {
  const device = await prisma.device.create({
    data: { label: "Test-Bulk-Dev-01", esimSlotCount: 5 },
  });

  const esim1 = await prisma.esim.create({
    data: {
      internalId: "ESIM-BULK01",
      status: "ASSIGNED",
      deviceId: device.id,
      receivedAt: new Date(),
      sourceEmailRef: "msg-bulk-01",
    },
  });

  const esim2 = await prisma.esim.create({
    data: {
      internalId: "ESIM-BULK02",
      status: "AVAILABLE",
      receivedAt: new Date(),
      sourceEmailRef: "msg-bulk-02",
    },
  });

  const res = await fetch(`${baseUrl}/esims/bulk-status`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      ids: [esim1.id, esim2.id],
      status: "INVALID",
      note: "Batch invalid testing",
    }),
  });

  assert.equal(res.status, 200);
  const json = (await res.json()) as { ok: boolean; count: number };
  assert.equal(json.count, 2);

  const updated1 = await prisma.esim.findUnique({ where: { id: esim1.id } });
  const updated2 = await prisma.esim.findUnique({ where: { id: esim2.id } });

  assert.equal(updated1?.status, "INVALID");
  assert.equal(updated1?.deviceId, null, "Device should be unassigned when moved to INVALID");
  assert.equal(updated2?.status, "INVALID");

  const history = await prisma.esimStatusHistory.findMany({
    where: { esimId: { in: [esim1.id, esim2.id] } },
  });
  assert.equal(history.length, 2);
  assert.equal(history[0].toStatus, "INVALID");
  assert.equal(history[0].note, "Batch invalid testing");
});

test("bulk barcode requests creates request records for eligible numbers", async () => {
  const esim = await prisma.esim.create({
    data: {
      internalId: "ESIM-BULK-REQ01",
      status: "AVAILABLE",
      receivedAt: new Date(),
      sourceEmailRef: "msg-bulk-03",
    },
  });

  const res = await fetch(`${baseUrl}/esims/bulk-barcode-requests`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      ids: [esim.id],
      note: "Barcode corrupt from provider",
    }),
  });

  assert.equal(res.status, 200);
  const json = (await res.json()) as { ok: boolean; requestedCount: number; skippedCount: number };
  assert.equal(json.requestedCount, 1);

  const reqRecord = await prisma.esimBarcodeRequest.findFirst({
    where: { esimId: esim.id },
  });
  assert.ok(reqRecord);
  assert.equal(reqRecord?.note, "Barcode corrupt from provider");
});
