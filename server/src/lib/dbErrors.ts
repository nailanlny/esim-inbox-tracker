import { Prisma } from "@prisma/client";
import type { ErrorRequestHandler } from "express";

// The database can't be reached: a network blip or a Postgres restart. Nothing the app did - the
// schedulers try again on their next tick and the API answers 503, both with one short log line instead of
// Prisma's full stack.
const UNREACHABLE_CODES = new Set(["P1001", "P1002", "P1008", "P1017", "P2024"]);

export function isDbUnreachable(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientInitializationError) return true;
  return err instanceof Prisma.PrismaClientKnownRequestError && UNREACHABLE_CODES.has(err.code);
}

function dbCode(err: unknown) {
  if (err instanceof Prisma.PrismaClientKnownRequestError) return err.code;
  if (err instanceof Prisma.PrismaClientInitializationError) return err.errorCode ?? "init";
  return "-";
}

// For a scheduler's tick (or one item of it): one line while the database is away, the whole error otherwise.
export function logBackgroundError(label: string, err: unknown) {
  if (isDbUnreachable(err)) console.error(`${label}: database unreachable (${dbCode(err)}) - trying again next run`);
  else console.error(`${label}:`, err);
}

export const DB_UNAVAILABLE_MESSAGE = "The database can't be reached right now - try again in a minute";

// The API's last error handler: 503 while the database is away, 500 for anything else nobody caught.
export const apiErrorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (isDbUnreachable(err)) {
    console.error(`${req.method} ${req.originalUrl}: database unreachable (${dbCode(err)}) - answered 503`);
    return res.status(503).json({ error: DB_UNAVAILABLE_MESSAGE, code: "DB_UNAVAILABLE" });
  }
  console.error(`${req.method} ${req.originalUrl} failed:`, err);
  res.status(500).json({ error: "Something went wrong - see the server log for details" });
};
