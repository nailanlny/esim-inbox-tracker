import { Router } from "express";
import { z } from "zod";
import { google } from "googleapis";
import { prisma } from "../lib/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { ROLE_GROUPS } from "../constants";
import { runCollectorSyncAll, runCollectorSyncForAccount } from "../collector/service";
import { restartAccountSchedule, stopAccountSchedule } from "../collector/scheduler";
import { getGoogleOAuthClient, isGoogleOAuthConfigured, GMAIL_OAUTH_SCOPES } from "../collector/googleOAuth";
import { signGmailOAuthState, verifyGmailOAuthState } from "../lib/auth";
import { encryptSecret } from "../lib/secretBox";

export const collectorRouter = Router();

const accountSelect = {
  id: true,
  label: true,
  dedicatedEmail: true,
  providerType: true,
  isActive: true,
  pollingIntervalMinutes: true,
  status: true,
  lastSyncAt: true,
  lastSuccessfulSyncAt: true,
  lastErrorMessage: true,
  totalEmailProcessed: true,
  totalEsimCollected: true,
  imapHost: true,
  imapPort: true,
  imapSecure: true,
  imapUser: true,
  createdAt: true,
  updatedAt: true,
  // Never select imapPassword/gmailRefreshToken/gmailAccessToken - credentials stay server-side.
} as const;

// Collector menu: one row per dedicated mailbox. This is where "how many eSIMs came from
// mailbox A vs mailbox B" is answered, and where mailboxes are added/reconfigured/removed.
// eSIM Inventory has its own compact status + a global "Sync Now" that loops over every account.
collectorRouter.get("/accounts", requireAuth, async (_req, res) => {
  const accounts = await prisma.mailboxAccount.findMany({
    select: accountSelect,
    orderBy: { createdAt: "asc" },
  });
  res.json({ items: accounts });
});

collectorRouter.get("/accounts/:id", requireAuth, async (req, res) => {
  const account = await prisma.mailboxAccount.findUnique({
    where: { id: req.params.id },
    select: accountSelect,
  });
  if (!account) return res.status(404).json({ error: "Mailbox account not found" });

  const recentFailures = await prisma.emailLog.findMany({
    where: { mailboxAccountId: account.id, result: "FAILED" },
    orderBy: { processedAt: "desc" },
    take: 10,
  });

  res.json({ ...account, recentFailures });
});

const createAccountSchema = z.object({
  label: z.string().trim().min(1),
  dedicatedEmail: z.string().trim().email(),
  pollingIntervalMinutes: z.number().int().min(1).max(1440).default(5),
  imapHost: z.string().trim().optional(),
  imapPort: z.number().int().min(1).max(65535).optional(),
  imapSecure: z.boolean().default(true),
  imapUser: z.string().trim().optional(),
  imapPassword: z.string().optional(),
});

// Adds an IMAP-based mailbox (Gmail mailboxes are added via the OAuth connect flow below).
// Leaving the IMAP fields empty runs that mailbox in mock mode - useful for demos before real
// credentials are available.
collectorRouter.post(
  "/accounts",
  requireAuth,
  requireRole(...ROLE_GROUPS.MANAGE_COLLECTOR_CONFIG),
  async (req, res) => {
    const parsed = createAccountSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    try {
      const account = await prisma.mailboxAccount.create({
        data: { ...parsed.data, imapPassword: encryptSecret(parsed.data.imapPassword), providerType: "IMAP" },
        select: accountSelect,
      });
      restartAccountSchedule(account.id);
      res.status(201).json(account);
    } catch {
      res.status(409).json({ error: "That label or dedicated email is already in use" });
    }
  }
);

const updateAccountSchema = createAccountSchema.partial().extend({
  isActive: z.boolean().optional(),
});

collectorRouter.patch(
  "/accounts/:id",
  requireAuth,
  requireRole(...ROLE_GROUPS.MANAGE_COLLECTOR_CONFIG),
  async (req, res) => {
    const parsed = updateAccountSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    const existing = await prisma.mailboxAccount.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Mailbox account not found" });

    try {
      const account = await prisma.mailboxAccount.update({
        where: { id: existing.id },
        data: { ...parsed.data, imapPassword: encryptSecret(parsed.data.imapPassword) },
        select: accountSelect,
      });
      if (account.isActive) restartAccountSchedule(account.id);
      else stopAccountSchedule(account.id);
      res.json(account);
    } catch {
      res.status(409).json({ error: "That label or dedicated email is already in use" });
    }
  }
);

collectorRouter.delete(
  "/accounts/:id",
  requireAuth,
  requireRole(...ROLE_GROUPS.MANAGE_COLLECTOR_CONFIG),
  async (req, res) => {
    const existing = await prisma.mailboxAccount.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Mailbox account not found" });

    stopAccountSchedule(existing.id);
    await prisma.mailboxAccount.delete({ where: { id: existing.id } });
    res.status(204).send();
  }
);

// Manual sync for a single mailbox account.
collectorRouter.post(
  "/accounts/:id/sync",
  requireAuth,
  requireRole(...ROLE_GROUPS.TRIGGER_SYNC),
  async (req, res) => {
    const account = await prisma.mailboxAccount.findUnique({ where: { id: req.params.id } });
    if (!account) return res.status(404).json({ error: "Mailbox account not found" });
    const result = await runCollectorSyncForAccount(account.id);
    res.json(result);
  }
);

// Global "Sync Now" (surfaced on eSIM Inventory) - syncs every active mailbox account.
collectorRouter.post("/sync", requireAuth, requireRole(...ROLE_GROUPS.TRIGGER_SYNC), async (_req, res) => {
  const result = await runCollectorSyncAll();
  res.json(result);
});

collectorRouter.get("/oauth/gmail/config", requireAuth, requireRole(...ROLE_GROUPS.MANAGE_COLLECTOR_CONFIG), (_req, res) => {
  res.json({ configured: isGoogleOAuthConfigured() });
});

// Step 1: an authenticated API call (the frontend's axios client, with the usual Bearer header)
// mints a short-lived signed state token. Step 2: the browser is navigated (full page load, no
// custom headers possible) to /oauth/gmail/authorize with that token in the query string.
collectorRouter.post(
  "/oauth/gmail/state",
  requireAuth,
  requireRole(...ROLE_GROUPS.MANAGE_COLLECTOR_CONFIG),
  (req, res) => {
    if (!isGoogleOAuthConfigured()) {
      return res.status(400).json({
        error: "Gmail OAuth is not configured on the server yet (see the Gmail OAuth section of README.md)",
      });
    }
    const accountId = typeof req.query.accountId === "string" ? req.query.accountId : undefined;
    const state = signGmailOAuthState({ purpose: "gmail-oauth", userId: req.user!.sub, accountId });
    res.json({ state });
  }
);

collectorRouter.get("/oauth/gmail/authorize", (req, res) => {
  const state = typeof req.query.state === "string" ? req.query.state : "";
  try {
    verifyGmailOAuthState(state);
  } catch {
    return res.status(401).send("Invalid or expired Gmail connect request. Please try again from the Collector page.");
  }

  const oauth2Client = getGoogleOAuthClient();
  const url = oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent", // forces a refresh_token to come back even on a repeat connection
    scope: GMAIL_OAUTH_SCOPES,
    state,
  });
  res.redirect(url);
});

collectorRouter.get("/oauth/gmail/callback", async (req, res) => {
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const frontendUrl = process.env.CORS_ORIGIN || "http://localhost:5173";

  let statePayload;
  try {
    statePayload = verifyGmailOAuthState(state);
  } catch {
    return res.redirect(`${frontendUrl}/collector?gmailError=Invalid+or+expired+connect+request`);
  }

  try {
    const oauth2Client = getGoogleOAuthClient();
    const { tokens } = await oauth2Client.getToken(code);
    oauth2Client.setCredentials(tokens);

    const oauth2 = google.oauth2({ version: "v2", auth: oauth2Client });
    const { data: userInfo } = await oauth2.userinfo.get();
    const email = userInfo.email;
    if (!email) throw new Error("Google did not return an email address for this account");

    const data = {
      dedicatedEmail: email,
      providerType: "GMAIL_OAUTH",
      gmailRefreshToken: encryptSecret(tokens.refresh_token ?? undefined),
      gmailAccessToken: encryptSecret(tokens.access_token ?? undefined),
      gmailTokenExpiry: tokens.expiry_date ? new Date(tokens.expiry_date) : undefined,
      isActive: true,
    };

    let accountId: string;
    if (statePayload.accountId) {
      const updated = await prisma.mailboxAccount.update({ where: { id: statePayload.accountId }, data });
      accountId = updated.id;
    } else {
      const created = await prisma.mailboxAccount.create({
        data: { label: email, ...data },
      });
      accountId = created.id;
    }

    restartAccountSchedule(accountId);
    res.redirect(`${frontendUrl}/collector?gmailConnected=1`);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error connecting Gmail";
    res.redirect(`${frontendUrl}/collector?gmailError=${encodeURIComponent(message)}`);
  }
});
