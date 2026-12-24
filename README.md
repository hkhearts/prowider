# Prowider — Lead Generation & Automatic Distribution System

A full-stack transactional lead generation and distribution platform built with **Next.js (App Router)**, **MongoDB Atlas (Mongoose)**, and **PostgreSQL (`pg`)**. Designed for strict database integrity, fair round-robin lead routing, safe concurrency under simultaneous requests, HMAC-verified payment webhooks, and live auto-updating dashboards.

**Live Demo:** [https://prowider-hk.vercel.app](https://prowider-hk.vercel.app)

---

## Features

- **Public Customer Enquiry Form (`/request-service`)** — No login required. Validates customer name, mobile number, city, service type (`Service 1`, `Service 2`, `Service 3`), and requirement description. Blocks duplicate `(phone, serviceType)` submissions at the database level while allowing the same mobile number to enquire for different services.
- **Persistent Automatic Lead Distribution** — Stores all 3 services, allocation rules, and 8 providers (each with a monthly quota of 10) in the database. Every lead is routed atomically to **exactly 3 unique providers** (mandatory + persistent round-robin pool). If a mandatory provider is inactive or exhausted, the lead is **saved as `pending_allocation`** with the exact reason recorded rather than silently violating rules.
- **Real-Time Provider Dashboard (`/dashboard`)** — Displays all 8 providers with services offered, active/subscription status, monthly quota, total leads received, remaining quota, and full lead tables. Supports search, service filtering, and pagination, with instant same-browser updates (`BroadcastChannel`) plus 2.5s database polling across tabs/devices.
- **Subscription & Payment Webhook Security** — `POST /api/subscribe` creates a pending payment without activating subscriptions or resetting quotas. `POST /api/webhook/payment-success` verifies HMAC-SHA256 signatures using `crypto.timingSafeEqual`, rejects invalid signatures (`401`), blocks duplicate `eventId` and already-settled payment replays (`409`), handles `payment.failed` without resetting quota, and maintains full payment & webhook event history.
- **Error Handling & Recovery** — Email notifications run **after** the allocation transaction commits. Failures are recorded on each `LeadAssignment` without losing leads or creating duplicate assignments, and can be retried cleanly from `/test-tools`.
- **Protected Testing Console (`/test-tools`)** — Passcode-protected (`ADMIN_TEST_SECRET`) admin panel to run single, 10x concurrent, and 20x concurrent lead tests, simulate successful/failed/duplicate/invalid-signature webhooks (signed server-side so `WEBHOOK_SECRET` is never exposed to the browser), toggle providers active/inactive, view quotas, inspect event history, and retry failed allocations or notifications.
- **Dual-Database Architecture (MongoDB Atlas + PostgreSQL)** — Both Mongoose/MongoDB Atlas and PostgreSQL transactional repositories are implemented behind a unified interface (`lib/db/repository.js`). Switch seamlessly via `DB_PROVIDER=mongodb` or `DB_PROVIDER=postgres`.

---

## Allocation Rules

| Service | Mandatory Providers | Fair Rotation Pool | Total Assigned |
|---------|--------------------|--------------------|----------------|
| Service 1 | Provider 1 | Providers 2, 3, 4 (pick 2) | 3 |
| Service 2 | Provider 5 | Providers 6, 7, 8 (pick 2) | 3 |
| Service 3 | Providers 1 & 4 | Providers 2, 3, 5, 6, 7, 8 (pick 1) | 3 |

Each provider offers:
- **Providers 1–4:** `Service 1`, `Service 3` (monthly quota: 10)
- **Providers 5–8:** `Service 2`, `Service 3` (monthly quota: 10)

---

## Database Design

Both databases implement the exact same normalized relational/document model:

1. **`services`** — Stores `name`, `mandatoryProviderIds`, `poolProviderIds`, `slotsRequired` (`3`). Allocation rules persist across restarts.
2. **`providers`** — Stores `providerId` (1–8, unique), `name`, `services`, `monthlyQuotaLimit` (10), `monthlyQuota` (`>= 0` CHECK / schema min), `leadsReceived`, `isActive`, `subscriptionStatus`, `lastAssignedAt`, `lastAssignedSeq`.
3. **`leads`** — Stores enquiry details, `assignedProviders`, `status` (`assigned` | `pending_allocation`), `pendingReason`, `allocationAttempts`. **Unique compound constraint on `(phone, serviceType)`**.
4. **`lead_assignments`** — Normalized per-provider delivery table linking `leadId` and `providerId`. **Unique compound constraint on `(leadId, providerId)`** guarantees a provider can never receive the same lead twice. Tracks `isMandatory`, `notificationStatus` (`pending` | `sent` | `failed`), `notificationError`, `notificationAttempts`.
5. **`payments`** — Tracks pending, succeeded, and failed subscription payments (`paymentId`, `providerId`, `amount`, `status`, `webhookEventId`, `failureReason`, `paidAt`).
6. **`webhook_events`** — Maintains webhook audit history with **unique `eventId`** constraint for idempotent duplicate rejection.

PostgreSQL schema SQL is included in [`db/postgres/schema.sql`](db/postgres/schema.sql) and is also bootstrapped idempotently at runtime when `POSTGRES_URL` / `DATABASE_URL` is configured.

---

## Concurrency & Fair Distribution

- **MongoDB Atlas:** Every lead allocation executes inside a multi-document ACID transaction (`session.startTransaction()`). Transient write conflicts (`WriteConflict`, `TransientTransactionError`, code `112`/`251`) automatically retry with exponential backoff + jitter. A persistent `Counter` (`allocation_seq`) assigns a strictly monotonic sequence number so round-robin rotation remains deterministic even when multiple requests commit in the same millisecond.
- **PostgreSQL:** Every lead allocation runs inside `BEGIN ... COMMIT` and acquires row-level locks via `SELECT ... FROM providers WHERE provider_id = ANY($1) ORDER BY provider_id ASC FOR UPDATE`. Locking in ascending `provider_id` order eliminates deadlocks under heavy concurrent load, while `nextval('allocation_seq')` drives persistent round-robin fairness.
- **Database-level invariants:** Unique `(phone, serviceType)` prevents duplicate enquiries, unique `(leadId, providerId)` prevents duplicate assignments, and `monthly_quota >= 0` prevents quota overruns regardless of application concurrency.

---

## Webhook Security & Idempotency

1. **Raw-body HMAC-SHA256 verification:** `POST /api/webhook/payment-success` reads the raw request text and computes `HMAC-SHA256(WEBHOOK_SECRET, rawBody)`. Comparison uses `crypto.timingSafeEqual` to prevent timing attacks. Missing or invalid signatures return `401 Unauthorized` and log a `rejected_signature` audit record without touching quotas.
2. **Duplicate event prevention:** Inside a DB transaction, the handler inserts `eventId` into `webhook_events` (unique index/PK). Replaying an existing `eventId` fails with unique violation and returns `409 Conflict` (`DUPLICATE_EVENT`) without resetting quota.
3. **Payment-level double-guard:** Even if a second distinct `eventId` references an already `succeeded` payment, the handler rejects it (`409 Conflict`, `PAYMENT_ALREADY_PROCESSED`) without resetting quota twice.
4. **Protected test console:** `/test-tools` never exposes `WEBHOOK_SECRET` to the client. Admins authenticate with `ADMIN_TEST_SECRET` (HttpOnly HMAC-signed session cookie) and trigger server-signed simulations via `POST /api/test/simulate-webhook`.

---

## API Documentation

| Method | Endpoint | Auth | Purpose |
|--------|----------|------|---------|
| `GET` | `/api/health` | Public | Checks MongoDB Atlas & PostgreSQL connectivity and active DB provider |
| `POST` | `/api/leads/create` | Public | Validates, persists, distributes lead to 3 providers (or marks `pending_allocation`), dispatches notifications |
| `GET` | `/api/leads/list` | Public | Paginated/filterable list of enquiries (`page`, `limit`, `status`, `serviceType`, `search`) |
| `GET` | `/api/dashboard` | Public | All 8 providers, quotas, stats, pending leads, failed notifications (`search`, `service`, `page`, `limit`) |
| `POST` | `/api/subscribe` | Public | Creates a `pending` payment record (does **not** activate subscription or reset quota) |
| `POST` | `/api/webhook/payment-success` | HMAC Header | Verifies `x-webhook-signature`, processes `payment.success` / `payment.failed` idempotently |
| `POST` | `/api/admin/auth` | Passcode | Unlocks protected `/test-tools` console (`HttpOnly` signed cookie) |
| `POST` | `/api/test/generate-leads` | Admin | Runs 1, 10, or 20 concurrent enquiries (optional `simulateNotificationFailure`) |
| `POST` | `/api/test/simulate-webhook` | Admin | Server-signs and replays `success`, `failed`, `duplicate`, or `invalid_signature` webhook scenarios |
| `POST` | `/api/providers/toggle` | Admin | Activates/deactivates a provider to verify inactive mandatory-provider behavior |
| `POST` | `/api/leads/retry-allocation` | Admin | Retries one or all `pending_allocation` enquiries |
| `POST` | `/api/notifications/retry` | Admin | Retries failed/pending provider notifications without duplicating assignments |
| `GET` | `/api/payments/history` | Admin | Lists payment records and webhook event audit history |
| `POST` | `/api/test/reset-quotas` | Admin | Resets all 8 providers to quota 10 and reactivates them |

---

## Local Setup

```bash
npm install
cp .env.example .env.local
```

Configure `.env.local`:

```env
DB_PROVIDER=mongodb
MONGODB_URI=your_mongodb_atlas_connection_string
POSTGRES_URL=your_postgresql_connection_string
WEBHOOK_SECRET=your_random_webhook_secret
ADMIN_TEST_SECRET=your_admin_passcode
```

Run the development server:

```bash
npm run dev
```

Visit `http://localhost:3000`.

### Deployment (Vercel)

Set the same environment variables (`DB_PROVIDER`, `MONGODB_URI`, `POSTGRES_URL`, `WEBHOOK_SECRET`, `ADMIN_TEST_SECRET`) in Vercel Project Settings (or via `vercel env add`), then deploy with:

```bash
npx vercel --prod
```
