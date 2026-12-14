import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Server } from "node:http";
import express from "express";
import { startTestPostgres } from "./helpers/postgres";

// The assign-device picker: contains search, and slot availability per slot type (eSIM vs tray).
process.env.JWT_SECRET = "device-search-test-only";

let prisma: typeof import("../src/lib/prisma").prisma;
let server: Server;
let baseUrl: string;
let token: string;
let database: Awaited<ReturnType<typeof startTestPostgres>>;

before(async () => {
  database = await startTestPostgres("app-device-search");
  ({ prisma } = await import("../src/lib/prisma"));
  const { signAuthToken } = await import("../src/lib/auth");
  const { devicesRouter } = await import("../src/routes/devices");
  const user = await prisma.user.create({ data: { email: "test@example.test", name: "Test", passwordHash: "unused", role: "ADMIN" } });
  token = signAuthToken({ sub: user.id, email: user.email, name: user.name, role: user.role });
  const app = express();
  app.use(express.json());
  app.use("/devices", devicesRouter);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  // BLACK-A: eSIM slot full, tray free. BLACK-B: eSIM free, tray full. XIAO-BLACK: eSIM full, no tray.
  const esimFull = await prisma.device.create({ data: { label: "BLACK-A", esimSlotCount: 1, physicalSimSlotCount: 1 } });
  const trayFull = await prisma.device.create({ data: { label: "BLACK-B", esimSlotCount: 1, physicalSimSlotCount: 1 } });
  const xiao = await prisma.device.create({ data: { label: "XIAO-BLACK", esimSlotCount: 1, physicalSimSlotCount: 0 } });
  await prisma.device.create({ data: { label: "WHITE-1" } });
  for (const [i, deviceId] of [esimFull.id, xiao.id].entries()) {
    await prisma.esim.create({
      data: { internalId: `E-${i}`, sourceEmailRef: `e-${i}`, receivedAt: new Date(), deviceId, status: "ASSIGNED" },
    });
  }
  await prisma.physicalSim.create({ data: { internalId: "P-0", deviceId: trayFull.id, status: "LOGIN_NOT_AVAILABLE" } });
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await prisma?.$disconnect();
  await database?.stop();
});

async function labels(params: Record<string, string>) {
  const response = await fetch(`${baseUrl}/devices?${new URLSearchParams(params)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  return (body.items as { label: string }[]).map((d) => d.label);
}

test("search is a case-insensitive contains on the label", async () => {
  assert.deepEqual(await labels({ search: "black" }), ["BLACK-A", "BLACK-B", "XIAO-BLACK"]);
});

test("availableOnly checks eSIM slots by default", async () => {
  assert.deepEqual(await labels({ search: "BLACK", availableOnly: "true" }), ["BLACK-B"]);
});

test("availableOnly with slotType=physicalSim checks the SIM tray instead", async () => {
  assert.deepEqual(await labels({ search: "BLACK", availableOnly: "true", slotType: "physicalSim" }), ["BLACK-A"]);
});

test("slotType without availableOnly keeps full devices, free ones first", async () => {
  assert.deepEqual(await labels({ search: "BLACK", slotType: "esim" }), ["BLACK-B", "BLACK-A", "XIAO-BLACK"]);
  assert.deepEqual(await labels({ search: "BLACK", slotType: "physicalSim" }), ["BLACK-A", "BLACK-B", "XIAO-BLACK"]);
});

test("the list reports physical SIM occupancy", async () => {
  const response = await fetch(`${baseUrl}/devices?search=BLACK-B`, { headers: { Authorization: `Bearer ${token}` } });
  const [device] = (await response.json()).items;
  assert.equal(device.occupiedPhysicalSimSlots, 1);
  assert.equal(device.availablePhysicalSimSlots, 0);
  assert.equal(device.availableEsimSlots, 1);
});
