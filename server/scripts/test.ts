// `npm test` entry point. Starts ONE embedded Postgres for the whole run, holding a migrated
// template database, then runs the test files in parallel - each file clones the template into its
// own database (see test/helpers/postgres.ts). Before this, every file started its own Postgres and
// ran every migration (~20 s per file), and parallel runs hung on orphaned postgres processes on
// Windows.
//
// initdb + migrations still take ~15-20 s, so the migrated cluster is cached in the OS temp dir
// (esim-tracker-pgtest-cache) and only rebuilt when prisma/migrations changes. Each run starts from a fresh copy of the cache.
//
//   npm test                                   all files
//   npm test -- test/overview-filters.test.ts  only these files
//   TEST_CONCURRENCY=1 npm test                serial (debugging)
//   TEST_PG_NO_CACHE=1 npm test                ignore the cache (rebuild from scratch)
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { migrate, startEmbeddedPostgres } from "../test/helpers/postgres";

const TEMPLATE = "app_template";
const serverDir = path.resolve(__dirname, "..");
// Outside the repo, so a synced/indexed working folder never sees the 50 MB cluster.
const cacheRoot = path.join(tmpdir(), "esim-tracker-pgtest-cache");

async function main() {
  const requested = process.argv.slice(2);
  const files = requested.length
    ? requested
    : readdirSync(path.join(serverDir, "test"))
        .filter((file) => file.endsWith(".test.ts"))
        .sort()
        .map((file) => path.join("test", file));
  const concurrency = Number(process.env.TEST_CONCURRENCY) || Math.max(1, Math.min(6, availableParallelism() - 2));

  const started = Date.now();
  const directory = mkdtempSync(path.join(tmpdir(), "esim-tracker-test-run-"));
  const dataDir = path.join(directory, "data");
  const server = await startMigratedServer(dataDir);

  let stopping: Promise<void> | undefined;
  const stop = () =>
    (stopping ??= (async () => {
      await server.pg.stop().catch(() => {});
      removeDir(directory);
    })());
  process.on("SIGINT", () => void stop().then(() => process.exit(130)));

  let exitCode = 1;
  try {
    console.log(`Test Postgres ready in ${seconds(started)} s (${server.source}) - running ${files.length} file(s), ${concurrency} at a time`);
    exitCode = await new Promise<number>((resolve) => {
      const child = spawn(process.execPath, [require.resolve("tsx/cli"), "--test", `--test-concurrency=${concurrency}`, ...files], {
        cwd: serverDir,
        stdio: "inherit",
        env: { ...process.env, TEST_PG_BASE_URL: server.baseUrl, TEST_PG_TEMPLATE: TEMPLATE },
      });
      child.on("exit", (code) => resolve(code ?? 1));
    });
  } finally {
    await stop();
  }
  console.log(`Total ${seconds(started)} s`);
  process.exit(exitCode);
}

// A Postgres running on dataDir with the migrated template database in it.
async function startMigratedServer(dataDir: string) {
  const cacheDir = path.join(cacheRoot, migrationsHash());
  const useCache = !process.env.TEST_PG_NO_CACHE;

  if (useCache && existsSync(cacheDir)) {
    cpSync(cacheDir, dataDir, { recursive: true });
    return { ...(await startEmbeddedPostgres(dataDir, { initialise: false })), source: "cached cluster" };
  }

  const server = await startEmbeddedPostgres(dataDir);
  await server.pg.createDatabase(TEMPLATE);
  migrate(`${server.baseUrl}/${TEMPLATE}`);
  if (!useCache) return { ...server, source: "fresh, cache off" };

  // Save a copy of the stopped, freshly migrated cluster for the next run. Older caches (from
  // earlier migration sets) are removed; a half-written cache is never left under its final name.
  await server.pg.stop();
  removeDir(cacheRoot);
  const partial = `${cacheDir}.partial`;
  cpSync(dataDir, partial, { recursive: true });
  renameSync(partial, cacheDir);
  return { ...(await startEmbeddedPostgres(dataDir, { initialise: false })), source: "fresh, cache saved" };
}

// Changes whenever a migration is added or edited, or the embedded Postgres version changes.
function migrationsHash() {
  const hash = createHash("sha256");
  // embedded-postgres doesn't export its package.json; the version pinned in ours is the same thing.
  const ownPackage = JSON.parse(readFileSync(path.join(serverDir, "package.json"), "utf8"));
  hash.update(String(ownPackage.devDependencies["embedded-postgres"]));
  const migrationsDir = path.join(serverDir, "prisma", "migrations");
  for (const entry of readdirSync(migrationsDir, { recursive: true }).map(String).sort()) {
    const file = path.join(migrationsDir, entry);
    if (entry.endsWith(".sql") || entry.endsWith(".toml")) hash.update(entry).update(readFileSync(file));
  }
  return hash.digest("hex").slice(0, 16);
}

function removeDir(directory: string) {
  // Windows can keep a data dir locked briefly after Postgres exits; a leftover temp dir is harmless.
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {}
}

function seconds(since: number) {
  return ((Date.now() - since) / 1000).toFixed(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
