import { METHODS } from "node:http";
import express, { NextFunction, Request, Response } from "express";

// Express 4 doesn't see a rejected promise from an async route handler: the request hangs and Node reports an
// unhandled rejection (which ends the process). Imported once before any router is built (index.ts), this passes
// such a rejection to next(), so it reaches apiErrorHandler (lib/dbErrors) like a thrown error. Error handlers
// (four arguments) are left as they are.
type Handler = (req: Request, res: Response, next: NextFunction) => unknown;

const wrap = (handler: unknown) => {
  if (typeof handler !== "function" || handler.length === 4) return handler;
  return function (this: unknown, req: Request, res: Response, next: NextFunction) {
    const result = (handler as Handler).call(this, req, res, next);
    if (result && typeof (result as Promise<unknown>).catch === "function") (result as Promise<unknown>).catch(next);
    return result;
  };
};

// express.Route is public at runtime (express 4), just not in @types/express.
type RouteMethod = ((...handlers: unknown[]) => unknown) & { asyncWrapped?: true };
const routeProto = (express as unknown as { Route: { prototype: Record<string, RouteMethod> } }).Route.prototype;
for (const method of [...METHODS.map((m) => m.toLowerCase()), "all"]) {
  const original = routeProto[method];
  if (typeof original !== "function" || original.asyncWrapped) continue;
  const patched = function (this: unknown, ...handlers: unknown[]) {
    return original.apply(this, handlers.flat(Infinity).map(wrap));
  } as typeof original;
  patched.asyncWrapped = true;
  routeProto[method] = patched;
}
