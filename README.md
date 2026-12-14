<p align="center"><img src="docs/banner.svg" alt="eSIM Inbox Tracker banner" width="100%"></p>

# eSIM Inbox Tracker

**Turn the eSIM QR codes piling up in a shared inbox into a searchable, auditable inventory - automatically.**

<p align="center"><img src="docs/preview.svg" alt="eSIM inventory dashboard (illustration with demo data)" width="100%"></p>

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

Prefer Gmail over IMAP? Follow the step-by-step guide:
**[Connect a Gmail mailbox (Google Cloud Console + Gmail API)](docs/google-cloud-setup.md)**.
It covers creating the Cloud project, enabling the Gmail API, the consent screen and scopes, the
OAuth client, `.env` settings and troubleshooting.

## Why I built it

I had a growing collection of Indonesian eSIMs, each one arriving as its own email with a QR code.
Within weeks I couldn't tell which number was where: which QR was already installed, which phone
held which number, which one needed a new barcode. The answers were all sitting in my inbox, just
not in a form I could track.

So, here we go: a tool that reads the inbox for me and turns those emails into an inventory I can
search, assign and audit. It's built for eSIMs from Indonesian providers (MSISDN `+62`/`08`), and
the sender rules are configurable for other providers.

## License

[MIT](LICENSE) - Copyright (c) 2026 Naila Noelany Maharani
