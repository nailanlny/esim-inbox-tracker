import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, test } from "node:test";
import express from "express";
import { startTestPostgres } from "./helpers/postgres";

// A token is only proof of sign-in. The user is read on every request, so deleting a
// user or changing a role applies at once instead of after the 12 h token expires; a Gmail OAuth state token is
// never accepted as a login token.
process.env.JWT_SECRET = "auth-middleware-test-only";

let prisma: typeof import("../src/lib/prisma").prisma;
let auth: typeof import("../src/lib/auth");
let server: Server;
let baseUrl: string;
let database: Awaited<ReturnType<typeof startTestPostgres>>;

before(async () => {
  database = await startTestPostgres("app-auth-middleware");
  ({ prisma } = await import("../src/lib/prisma"));
  auth = await import("../src/lib/auth");
  const { requireAuth, requireRole } = await import("../src/middleware/auth");

  const app = express();
  const { authRouter } = await import("../src/routes/auth");
  app.use(express.json());
  app.use("/auth", authRouter);
  app.get("/me", requireAuth, (req, res) => res.json(req.user));
  app.get("/admin", requireAuth, requireRole("SUPER_ADMIN"), (_req, res) => res.json({ ok: true }));
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  await prisma?.$disconnect();
  await database?.stop();
});

async function get(route: string, token: string) {
  const response = await fetch(`${baseUrl}${route}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: response.status, body: await response.json() };
}

async function user(email: string, role: string) {
  const created = await prisma.user.create({ data: { email, name: email, passwordHash: "unused", role } });
  return { created, token: auth.signAuthToken({ sub: created.id, email, name: email, role }) };
}

describe("requireAuth", () => {
  test("a deleted user's token stops working at once", async () => {
    const { created, token } = await user("gone@example.test", "SUPER_ADMIN");
    assert.equal((await get("/me", token)).status, 200);
    await prisma.user.delete({ where: { id: created.id } });
    assert.equal((await get("/me", token)).status, 401);
  });

  test("a role change applies to a token issued before it", async () => {
    const { created, token } = await user("demoted@example.test", "SUPER_ADMIN");
    assert.equal((await get("/admin", token)).status, 200);
    await prisma.user.update({ where: { id: created.id }, data: { role: "USER" } });
    assert.equal((await get("/admin", token)).status, 403);
    assert.equal((await get("/me", token)).body.role, "USER");
  });

  test("a Gmail OAuth state token is not a login token, nor the other way round", async () => {
    const { created, token } = await user("oauth@example.test", "SUPER_ADMIN");
    const state = auth.signGmailOAuthState({ purpose: "gmail-oauth", userId: created.id });
    assert.equal((await get("/me", state)).status, 401);
    assert.throws(() => auth.verifyAuthToken(state));
    assert.throws(() => auth.verifyGmailOAuthState(token));
    assert.equal(auth.verifyGmailOAuthState(state).userId, created.id);
  });
});

describe("login", () => {
  async function login(email: string, password: string) {
    const response = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    return { status: response.status, body: await response.json() };
  }

  test("an unknown email and a wrong password get the same answer", async () => {
    const bcrypt = (await import("bcryptjs")).default;
    await prisma.user.create({ data: { email: "known@example.test", name: "Known", passwordHash: await bcrypt.hash("right-pass", 10), role: "USER" } });
    const unknown = await login("nobody@example.test", "whatever");
    const wrong = await login("known@example.test", "wrong-pass");
    assert.deepEqual(unknown, wrong);
    assert.equal(unknown.status, 401);
    assert.equal((await login("known@example.test", "right-pass")).status, 200);
  });
});
