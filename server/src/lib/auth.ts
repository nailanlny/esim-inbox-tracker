import { createHmac } from "node:crypto";
import jwt from "jsonwebtoken";

// No insecure fallback: a shared default secret would let anyone forge a valid login token.
// Fail at startup instead of silently signing tokens the whole world can also sign.
function requireJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET must be set (see server/.env.example)");
  }
  return secret;
}

const JWT_SECRET = requireJwtSecret();
// Gmail OAuth state tokens are signed with a key derived from JWT_SECRET, so neither kind of token can
// stand in for the other (no new env var needed).
const OAUTH_STATE_SECRET = createHmac("sha256", JWT_SECRET).update("gmail-oauth-state").digest("base64");

export interface AuthTokenPayload {
  sub: string;
  email: string;
  role: string;
  name: string;
}

export function signAuthToken(payload: AuthTokenPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "12h" });
}

export function verifyAuthToken(token: string): AuthTokenPayload {
  const decoded = jwt.verify(token, JWT_SECRET) as AuthTokenPayload & { purpose?: unknown };
  if (decoded.purpose !== undefined) throw new Error("Not a login token");
  return decoded;
}

export interface GmailOAuthStatePayload {
  purpose: "gmail-oauth";
  userId: string;
  accountId?: string; // when reconnecting/refreshing an existing Gmail mailbox account
}

// The Gmail "Connect" click causes a full browser navigation (not a fetch), so the JWT bearer
// token used everywhere else can't be attached via header. Instead, the frontend first asks for
// a short-lived signed state token (over an authenticated API call) and forwards it through
// Google's own `state` param, which the OAuth start/callback routes verify - this both proves
// who initiated the flow and doubles as OAuth2's usual CSRF protection.
export function signGmailOAuthState(payload: GmailOAuthStatePayload): string {
  return jwt.sign(payload, OAUTH_STATE_SECRET, { expiresIn: "10m" });
}

export function verifyGmailOAuthState(token: string): GmailOAuthStatePayload {
  const decoded = jwt.verify(token, OAUTH_STATE_SECRET) as GmailOAuthStatePayload;
  if (decoded.purpose !== "gmail-oauth") throw new Error("Invalid OAuth state token");
  return decoded;
}
