import { NextFunction, Request, Response } from "express";
import { AuthTokenPayload, verifyAuthToken } from "../lib/auth";
import { prisma } from "../lib/prisma";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthTokenPayload;
    }
  }
}

// Security: dashboard access requires authentication.
// The token only proves who signed in; the user is looked up on every request so a deleted user is
// locked out at once and a role change applies at once, not when the 12 h token runs out.
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing or invalid Authorization header" });
  }

  let payload: AuthTokenPayload;
  try {
    payload = verifyAuthToken(header.slice("Bearer ".length));
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  if (typeof payload.sub !== "string" || !payload.sub) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { id: true, email: true, role: true, name: true },
  });
  if (!user) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
  req.user = { sub: user.id, email: user.email, role: user.role, name: user.name };
  next();
}

// Role-based access control across modules
export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: "Forbidden" });
    }
    next();
  };
}
