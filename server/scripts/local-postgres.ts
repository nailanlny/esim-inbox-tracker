// Local development Postgres without installing Postgres or Docker: embedded binaries, data kept
// between runs. Keep it running in its own terminal next to `npm run dev:server`:
//
//   npm run db:local --workspace server
//
// then set DATABASE_URL="postgresql://esim:esim@127.0.0.1:5433/esim_tracker" in server/.env.
//
// The data directory lives OUTSIDE the repo (default %LOCALAPPDATA%\esim-inbox-tracker\pgdata, or
// ~/.local/share/esim-inbox-tracker/pgdata) so file-sync tools (OneDrive, Dropbox, ...) never lock or
// dehydrate Postgres files. Override with LOCAL_PG_DIR.
import path from "node:path";
import os from "node:os";
import { existsSync, mkdirSync, readdirSync } from "node:fs";

const PORT = Number(process.env.LOCAL_PG_PORT ?? 5433);

export function localPgDataDir(): string {
  if (process.env.LOCAL_PG_DIR) return path.resolve(process.env.LOCAL_PG_DIR);
  const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), ".local", "share");
  return path.join(base, "esim-inbox-tracker", "pgdata");
}

async function main() {
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  const databaseDir = localPgDataDir();
  if (/onedrive/i.test(databaseDir)) {
    console.warn(`WARNING: ${databaseDir} is inside OneDrive - Postgres files there get corrupted. Set LOCAL_PG_DIR elsewhere.`);
  }
  const hasCluster = existsSync(path.join(databaseDir, "PG_VERSION")) && existsSync(path.join(databaseDir, "global", "pg_control"));
  if (!hasCluster && existsSync(databaseDir) && readdirSync(databaseDir).length > 0) {
    throw new Error(`${databaseDir} exists but is not a complete Postgres cluster (a failed init?). Rename or delete it, then run again.`);
  }
  const isNew = !hasCluster;
  mkdirSync(path.dirname(databaseDir), { recursive: true });
  const pg = new EmbeddedPostgres({
    databaseDir,
    user: "esim",
    password: "esim",
    port: PORT,
    persistent: true,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
  });
  if (isNew) await pg.initialise();
  await pg.start();
  if (isNew) {
    await pg.createDatabase("esim_tracker");
    console.log("New empty database - in server/: npx prisma migrate deploy; npm run seed");
  }
  console.log(`Local Postgres ready: postgresql://esim:esim@127.0.0.1:${PORT}/esim_tracker (data: ${databaseDir}) (Ctrl+C to stop)`);

  const stop = async () => {
    await pg.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
