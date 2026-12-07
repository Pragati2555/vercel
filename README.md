# eVijay Ads backend

Express/Mongoose API for the administrator, client and partner web portals.

## Setup

1. Install Node.js LTS and MongoDB. MongoDB Atlas or a replica set is required for atomic multi-vehicle assignments; a standalone local server supports single-vehicle assignments only.
2. Copy `.env.example` to `.env`; configure `MONGO_URI` and a long, unique `JWT_SECRET`.
3. Run `npm install`, then `npm run dev`.
4. Check `http://localhost:4000/api/health`.

## First admin

POST `/api/auth/register-first-admin`:

```json
{"name":"System Admin","email":"admin@example.com","password":"ChangeMe123"}
```

Then log in with POST `/api/auth/login`. Do not reuse the example password.

## API areas

- `/api/auth`, `/api/clients`, `/api/clientUsers`
- `/api/partners`, `/api/vehicles`, `/api/campaigns`, `/api/creatives`, `/api/assignments`
- `/api/gps`, `/api/installation`, `/api/adStatusHistory`
- `/api/earnings`, `/api/payouts`, `/api/invoices`, `/api/payments`
- `/api/support`, `/api/notifications`, `/api/reports`, `/api/auditLogs`

Protected routes require `Authorization: Bearer <token>`. Access is role-scoped; client and partner records are filtered to the authenticated tenant/profile.

## Assigning multiple vehicles

`POST /api/assignments` accepts a `vehicles` array along with one client, campaign, creative, start/end window and partner daily rate. The API derives each partner from the selected vehicle owner, then creates all assignments, reserves the vehicles and writes history/audit records atomically. Existing single-vehicle requests using `vehicle` and `partner` remain supported. Bulk assignment requires MongoDB Atlas or a replica set.

## Finalizing partner earnings

Finance can create one earning ledger entry for an ended assignment through `POST /api/earnings` with `{"assignment":"<assignment id>","adjustments":0}`. Eligible days are calculated from the assignment's running/paused/stopped history and its saved daily rate; clients cannot supply the day count or rate. An approved installation verification is required, and the assignment lock, earning entry and audit record are written in one MongoDB transaction. This requires Atlas or a replica set. `calendar_day` counts UTC calendar dates touched by running intervals; `partial_day` sums running time in 24-hour days. Payouts remain a separate finance workflow.

## Invoices and partner cost

Partner cost is now counted everywhere money moves:

- `POST /api/invoices/generate` builds an invoice from a campaign's running days in a billing period (`campaign`, `periodFrom`, `periodTo`, `taxPercent`, `discount`, `dueDate`, `status`). Send `"preview": true` to see the numbers without saving. Each line stores the client charge **and** the partner cost for the same days; the invoice stores `partnerCost` and `platformMargin` (net of discount, before tax). The same assignment days cannot be invoiced twice for an overlapping period; cancel the invoice to free them.
- `POST /api/invoices` (manual) derives `total = subtotal - discount + tax` on the server and accepts `partnerCost`. Invoice numbers are generated (`INV-YYYYMM-0001`) when blank.
- `PATCH /api/invoices/:id/issue` moves a draft to issued (payments are only accepted on issued/part-paid/overdue invoices); `PATCH /api/invoices/:id/cancel` cancels an unpaid invoice with a reason. Unpaid invoices past their due date become `overdue` automatically, and overdue invoices can still be paid.
- `GET /api/invoices/:id/print` returns a printable invoice. Client users never receive `partnerCost`, `platformMargin` or partner identity, and cannot see drafts.
- Payouts: a payout cannot exceed the partner's available balance (earned - paid - pending payouts). Marking a payout paid settles the oldest earnings (`pending` -> `paid`). `GET /api/payouts/balance` and `GET /api/earnings/summary` return earned / paid / reserved / payable (partners see only their own; summary also gives this month and a monthly breakdown).
- Dashboard: `partnerPayable` is now `earned - paid payouts` (it previously stayed stuck on every pending earning and ignored payouts). New: `partnerEarned`, `partnerAccrued` (running days not yet finalized), `partnerCostInvoiced`, `invoiceNetRevenue`, `grossMargin`, plus `alerts` and `pendingAdRequests`. Draft and cancelled invoices are excluded from revenue and outstanding.
- `GET /api/reports/campaign/:id[?format=csv]` gives the campaign report (clients: own campaigns only, no partner data).

## Data integrity and dashboards (second pass)

- `GET /api/earnings/summary` (partner: own) now also returns `live` (running days not yet finalized, partner share only), `accruedNotFinalized` and recent `payouts`, so the partner dashboard shows money as it builds up. `GET /api/invoices/summary` gives a client its invoiced / paid / outstanding / running-not-invoiced totals per campaign (never partner cost).
- `GET /api/adStatusHistory` was readable by every logged-in user; it is now role-scoped (clients and partners only see their own assignments).
- Campaigns, vehicles and creatives only accept whitelisted fields; a campaign cannot move to another client once it has assignments or invoices; creatives require a real campaign and are visible to the owning client; vehicles cannot be set to `assigned` by hand. GPS logs, payments and earnings are immutable (edits return 405). Partner `partnerDailyRate` is hidden from client users.
- The static Settings page was removed from the admin panel.

## Acceptance tests

Run `npm test` for unit and integration tests, or `npm run test:acceptance` for the replica-set suite. Acceptance tests run only when `MONGO_TEST_URI` points to a dedicated database whose name ends with `_test`; they verify tenant and partner isolation, transactional bulk/overlapping assignments, GPS ownership and stale-state changes, installation ownership/review, and earnings calculation/idempotency. The test suite creates uniquely tagged records and cleans up only those records. Do not point `MONGO_TEST_URI` at a development or production database. Without this variable, the integration suite is reported as skipped.

Run `npm run preflight:production` from `backend/` before deployment. It checks production URLs, secret strength without printing values, Firebase server/mobile configuration, and the Android Maps key. It reports the current local evidence-upload storage as a production warning; this preflight does not deploy the application.

## Send a GPS point with Postman

Import `postman/eVijay-Ads-GPS.postman_collection.json` into Postman. Set the collection variables `email` and `password`, run **1. Login**, copy a real `vehicleId` from **2. List vehicles** into the collection variable, then run **3. Send GPS point**. The sample coordinates in the collection are examples; replace them with actual coordinates.

1. Sign in with `POST http://localhost:4000/api/auth/login` and JSON body `{"email":"...","password":"..."}`. Copy the returned `token`.
2. With an admin token, get a real vehicle ID from `GET http://localhost:4000/api/vehicles`. A partner token can only use that partner's own vehicle and must have a running assignment.
3. Send `POST http://localhost:4000/api/gps` with **Authorization: Bearer `<token>`**, `Content-Type: application/json`, and this body:

```json
{
  "vehicleId": "VH123456",
  "latitude": 28.6139,
  "longitude": 77.2090,
  "accuracy": 10,
  "speed": 0
}
```

`vehicleId` accepts either the public vehicle code shown in the Vehicles page or its 24-character MongoDB `_id`; alternatively, send `"vehicle": "<MongoDB vehicle _id>"`. The API saves the server receipt time and marks the vehicle GPS status online. Read recent points with `GET http://localhost:4000/api/gps?limit=20`; the admin GPS page refreshes automatically. Use actual coordinates from the GPS device for real tracking—values entered manually in Postman are test points only.

Postman is a way to test/send an HTTP request, not a GPS receiver. For ongoing live tracking, a vehicle tracker or phone app must obtain its current GPS fix and POST it to this same endpoint at the required interval.

## Installation evidence

Approved partners can submit `POST /api/installation` as multipart form data with `assignment`, `workType` (`installation` or `replacement`), `latitude`, `longitude`, optional `notes`, and a JPEG/PNG/WebP `photo` (up to 5 MB). The assignment owner is verified server-side; replacement evidence must reference a prior approved installation for that vehicle. Operations admins can review pending evidence as approved or rejected. Uploaded images currently use the local `/uploads` directory; production deployments still need private/cloud media storage and retention rules.

## Push notifications

Set `FIREBASE_SERVICE_ACCOUNT_PATH` to a protected Firebase service-account JSON file to enable backend push delivery. Authenticated clients register a device token with `PUT /api/auth/push-token` (`{"token":"..."}`) and remove it with `DELETE /api/auth/push-token`. Creating an in-app notification reports `delivery.status` (`sent`, `partial`, `failed`, `no_tokens`, or `not_configured`). A mobile/web client still needs Firebase Messaging setup to obtain and register its token.

Firebase Phone Authentication can exchange a verified ID token for an eVijay Ads session using `POST /api/auth/login/otp` with `{"idToken":"..."}`. Enable Phone sign-in in Firebase Authentication and keep user mobile numbers consistent with `PHONE_DEFAULT_COUNTRY_CODE` (defaults to `+91`). A client-side OTP send/verify screen still requires Firebase client configuration.

## Operational notes

- Assignment creation checks related records, status, date overlap and vehicle availability. A scheduled assignment can only be started or resumed inside its scheduled date window. Multi-vehicle assignments reserve all selected vehicles, create their assignments and write audit/history records in one MongoDB transaction.
- Invoice payments update the outstanding balance and reject amounts exceeding the invoice total. Payout records can only be marked paid with a payment method and transaction reference. These ledgers are not editable through the exposed API routes.
- Earnings can be finalized only once per assignment after it ends and an installation is approved. Running intervals exclude paused time; finance-entered adjustments cannot make the final amount negative.
- Client GPS history is limited to the client's assignment periods. GPS pages refresh recent records periodically; they show received GPS points and cannot locate a vehicle unless a device/app sends updates.
- Partner GPS uploads require an approved partner, an owned vehicle and a running assignment. A background task refreshes GPS freshness every minute; GPS status becomes stale after 30 minutes by default. Configure `GPS_STALE_AFTER_MINUTES` to change the threshold.
- Partner login is available only after profile approval. Partner self-registration creates a pending profile.
- Production launch still requires provider/setup work for SMS/OTP, Firebase push, secure media uploads, map tiles/live tracking, background location consent, deployment secrets and monitoring. A native Partner Android source scaffold is in `../PartnerAndroid/`, but it has not been built or device-tested.
- Run backend JavaScript syntax checks with `node --check` per file. A live MongoDB integration test environment is not included in this repository.
"# vercal-Backend" 
"# Vercel-backend" 
"# Vercel-backend" 
"# Vercel-backend" 
