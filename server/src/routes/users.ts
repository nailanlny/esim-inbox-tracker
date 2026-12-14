import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { ROLES, ROLE_GROUPS } from "../constants";

export const usersRouter = Router();

const userSelect = { id: true, name: true, email: true, role: true, createdAt: true } as const;

// User management: restricted to SUPER_ADMIN so no other role can grant itself more access.
usersRouter.get("/", requireAuth, requireRole(...ROLE_GROUPS.MANAGE_USERS), async (_req, res) => {
  const users = await prisma.user.findMany({ select: userSelect, orderBy: { createdAt: "asc" } });
  res.json({ items: users });
});

const createUserSchema = z.object({
  name: z.string().trim().min(1),
  email: z.string().trim().email(),
  password: z.string().min(8, "Password must be at least 8 characters"),
  role: z.enum(ROLES),
});

usersRouter.post("/", requireAuth, requireRole(...ROLE_GROUPS.MANAGE_USERS), async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const passwordHash = await bcrypt.hash(parsed.data.password, 10);
  try {
    const user = await prisma.user.create({
      data: { name: parsed.data.name, email: parsed.data.email, role: parsed.data.role, passwordHash },
      select: userSelect,
    });
    res.status(201).json(user);
  } catch {
    res.status(409).json({ error: "A user with this email already exists" });
  }
});

const updateUserSchema = z.object({
  name: z.string().trim().min(1).optional(),
  role: z.enum(ROLES).optional(),
  password: z.string().min(8, "Password must be at least 8 characters").optional(),
});

usersRouter.patch("/:id", requireAuth, requireRole(...ROLE_GROUPS.MANAGE_USERS), async (req, res) => {
  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const user = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!user) return res.status(404).json({ error: "User not found" });

  // Guard against locking the system out of its only SUPER_ADMIN account.
  if (user.role === "SUPER_ADMIN" && parsed.data.role && parsed.data.role !== "SUPER_ADMIN") {
    const superAdminCount = await prisma.user.count({ where: { role: "SUPER_ADMIN" } });
    if (superAdminCount <= 1) {
      return res.status(400).json({ error: "Cannot demote the last remaining Super Admin" });
    }
  }

  const data: Record<string, unknown> = {};
  if (parsed.data.name) data.name = parsed.data.name;
  if (parsed.data.role) data.role = parsed.data.role;
  if (parsed.data.password) data.passwordHash = await bcrypt.hash(parsed.data.password, 10);

  const updated = await prisma.user.update({ where: { id: user.id }, data, select: userSelect });
  res.json(updated);
});

usersRouter.delete("/:id", requireAuth, requireRole(...ROLE_GROUPS.MANAGE_USERS), async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!user) return res.status(404).json({ error: "User not found" });

  if (user.id === req.user?.sub) {
    return res.status(400).json({ error: "You cannot delete your own account" });
  }

  if (user.role === "SUPER_ADMIN") {
    const superAdminCount = await prisma.user.count({ where: { role: "SUPER_ADMIN" } });
    if (superAdminCount <= 1) {
      return res.status(400).json({ error: "Cannot delete the last remaining Super Admin" });
    }
  }

  await prisma.user.delete({ where: { id: user.id } });
  res.status(204).send();
});
