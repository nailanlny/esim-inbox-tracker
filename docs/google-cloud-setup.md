# Connect a Gmail mailbox (Google Cloud Console + Gmail API)

This guide takes you from zero to a Gmail inbox that eSIM Inbox Tracker reads automatically.
It takes about 10 minutes. You need a Google account that owns (or can sign in to) the mailbox
your provider sends eSIM emails to.

> Tip: use a dedicated mailbox for eSIM emails only. The collector reads that inbox and nothing else.

## 1. Create a Google Cloud project

1. Open <https://console.cloud.google.com/> and sign in.
2. Click the project picker at the top → **New project**.
3. Name it, for example `esim-inbox-tracker`, and click **Create**.
4. Make sure the new project is selected in the project picker.

## 2. Enable the Gmail API

1. Go to **APIs & Services → Library**.
2. Search for **Gmail API**, open it and click **Enable**.

## 3. Configure the OAuth consent screen

1. Go to **APIs & Services → OAuth consent screen** (in newer consoles: **Google Auth Platform → Branding**).
2. Choose **External** (or **Internal** if you use Google Workspace and only your organization signs in).
3. Fill in the app name (`eSIM Inbox Tracker`), a support email and a developer contact email. Save.
4. Under **Scopes** (or **Data Access**), add these three scopes:

   | Scope | Why |
   |---|---|
   | `https://www.googleapis.com/auth/gmail.readonly` | read the eSIM emails and their QR attachments |
   | `https://www.googleapis.com/auth/gmail.modify` | mark processed emails as read so they are not handled twice |
   | `https://www.googleapis.com/auth/userinfo.email` | show which mailbox is connected |

5. Under **Test users** (or **Audience**), add the Gmail address of the eSIM mailbox.

While the app stays in **Testing** mode, only the test users can connect, and Google expires the
connection after 7 days, so you reconnect weekly. For long-term use, publish the app. Because Gmail
scopes are *restricted*, publishing to the public requires Google's verification. For a personal or
internal tool, Testing mode (or an **Internal** app on Google Workspace) is usually enough.

## 4. Create the OAuth client

1. Go to **APIs & Services → Credentials → Create credentials → OAuth client ID**.
2. Application type: **Web application**.
3. Under **Authorized redirect URIs**, add:

   ```
   http://localhost:4000/api/collector/oauth/gmail/callback
   ```

   When you deploy, add your server's URL too, for example
   `https://tracker.example.com/api/collector/oauth/gmail/callback`.
4. Click **Create** and copy the **Client ID** and **Client secret**.

## 5. Add the credentials to the server

In `server/.env` (never commit this file):

```dotenv
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
GOOGLE_REDIRECT_URI="http://localhost:4000/api/collector/oauth/gmail/callback"

# Only emails from these senders may create eSIMs (comma-separated; empty = accept all)
COLLECTOR_ALLOWED_SENDERS="esim@your-provider.example"
```

The redirect URI must match the one in step 4 exactly, including `http`/`https` and the port.
Restart the API after editing `.env`.

## 6. Connect the mailbox in the dashboard

1. Sign in as an admin and open **Collector**.
2. Click **Connect Gmail** and sign in with the eSIM mailbox account.
3. Approve the requested access. You are sent back to the dashboard with the mailbox listed.
4. Click **Sync Now** (or wait for the next poll). New eSIM emails appear in **eSIM Inventory**, and
   every processed email is listed in **Logs → Email**.

The refresh token is stored encrypted (AES-256-GCM), so the collector keeps polling without you
signing in again.

## Troubleshooting

| Problem | Fix |
|---|---|
| `redirect_uri_mismatch` | The URI in `.env` and in the OAuth client differ. Copy it again, character by character. |
| `access_denied` / "app not verified" | Add the mailbox as a **test user** (step 3.5), or click *Advanced → continue* for your own app. |
| Connected, but it stops after a week | The app is still in Testing mode. Reconnect, or publish the app / use an Internal app. |
| Emails are skipped as "ignored" | The sender is not in `COLLECTOR_ALLOWED_SENDERS`. Add the provider's address. |
| No Gmail at all? | Use IMAP instead: add the mailbox with host, port, user and an app password in **Collector**. |
