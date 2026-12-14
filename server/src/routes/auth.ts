import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { signAuthToken } from "../lib/auth";
import { requireAuth } from "../middleware/auth";

export const authRouter = Router();

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Email and password are required" });
  }

  const { email, password } = parsed.data;
  const user = await prisma.user.findUnique({ where: { email } });
  // Compare against a dummy hash when the email is unknown, so the response takes as long either way and
  // its timing doesn't tell which emails have an account.
  const valid = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !valid) {
    return res.status(401).json({ error: "Invalid email or password" });
  }

  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    role: user.role,
    name: user.name,
  });

  res.json({
    token,
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
  });
});

authRouter.get("/me", requireAuth, (req, res) => {
  // req.user is the raw JWT payload ({ sub, email, role, name }) - reshape to match the
  // AuthUser type (`id`, not `sub`) that /login already returns, so a future caller of /me
  // doesn't get a silently-undefined `user.id`.
  const { sub, email, role, name } = req.user!;
  res.json({ user: { id: sub, email, role, name } });
});
