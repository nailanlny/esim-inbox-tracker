import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

// Gives a test file its own empty, fully migrated Postgres database and points DATABASE_URL at it.
// Call before importing anything that loads Prisma.
//
// Under `npm test` (scripts/test.ts) one shared Postgres is already running with a migrated
// template database, so this only clones the template (well under a second). Run a file on its
// own (`npx tsx --test test/x.test.ts`) and it falls back to starting a throwaway Postgres itself.
export async function startTestPostgres(prefix: string) {
  const sharedBaseUrl = process.env.TEST_PG_BASE_URL;
  const template = process.env.TEST_PG_TEMPLATE;
  if (sharedBaseUrl && template) return cloneTemplateDatabase(sharedBaseUrl, template, prefix);
  return startOwnPostgres(prefix);
}

async function cloneTemplateDatabase(baseUrl: string, template: string, prefix: string) {
  const name = `${prefix}_${process.pid}_${Date.now()}`.toLowerCase().replace(/[^a-z0-9_]/g, "_");
  const { PrismaClient } = await import("@prisma/client");
  const admin = new PrismaClient({ datasourceUrl: `${baseUrl}/postgres` });
  try {
    // Postgres refuses to clone a template while another clone of it is starting, so several test
    // files starting at once can collide briefly - retry instead of failing the file.
    for (let attempt = 1; ; attempt++) {
      try {
        await admin.$executeRawUnsafe(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);
        break;
      } catch (err) {
        if (attempt >= 20 || !String(err).includes("being accessed by other users")) throw err;
        await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
      }
    }
  } finally {
    await admin.$disconnect();
  }
  process.env.DATABASE_URL = `${baseUrl}/${name}`;
  // The shared server (and every database on it) is removed by scripts/test.ts after the run.
  return { async stop() {} };
}

async function startOwnPostgres(prefix: string) {
  const directory = mkdtempSync(path.join(tmpdir(), `${prefix}-`));
  const server = await startEmbeddedPostgres(path.join(directory, "data"));
  await server.pg.createDatabase("app_test");

  process.env.DATABASE_URL = `${server.baseUrl}/app_test`;
  migrate(process.env.DATABASE_URL);

  return {
    async stop() {
      await server.pg.stop();
      // Windows can keep the data dir locked after the server exits. It's a temp dir, so a failed
      // cleanup shouldn't fail the test run.
      try {
        rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch {}
    },
  };
}

// Shared with scripts/test.ts, which starts one server for the whole run. Pass initialise: false
// to start an existing data directory (a copy of the cached, already-migrated cluster).
export async function startEmbeddedPostgres(databaseDir: string, { initialise = true } = {}) {
  const port = await freePort();
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  const pg = new EmbeddedPostgres({
    databaseDir,
    user: "test",
    password: "test",
    port,
    // We delete the temp dir ourselves - the library's own cleanup throws EBUSY on Windows.
    persistent: true,
    // Windows initdb defaults to WIN1252, which rejects characters like "→" that a real (UTF8)
    // server stores fine.
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: () => {},
  });
  if (initialise) await pg.initialise();
  await pg.start();
  return { pg, baseUrl: `postgresql://test:test@127.0.0.1:${port}` };
}

export function migrate(databaseUrl: string) {
  execFileSync(process.execPath, [require.resolve("prisma/build/index.js"), "migrate", "deploy", "--schema", path.resolve(__dirname, "../../prisma/schema.prisma")], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: "pipe",
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (address && typeof address !== "string" ? resolve(address.port) : reject(new Error("no port"))));
    });
  });
}
