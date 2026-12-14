import { Router } from "express";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";

// Notification centre (the bell in the header): the signed-in user's own notifications only.
export const notificationsRouter = Router();

notificationsRouter.get("/", requireAuth, async (req, res) => {
  const userId = req.user!.sub;
  const [items, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { userId },
      include: {
        esim: { select: { id: true, internalId: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  res.json({ items, unreadCount });
});

notificationsRouter.post("/:id/read", requireAuth, async (req, res) => {
  const { count } = await prisma.notification.updateMany({
    where: { id: req.params.id, userId: req.user!.sub, readAt: null },
    data: { readAt: new Date() },
  });
  res.json({ updated: count });
});

notificationsRouter.post("/read-all", requireAuth, async (req, res) => {
  const { count } = await prisma.notification.updateMany({ where: { userId: req.user!.sub, readAt: null }, data: { readAt: new Date() } });
  res.json({ updated: count });
});
