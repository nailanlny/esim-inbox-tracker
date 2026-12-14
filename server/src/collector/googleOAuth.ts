import { google } from "googleapis";

// Scopes requested when connecting a Gmail mailbox: read-only access to the inbox (to poll for
// eSIM emails) plus the account's email address (to label the mailbox in the UI).
export const GMAIL_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.modify", // needed to mark processed emails as read
  "https://www.googleapis.com/auth/userinfo.email",
];

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_REDIRECT_URI);
}

// See the Gmail OAuth section of README.md for how to create these credentials in Google Cloud Console.
export function getGoogleOAuthClient() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error(
      "Gmail OAuth is not configured - set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI (see the Gmail OAuth section of README.md)"
    );
  }
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}
