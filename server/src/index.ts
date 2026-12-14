import "dotenv/config";
// Before any router is built: async route errors reach apiErrorHandler below.
import "./lib/asyncRoutes";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { authRouter } from "./routes/auth";
import { overviewRouter } from "./routes/overview";
import { esimsRouter } from "./routes/esims";
import { collectorRouter } from "./routes/collector";
import { devicesRouter } from "./routes/devices";
import { logsRouter } from "./routes/logs";
import { usersRouter } from "./routes/users";
import { physicalSimsRouter } from "./routes/physicalSims";
import { startCollectorScheduler, stopCollectorScheduler } from "./collector/scheduler";
import { notificationsRouter } from "./routes/notifications";
import { prisma } from "./lib/prisma";
import { apiErrorHandler } from "./lib/dbErrors";


const app = express();

// Behind a reverse proxy in production, so req.ip needs the forwarded header to reflect the
// real client (otherwise every request looks like it comes from localhost, which breaks the
// rate limiter below).
if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
}

// While shutting down (see shutdown() below), every response closes its connection, so a
// keep-alive connection doesn't hold the exit up until it times out.
let shuttingDown = false;
app.use((_req, res, next) => {
  if (shuttingDown) res.setHeader("Connection", "close");
  next();
});
app.use(helmet());
// CORS_ORIGIN may list several origins, comma-separated. Outside production, the 127.0.0.1 twin of
// each localhost origin is allowed too - the same dev UI opened either way must be able to log in.
const corsOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173").split(",").map((o) => o.trim()).filter(Boolean);
if (process.env.NODE_ENV !== "production") {
  corsOrigins.push(...corsOrigins.filter((o) => o.includes("//localhost")).map((o) => o.replace("//localhost", "//127.0.0.1")));
}
app.use(cors({ origin: corsOrigins }));
// express.json() consumes it. It authenticates by HMAC signature, not by a user token.
app.use(express.json());

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many login attempts, please try again later" },
});

// Per account as well as per IP: guessing one user's password from many addresses is limited too.
const loginAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `email:${String(req.body?.email ?? "").trim().toLowerCase()}`,
  message: { error: "Too many login attempts, please try again later" },
});

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
app.use("/api/auth/login", loginLimiter, loginAccountLimiter);
app.use("/api/auth", authRouter);
app.use("/api/overview", overviewRouter);
app.use("/api/esims", esimsRouter);
app.use("/api/collector", collectorRouter);
app.use("/api/devices", devicesRouter);
app.use("/api/logs", logsRouter);
app.use("/api/users", usersRouter);
app.use("/api/physical-sims", physicalSimsRouter);
app.use("/api/notifications", notificationsRouter);
app.use(apiErrorHandler);

const port = Number(process.env.PORT) || 4000;
const server = app.listen(port, () => {
  console.log(`eSIM Inbox Tracker API listening on port ${port}`);
  startCollectorScheduler();
  // Process managers that wait for a ready signal (e.g. PM2 wait_ready) count the start as done once we listen.
  process.send?.("ready");
});

// A deploy restarts the process (SIGINT/SIGTERM). Stop taking new requests and starting new
// background runs, let the requests already in flight finish, then exit. Most process managers kill after ~10 s; we give up a little before that.
const SHUTDOWN_GRACE_MS = 8_000;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received - finishing in-flight requests before exit`);
  stopCollectorScheduler();
  const exit = async (code: number) => {
    await prisma.$disconnect().catch(() => {});
    process.exit(code);
  };
  setTimeout(() => {
    console.error(`Requests still open after ${SHUTDOWN_GRACE_MS / 1000} s - exiting anyway`);
    void exit(1);
  }, SHUTDOWN_GRACE_MS).unref();
  server.close(() => void exit(0));
  // close() only drops the connections idle right now; keep dropping the ones that go idle later.
  server.closeIdleConnections();
  setInterval(() => server.closeIdleConnections(), 200).unref();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
