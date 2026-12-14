// Closes gaps in ESIM-XXXXXX numbering left behind by deleted records (e.g. ESIM-000301 removed
// as bad data -> ESIM-000302 becomes ESIM-000301, and so on). Rows keep their current order and
// rows below the first gap are not touched. The `esim_internal_id` counter is set to the new
// highest number so newly collected eSIMs continue right after.
//
// Safe while the eSIM collector is running: the transaction first locks the counter row, so the
// collector's nextEsimInternalId() waits until the renumber commits and then gets the right next
// number. It then waits a few seconds so a save that already took its number finishes first.
//
// Default is a dry run; pass --apply to write.
//   npx tsx scripts/renumber-esim-ids.ts            # dry run, prints the plan
//   npx tsx scripts/renumber-esim-ids.ts --apply
import { prisma } from "../src/lib/prisma";

const COUNTER_NAME = "esim_internal_id";
const ID_PATTERN = /^ESIM-(\d{6})$/;
const IN_FLIGHT_WAIT_MS = 3000;

const formatId = (n: number) => `ESIM-${String(n).padStart(6, "0")}`;

type Move = { id: string; from: string; to: string };

async function main() {
  const apply = process.argv.includes("--apply");

  const result = await prisma.$transaction(
    async (tx) => {
      // Holding this lock blocks the collector's counter increment until we commit.
      if (apply) {
        await tx.$queryRaw`SELECT value FROM "Counter" WHERE name = ${COUNTER_NAME} FOR UPDATE`;
        await new Promise((resolve) => setTimeout(resolve, IN_FLIGHT_WAIT_MS));
      }

      const counter = await tx.counter.findUnique({ where: { name: COUNTER_NAME } });
      const esims = await tx.esim.findMany({ select: { id: true, internalId: true } });

      const numbered = esims
        .map((e) => ({ id: e.id, internalId: e.internalId, n: Number(ID_PATTERN.exec(e.internalId)?.[1]) }))
        .filter((e) => Number.isInteger(e.n) && e.n > 0)
        .sort((a, b) => a.n - b.n);
      const unrecognised = esims.filter((e) => !ID_PATTERN.test(e.internalId)).map((e) => e.internalId);

      const moves: Move[] = [];
      numbered.forEach((e, i) => {
        const to = formatId(i + 1);
        if (to !== e.internalId) moves.push({ id: e.id, from: e.internalId, to });
      });
      const newMax = numbered.length;

      if (apply && moves.length > 0) {
        // Two phases: the final number can still belong to a row that hasn't moved yet.
        for (const m of moves) {
          await tx.esim.update({ where: { id: m.id }, data: { internalId: `TMP-${m.id}` } });
        }
        for (const m of moves) {
          await tx.esim.update({ where: { id: m.id }, data: { internalId: m.to } });
        }
      }
      if (apply) {
        await tx.counter.upsert({
          where: { name: COUNTER_NAME },
          create: { name: COUNTER_NAME, value: newMax },
          update: { value: newMax },
        });
      }

      return { counterBefore: counter?.value ?? 0, total: esims.length, newMax, moves, unrecognised };
    },
    { timeout: 60_000, maxWait: 10_000 }
  );

  for (const m of result.moves) console.log(`${m.from} -> ${m.to}`);
  if (result.unrecognised.length > 0) {
    console.log(`Left as-is (not ESIM-NNNNNN): ${result.unrecognised.join(", ")}`);
  }
  console.log(
    `${apply ? "Applied" : "Dry run"}: ${result.total} eSIM(s), ${result.moves.length} renumbered, ` +
      `counter ${result.counterBefore} -> ${result.newMax}.` +
      (apply ? "" : " Re-run with --apply to write.")
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
