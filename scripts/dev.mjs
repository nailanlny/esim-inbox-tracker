// `npm run dev` - starts everything local development needs, in order, in one terminal:
//
//   [db]  local Postgres (only when server/.env points DATABASE_URL at it, 127.0.0.1:5433)
//   [api] the API (server, port from server/.env PORT, default 4000)
//   [web] the UI (client, Vite on 5173)
//
// Each one is started only after the previous one accepts connections, and skipped when it's
// already running (e.g. a database left open in another terminal). If one of them stops, it says so
// loudly - a dead API otherwise only shows up as "can't log in" / empty tables. Ctrl+C stops what
// this script started.
import { spawn, execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readEnv(file) {
  try {
    return Object.fromEntries(
      readFileSync(file, "utf8")
        .split(/\r?\n/)
        .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"#]*?)"?\s*(#.*)?$/))
        .filter(Boolean)
        .map((m) => [m[1], m[2]])
    );
  } catch {
    return {};
  }
}

const env = readEnv(path.join(root, "server", ".env"));
const apiPort = Number(env.PORT || 4000);
const webPort = 5173;
const dbPort = Number(process.env.LOCAL_PG_PORT || 5433);
const usesLocalDb = new RegExp(`@(127\\.0\\.0\\.1|localhost):${dbPort}/`).test(env.DATABASE_URL ?? "");

const COLORS = { db: "\x1b[35m", api: "\x1b[36m", web: "\x1b[32m", dev: "\x1b[33m" };
const RESET = "\x1b[0m";
const log = (name, line) => console.log(`${COLORS[name]}[${name}]${RESET} ${line}`);

// Vite listens on ::1 only, the API and Postgres on IPv4 - so ask both.
function connects(port, host) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
  });
}
async function isListening(port) {
  return (await connects(port, "127.0.0.1")) || (await connects(port, "::1"));
}

// Asks the server on `port` whether it speaks Postgres: an SSLRequest gets a one-byte "S"/"N" back
// from a live server, nothing (or an error) from a stuck one.
function postgresAnswers(port, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    const done = (ok) => (socket.destroy(), resolve(ok));
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("error", () => done(false));
    socket.once("connect", () => socket.write(Buffer.from([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f])));
    socket.once("data", (data) => done(data[0] === 0x53 || data[0] === 0x4e));
  });
}

async function waitFor(name, port, seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    if (await isListening(port)) return true;
    if (exited.has(name)) return false;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

const children = new Map();
const exited = new Set();
let stopping = false;

function start(name, npmArgs) {
  const child = spawn(`npm ${npmArgs.join(" ")}`, { cwd: root, shell: true, env: { ...process.env, FORCE_COLOR: "1" } });
  children.set(name, child);
  const pipe = (stream) => {
    let buffer = "";
    stream.on("data", (chunk) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      for (const line of lines) if (line.trim()) log(name, line);
    });
  };
  pipe(child.stdout);
  pipe(child.stderr);
  child.on("exit", (code) => {
    exited.add(name);
    children.delete(name);
    if (stopping) return;
    log("dev", `\x1b[41m ${name.toUpperCase()} STOPPED (exit ${code}) \x1b[0m - see the [${name}] lines above.` +
      (name === "api" ? " Login and data won't work until it runs again." : "") +
      (name === "db" ? " The API can't read data without it." : ""));
  });
}

function stopAll() {
  if (stopping) return;
  stopping = true;
  for (const [name, child] of children) {
    log("dev", `stopping ${name}…`);
    try {
      if (process.platform === "win32") execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: "ignore" });
      else child.kill("SIGTERM");
    } catch {
      // already gone
    }
  }
  setTimeout(() => process.exit(0), 500);
}
process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);

async function main() {
  if (usesLocalDb) {
    if (await isListening(dbPort)) {
      // An open port isn't enough: a Postgres whose launcher died can keep the port while no longer
      // serving, and everything downstream then fails with "can't reach database server".
      if (!(await postgresAnswers(dbPort))) {
        return log(
          "dev",
          `\x1b[41m port ${dbPort} is open but the database there doesn't answer \x1b[0m - stop it with\n` +
            String.raw`      node_modules\@embedded-postgres\windows-x64\native\bin\pg_ctl stop -D "%LOCALAPPDATA%\esim-inbox-tracker\pgdata" -m fast` +
            "\n      then run `npm run dev` again."
        );
      }
      log("db", `already running on ${dbPort} - using it`);
    } else {
      start("db", ["run", "db:local", "--workspace", "server"]);
      if (!(await waitFor("db", dbPort, 60))) return log("dev", `the database didn't come up on ${dbPort} - stopping here`);
    }
  } else {
    log("db", "DATABASE_URL is not the local database - not starting one");
  }

  if (await isListening(apiPort)) log("api", `something is already running on ${apiPort} - using it (stop it first to get a fresh API)`);
  else {
    start("api", ["run", "dev", "--workspace", "server"]);
    if (!(await waitFor("api", apiPort, 90))) return log("dev", `the API didn't come up on ${apiPort} - see the [api] lines above`);
  }

  if (await isListening(webPort)) log("web", `already running on ${webPort} - using it`);
  else start("web", ["run", "dev", "--workspace", "client"]);
  if (await waitFor("web", webPort, 60)) log("dev", `\x1b[1mready: open http://localhost:${webPort}\x1b[0m`);
  watchPorts();
}

// A crashed API doesn't end its process: `tsx watch` stays alive waiting for a file change. So also
// watch the ports, and say when one goes down (and when it's back).
function watchPorts() {
  const watched = [
    ...(usesLocalDb ? [{ name: "db", port: dbPort, hint: "Run `npm run db:local --workspace server` again." }] : []),
    { name: "api", port: apiPort, hint: "Look for the error in the [api] lines above; saving any server file restarts it (or Ctrl+C and `npm run dev`)." },
    { name: "web", port: webPort, hint: "Ctrl+C and `npm run dev` again." },
  ];
  const up = new Map(watched.map((w) => [w.name, true]));
  setInterval(async () => {
    if (stopping) return;
    for (const w of watched) {
      const now = await isListening(w.port);
      if (up.get(w.name) && !now) log("dev", `\x1b[41m ${w.name.toUpperCase()} IS DOWN \x1b[0m (nothing on port ${w.port}). ${w.hint}`);
      if (!up.get(w.name) && now) log("dev", `${w.name} is back up on port ${w.port}`);
      up.set(w.name, now);
    }
  }, 3000);
}

main();
