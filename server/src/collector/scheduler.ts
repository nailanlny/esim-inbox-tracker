import { prisma } from "../lib/prisma";
import { runCollectorSyncForAccount } from "./service";

// each mailbox account's polling interval is configurable without
// a redeploy. Every account gets its own self-rescheduling timer, re-read from the DB on every
// cycle, so a config change (interval, active/inactive) takes effect on its very next tick.
const timers = new Map<string, NodeJS.Timeout>();

// Each account's schedule has a "generation" number, bumped by restart/stop. A timer chain only
// reschedules itself if its own generation is still current - otherwise a newer chain has
// already taken over and this stale one quietly stops. Without this, restarting a schedule while
// its sync is mid-flight (e.g. editing the polling interval while a poll is running) could
// orphan the old timer instead of replacing it: the old chain's `finally` still fires after the
// restart and reschedules itself, leaving two independent timer chains polling the same mailbox
// forever.
const generations = new Map<string, number>();
const RETRY_AFTER_ERROR_MS = 60_000;

function currentGeneration(accountId: string): number {
  return generations.get(accountId) ?? 0;
}

async function scheduleAccount(accountId: string, generation: number) {
  if (generation !== currentGeneration(accountId)) return; // superseded before we even started

  let account;
  try {
    account = await prisma.mailboxAccount.findUnique({ where: { id: accountId } });
  } catch (err) {
    // Callers fire-and-forget this, so a throw here would be an unhandled rejection - which takes
    // the whole API down on a momentary database outage. Log it and try again shortly instead, so
    // the mailbox keeps being polled once the database is back.
    console.error(`Collector schedule for mailbox account ${accountId} couldn't read its settings, retrying in 1 minute:`, err);
    if (generation === currentGeneration(accountId)) {
      timers.set(accountId, setTimeout(() => void scheduleAccount(accountId, generation), RETRY_AFTER_ERROR_MS));
    }
    return;
  }
  if (!account || !account.isActive || generation !== currentGeneration(accountId)) {
    timers.delete(accountId);
    return;
  }

  const intervalMs = Math.max(1, account.pollingIntervalMinutes) * 60_000;
  const timer = setTimeout(async () => {
    if (generation !== currentGeneration(accountId)) return; // superseded while waiting
    try {
      await runCollectorSyncForAccount(accountId);
    } catch (err) {
      console.error(`Collector sync error for mailbox account ${accountId}:`, err);
    } finally {
      void scheduleAccount(accountId, generation);
    }
  }, intervalMs);

  timers.set(accountId, timer);
}

export async function startCollectorScheduler() {
  let accounts;
  try {
    // A restart (e.g. a deploy) kills any sync mid-flight, leaving its account stuck on RUNNING
    // until the next poll finishes. The API runs as a single PM2 process, so nothing can really be
    // running at boot - put those back to IDLE. The interrupted emails are still UNREAD / within
    // newer_than:1d, so the next sync picks them up.
    await prisma.mailboxAccount.updateMany({ where: { status: "RUNNING" }, data: { status: "IDLE" } });
    accounts = await prisma.mailboxAccount.findMany({ where: { isActive: true } });
  } catch (err) {
    // Called fire-and-forget at boot: with the database not up yet, throwing here would crash the
    // API before it serves anything. Keep the API up and try again shortly.
    console.error("eSIM Collector scheduler couldn't read mailbox accounts (database not reachable?), retrying in 1 minute:", err);
    setTimeout(() => void startCollectorScheduler(), RETRY_AFTER_ERROR_MS);
    return;
  }
  for (const account of accounts) void scheduleAccount(account.id, currentGeneration(account.id));
  console.log(`eSIM Collector scheduler started for ${accounts.length} mailbox account(s)`);
}

// Called after a mailbox account is created, or its polling interval / active flag changes,
// so the schedule reflects the new config immediately instead of waiting for the next restart.
export function restartAccountSchedule(accountId: string) {
  const existing = timers.get(accountId);
  if (existing) clearTimeout(existing);
  const generation = currentGeneration(accountId) + 1;
  generations.set(accountId, generation);
  void scheduleAccount(accountId, generation);
}

// Called on shutdown (a deploy): no new mailbox sync starts while in-flight requests finish.
export function stopCollectorScheduler() {
  for (const accountId of [...timers.keys()]) stopAccountSchedule(accountId);
}

// Called when a mailbox account is deleted or deactivated.
export function stopAccountSchedule(accountId: string) {
  const existing = timers.get(accountId);
  if (existing) clearTimeout(existing);
  timers.delete(accountId);
  generations.set(accountId, currentGeneration(accountId) + 1); // invalidate any chain in flight
}
