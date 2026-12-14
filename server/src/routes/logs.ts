import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { userFilter } from "../lib/userFilter";
import {
  EMAIL_PROCESS_RESULTS,
  ESIM_STATUSES,
  PHYSICAL_SIM_STATUSES,
} from "../constants";

export const logsRouter = Router();

const dateRangeSchema = {
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
};

const userFilterSchema = { userId: z.string().trim().min(1).optional() };

function dateFilter(from?: string, to?: string) {
  if (!from && !to) return undefined;
  return {
    ...(from ? { gte: new Date(from) } : {}),
    ...(to ? { lte: new Date(to) } : {}),
  };
}

// Options for the Logs "All Users" dropdown. Every signed-in user can read the Logs, so this is a
// plain name list - the full /users endpoint is limited to user managers.
logsRouter.get("/users", requireAuth, async (_req, res) => {
  const items = await prisma.user.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } });
  res.json({ items });
});

const emailLogQuerySchema = z.object({
  result: z.enum(EMAIL_PROCESS_RESULTS).optional(),
  search: z.string().trim().optional(),
  mailboxAccountId: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  ...dateRangeSchema,
});

// Logs menu: full email processing history, unlike the Collector page's compact
// widget which only shows a handful of recent entries. Filterable by mailbox account, so it's
// easy to see how many emails came from mailbox A vs mailbox B.
logsRouter.get("/email", requireAuth, async (req, res) => {
  const parsed = emailLogQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { result, search, mailboxAccountId, page, pageSize, from, to } = parsed.data;

  const where: Record<string, unknown> = {};
  if (result) where.result = result;
  if (mailboxAccountId) where.mailboxAccountId = mailboxAccountId;
  const processedAt = dateFilter(from, to);
  if (processedAt) where.processedAt = processedAt;
  if (search) {
    where.OR = [{ subject: { contains: search, mode: "insensitive" } }, { sender: { contains: search, mode: "insensitive" } }];
  }

  const [items, total] = await Promise.all([
    prisma.emailLog.findMany({
      where,
      include: {
        esim: { select: { id: true, internalId: true } },
        mailboxAccount: { select: { id: true, label: true } },
      },
      orderBy: { processedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.emailLog.count({ where }),
  ]);

  res.json({ items, total, page, pageSize });
});

const statusHistoryQuerySchema = z.object({
  status: z.enum(ESIM_STATUSES).optional(),
  search: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  ...dateRangeSchema,
  ...userFilterSchema,
});

// Logs menu: full history of eSIM status changes (including device assignment),
// used as the audit trail.
logsRouter.get("/status-history", requireAuth, async (req, res) => {
  const parsed = statusHistoryQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { status, search, page, pageSize, from, to, userId } = parsed.data;

  const where: Record<string, unknown> = {};
  if (status) where.toStatus = status;
  const changedById = userFilter(userId);
  if (changedById !== undefined) where.changedById = changedById;
  const changedAt = dateFilter(from, to);
  if (changedAt) where.changedAt = changedAt;
  if (search) {
    where.esim = { internalId: { contains: search, mode: "insensitive" } };
  }

  const [items, total] = await Promise.all([
    prisma.esimStatusHistory.findMany({
      where,
      include: {
        esim: { select: { id: true, internalId: true, device: { select: { label: true } } } },
        changedBy: { select: { id: true, name: true } },
      },
      orderBy: { changedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.esimStatusHistory.count({ where }),
  ]);

  res.json({ items, total, page, pageSize });
});

const physicalSimHistoryQuerySchema = z.object({
  status: z.enum(PHYSICAL_SIM_STATUSES).optional(),
  search: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  ...dateRangeSchema,
  ...userFilterSchema,
});

// Logs menu (third tab): full history of physical SIM status changes (including device
// assignment) - same audit-trail role as /status-history for eSIM.
logsRouter.get("/physical-sim-history", requireAuth, async (req, res) => {
  const parsed = physicalSimHistoryQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { status, search, page, pageSize, from, to, userId } = parsed.data;

  const where: Record<string, unknown> = {};
  if (status) where.toStatus = status;
  const changedById = userFilter(userId);
  if (changedById !== undefined) where.changedById = changedById;
  const changedAt = dateFilter(from, to);
  if (changedAt) where.changedAt = changedAt;
  if (search) {
    where.physicalSim = { internalId: { contains: search, mode: "insensitive" } };
  }

  const [items, total] = await Promise.all([
    prisma.physicalSimStatusHistory.findMany({
      where,
      include: {
        physicalSim: { select: { id: true, internalId: true, device: { select: { label: true } } } },
        changedBy: { select: { id: true, name: true } },
      },
      orderBy: { changedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.physicalSimStatusHistory.count({ where }),
  ]);

  res.json({ items, total, page, pageSize });
});

