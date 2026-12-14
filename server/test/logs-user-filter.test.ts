import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Server } from "node:http";
import express from "express";
import { startTestPostgres } from "./helpers/postgres";

// Logs menu "Filter by user": each audit tab narrows to what one user changed, or to "System"
// (entries with no user - Collector, Excel import, background syncs).
process.env.JWT_SECRET = "logs-user-filter-test-only";

let prisma: typeof import("../src/lib/prisma").prisma;
let server: Server;
let baseUrl: string;
let token: string;
let database: Awaited<ReturnType<typeof startTestPostgres>>;
let alice: { id: string };
let bob: { id: string };

before(async () => {
  database = await startTestPostgres("app-logs-user-filter");
  ({ prisma } = await import("../src/lib/prisma"));
  const { signAuthToken } = await import("../src/lib/auth");
  const { logsRouter } = await import("../src/routes/logs");
  alice = await prisma.user.create({ data: { email: "alice@example.test", name: "Alice", passwordHash: "unused", role: "ADMIN" } });
  bob = await prisma.user.create({ data: { email: "bob@example.test", name: "Bob", passwordHash: "unused", role: "USER" } });
  token = signAuthToken({ sub: bob.id, email: "bob@example.test", name: "Bob", role: "USER" });
  const app = express();
  app.use(express.json());
  app.use("/logs", logsRouter);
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

async function get(route: string) {
  const response = await fetch(`${baseUrl}${route}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: response.status, body: await response.json() };
}

test("every signed-in user gets the user list for the dropdown", async () => {
  const res = await get("/logs/users");
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.items.map((u: { name: string }) => u.name), ["Alice", "Bob"]);
});

test("eSIM status history filters by user and by System", async () => {
  const esim = await prisma.esim.create({
    data: { internalId: "ESIM-U1", status: "AVAILABLE", sourceEmailRef: "user-filter-1", receivedAt: new Date() },
  });
  await prisma.esimStatusHistory.createMany({
    data: [
      { esimId: esim.id, toStatus: "RECEIVED", note: "collector" },
      { esimId: esim.id, fromStatus: "RECEIVED", toStatus: "AVAILABLE", note: "by alice", changedById: alice.id },
      { esimId: esim.id, fromStatus: "AVAILABLE", toStatus: "ASSIGNED", note: "by bob", changedById: bob.id },
    ],
  });

  const notes = async (query: string) =>
    (await get(`/logs/status-history?${query}`)).body.items.map((i: { note: string }) => i.note).sort();
  assert.deepEqual(await notes(""), ["by alice", "by bob", "collector"]);
  assert.deepEqual(await notes(`userId=${alice.id}`), ["by alice"]);
  assert.deepEqual(await notes("userId=SYSTEM"), ["collector"]);
});
