import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import "../src/lib/asyncRoutes";
import express from "express";
import { Prisma } from "@prisma/client";
import { apiErrorHandler, isDbUnreachable, logBackgroundError } from "../src/lib/dbErrors";

// The database away (P1001 "Can't reach database server"): the API answers 503 instead of hanging on an unhandled
// rejection, schedulers log one line instead of Prisma's stack. No database needed.
const unreachable = () => new Prisma.PrismaClientKnownRequestError("Can't reach database server at `db:5432`", { code: "P1001", clientVersion: "test" });

let server: Server;
let baseUrl: string;

before(async () => {
  const app = express();
  const router = express.Router();
  router.get("/async-db", async () => {
    await Promise.resolve();
    throw unreachable();
  });
  router.get("/async-other", async () => {
    throw new Error("boom");
  });
  router.get("/fine", async (_req, res) => {
    res.json({ ok: true });
  });
  app.use("/api", router);
  app.use(apiErrorHandler);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

const quietly = async <T>(fn: () => Promise<T>) => {
  const lines: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void lines.push(args);
  try {
    return { result: await fn(), lines };
  } finally {
    console.error = original;
  }
};

test("an async route that can't reach the database answers 503 with one log line; other errors 500", async () => {
  const db = await quietly(() => fetch(`${baseUrl}/api/async-db`));
  assert.equal(db.result.status, 503);
  assert.equal((await db.result.json()).code, "DB_UNAVAILABLE");
  assert.equal(db.lines.length, 1);
  assert.match(String(db.lines[0][0]), /GET \/api\/async-db: database unreachable \(P1001\)/);
  assert.equal(db.lines[0].length, 1, "no stack");

  const other = await quietly(() => fetch(`${baseUrl}/api/async-other`));
  assert.equal(other.result.status, 500);

  assert.equal((await fetch(`${baseUrl}/api/fine`)).status, 200);
});

test("a scheduler logs one short line while the database is away, the whole error otherwise", async () => {
  assert.equal(isDbUnreachable(unreachable()), true);
  assert.equal(isDbUnreachable(new Error("x")), false);
  const away = await quietly(async () => logBackgroundError("Background sync tick failed", unreachable()));
  assert.deepEqual(away.lines, [["Background sync tick failed: database unreachable (P1001) - trying again next run"]]);
  const other = new Error("boom");
  const bug = await quietly(async () => logBackgroundError("Background sync tick failed", other));
  assert.deepEqual(bug.lines, [["Background sync tick failed:", other]]);
});
