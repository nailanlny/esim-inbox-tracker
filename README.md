# eSIM Inbox Tracker

**Turn the eSIM QR codes piling up in a shared inbox into a searchable, auditable inventory - automatically.**

<!-- Screenshot placeholder: add a screenshot of the eSIM Inventory page here, e.g. docs/screenshot-inventory.png -->

## The problem

Mobile providers deliver eSIMs by email: one message per number, with a QR code (or an activation
code and SM-DP+ address) inside. When a team buys eSIMs in bulk, those emails pile up in a shared
mailbox and someone copies MSISDN, ICCID and activation code into a spreadsheet by hand.

That spreadsheet drifts fast:

- QR codes get lost in the inbox, or installed twice.
- Nobody knows which number sits in which phone, or which ones are broken.
- A profile removed from a phone can't be re-installed from the same QR - and the request for a new
  one lives in someone's chat history.
- When something goes wrong, there's no history of who changed what.

## Who it's for

Operations teams that manage tens to thousands of eSIMs and physical SIMs for their own devices -
device fleets, QA labs, field teams, IoT pilots - and want the provider's emails to be the single
source of truth instead of a hand-kept spreadsheet.

## Features

- **Email collector** - polls one or more dedicated mailboxes (IMAP or Gmail OAuth), extracts MSISDN,
  ICCID, activation code, SM-DP+ address, PUK and the QR image, and creates the eSIM record. Every
  email is processed exactly once and logged (success, duplicate, failed, ignored).
- **Sender allow-list** - only configured provider addresses may create eSIMs or add barcodes
  (`COLLECTOR_ALLOWED_SENDERS`); replies and newsletters in the same mailbox are ignored.
- **eSIM inventory** - status lifecycle (Received -> Available -> Assigned -> Deactivated, plus
  Invalid/Failed/Duplicate), filters, search, bulk actions and Excel export.
- **Barcode history** - a re-issued QR for a number joins the same record as "Barcode 2, 3, ...";
  numbers taken out of a device are flagged as needing a new barcode, and requests to the provider
  are tracked until the new barcode arrives.
- **Provider report** - one-click Excel report of every Invalid and Failed eSIM to send back to the
  provider.
- **Physical SIM inventory** - the same lifecycle for plastic SIM cards, with Excel bulk import.
- **Devices** - which eSIM / SIM sits in which phone, with slot capacity per device.
- **Overview** - counts by status, received in a period, barcode follow-ups and mailbox health.
- **Audit logs** - email processing log plus full status history per eSIM and SIM, filterable by user.
- **Users & roles** - Super Admin, Admin, Operations Admin and read-only User; mailbox credentials
  are encrypted at rest (AES-256-GCM).

## How it works

```mermaid
flowchart LR
    P[Provider] -- "email with QR code" --> M[(Dedicated mailbox)]
    M -- "IMAP / Gmail API polling" --> C[Collector]
    C -- "extract + validate + dedup" --> DB[(PostgreSQL)]
    C -- "every email" --> L[Email log]
    DB --> UI[Web dashboard]
    UI -- "assign to device, update status,<br/>request new barcode" --> DB
    UI -- "Invalid & Failed report" --> P
```

1. The provider sends eSIM emails to a mailbox used only for this purpose.
2. The collector polls each mailbox on its own interval, skips senders that aren't allowed, and turns
   every new email into an eSIM record (or a new barcode on an existing number).
3. Ops work the inventory in the dashboard: check, assign to a device, mark problems, request new
   barcodes - every change is written to the status history.

Stack: Express + Prisma (PostgreSQL) API in `server/`, React + Vite + Tailwind/DaisyUI client in
`client/`, npm workspaces at the root.

## Setup

Requirements: Node.js 20+ and npm. PostgreSQL is optional for local use - an embedded one is included.

```bash
npm install
cp server/.env.example server/.env     # then set JWT_SECRET (openssl rand -base64 48)
cp client/.env.example client/.env

# Terminal 1: local PostgreSQL on 127.0.0.1:5433 (matches the default DATABASE_URL)
npm run db:local --workspace server

# Terminal 2: create the schema, then an admin user plus a few fake demo records
cd server
npx prisma migrate deploy
npm run seed
cd ..
```

## Run

```bash
npm run dev          # starts the local database (if used), the API on :4000 and the UI on :5173
```

Open http://localhost:5173 and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`, or locally with the
demo login the seed prints (`admin@example.com` / `ChangeMe123!` when none is set - change it).

A mailbox without IMAP credentials runs in **mock mode** and generates fake provider emails, so the
whole flow can be tried without a real inbox.

Tests and builds:

```bash
npm test --workspace server      # API tests against a throwaway embedded PostgreSQL
npm test --workspace client      # UI unit tests (vitest)
npm run build:server
npm run build:client
```

### Gmail OAuth

To connect a Gmail mailbox instead of using IMAP credentials:

1. In Google Cloud Console, create a project, enable the **Gmail API**, and configure the OAuth
   consent screen.
2. Create an OAuth client ID of type **Web application** with the redirect URI
   `http://localhost:4000/api/collector/oauth/gmail/callback` (or your server's URL).
3. Put the client ID, secret and redirect URI in `server/.env` (`GOOGLE_CLIENT_ID`,
   `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`) and restart the API.
4. In the dashboard, open **Collector** and choose **Connect Gmail**.

The app asks for read and modify access (to mark processed emails as read) on that mailbox only.

## Why I built it

I'm a Product Owner. On a project that ran on hundreds of eSIMs, I watched the team spend hours a week
copying QR codes from emails into a spreadsheet - and still lose track of which number was where.
The emails already contained everything we needed; they just weren't structured. This tool started as
a way to make the provider's inbox the source of truth, and grew into the inventory, barcode follow-up
and audit trail the team actually needed. This repository is a cleaned-up, standalone version of it.

## License

[MIT](LICENSE) - Copyright (c) 2026 Naila Noelany Maharani
