import { Router } from "express";
import { ESIM_STATUSES, PHYSICAL_SIM_STATUSES } from "../constants";
import { prisma } from "../lib/prisma";
import { receivedInPeriodWhere } from "../lib/segments";
import { requireAuth } from "../middleware/auth";

// Overview: headline counts for eSIMs, physical SIMs, devices and the Collector. Optional
// ?receivedFrom=&receivedTo= narrows the "received in period" tiles (same filter as the lists).
export const overviewRouter = Router();

function byStatus(rows: { status: string; _count: { _all: number } }[], statuses: readonly string[]) {
  const counts: Record<string, number> = Object.fromEntries(statuses.map((s) => [s, 0]));
  for (const row of rows) counts[row.status] = row._count._all;
  return counts;
}

overviewRouter.get("/", requireAuth, async (req, res) => {
  const receivedFrom = typeof req.query.receivedFrom === "string" ? req.query.receivedFrom : undefined;
  const receivedTo = typeof req.query.receivedTo === "string" ? req.query.receivedTo : undefined;
  const received = receivedInPeriodWhere(receivedFrom, receivedTo);

  const [
    esimTotal,
    esimGroups,
    esimReceived,
    needsNewBarcode,
    barcodeReviewNeeded,
    openBarcodeRequests,
    simTotal,
    simGroups,
    simReceived,
    deviceTotal,
    devicesInUse,
    mailboxes,
    emailGroups,
  ] = await Promise.all([
    prisma.esim.count(),
    prisma.esim.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.esim.count({ where: received }),
    prisma.esim.count({ where: { needsNewBarcode: true } }),
    prisma.esim.count({ where: { barcodeReviewNeeded: true } }),
    prisma.esimBarcodeRequest.count({ where: { fulfilledAt: null, cancelledAt: null } }),
    prisma.physicalSim.count(),
    prisma.physicalSim.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.physicalSim.count({ where: received }),
    prisma.device.count(),
    prisma.device.count({ where: { OR: [{ esims: { some: {} } }, { physicalSims: { some: {} } }] } }),
    prisma.mailboxAccount.findMany({
      select: { id: true, label: true, status: true, isActive: true, lastSyncAt: true, lastSuccessfulSyncAt: true, totalEsimCollected: true },
      orderBy: { label: "asc" },
    }),
    prisma.emailLog.groupBy({ by: ["result"], _count: { _all: true } }),
  ]);

  res.json({
    esims: {
      total: esimTotal,
      byStatus: byStatus(esimGroups, ESIM_STATUSES),
      receivedInPeriod: esimReceived,
      needsNewBarcode,
      barcodeReviewNeeded,
      openBarcodeRequests,
    },
    physicalSims: {
      total: simTotal,
      byStatus: byStatus(simGroups, PHYSICAL_SIM_STATUSES),
      receivedInPeriod: simReceived,
    },
    devices: { total: deviceTotal, inUse: devicesInUse },
    collector: {
      mailboxes,
      emails: Object.fromEntries(emailGroups.map((g) => [g.result, g._count._all])),
    },
  });
});
