# Movie Seat Booking System (MERN)

> **Flow:** Login / Register → Dashboard (4 movies) → pick a movie → seat map → hold → checkout (countdown, simulated pay) → confirmation.
> The original assessment was "Concert Seat Booking"; the same engine now books seats per **movie show**, and bookings belong to **logged-in customers**.

A booking service for a high-demand concert. Users see live seat availability, hold one or more seats for a few minutes, and pay (simulated). A seat can never be sold twice, and nobody is charged for a seat they don't get. Correctness comes from **MongoDB atomic conditional writes + multi-document transactions**, not from the frontend or in-memory locks.

---

## 1. Problem summary

Hundreds of thousands of people arrive in the same minute. A chosen seat is **held** for a few minutes while the user pays; unpaid holds go back on sale. Invariants:

1. A seat is sold to **at most one** person.
2. **No successful charge** without the seats being delivered.

## 2. Features

- Seat map with live availability (5 s polling), sections, prices, legend, accessible labels
- Hold 1–6 seats, **all-or-nothing**
- Checkout with server-synchronised countdown, simulated **pay** / **simulated decline** / **release**
- Automatic hold expiry (lazy reclaim + periodic sweep), survives restarts
- Idempotent payments (`Idempotency-Key` header, unique index in MongoDB)
- Customer **register / login** (scrypt password hashing, signed expiring bearer token); every booking belongs to one user
- **Dashboard** of 4 seeded movies; each movie has its own 96-seat map
- Helmet, restricted CORS, rate limiting, 10 kb body limit, strict input allowlisting
- 27 integration tests + standalone 100/500-user concurrency script

## 3. Tech stack

| Layer | Tech |
|---|---|
| Frontend | React 19 + Vite, React Router, Fetch API, plain CSS, React hooks |
| Backend | Node.js, Express 5, Mongoose 9, dotenv, helmet, cors, express-rate-limit |
| Database | MongoDB 8 **replica set** (single node is fine locally) |
| Tests | `node:test` + Supertest, `fetch` + `Promise.allSettled` concurrency script |

## 4. Assumptions & business rules

**Assumptions**
- Four seeded movie shows, 96 seats each (Recliner rows A–B ₹500 · Premium C–E ₹300 · Standard F–H ₹180), plus a demo customer.
- **Demo login (local test data, created by `npm run seed`):** `demo@example.com` / `Demo@1234`. Anyone can also register.
- Hold duration **5 minutes** (`HOLD_DURATION_SECONDS`). Max **6 seats** per booking (`MAX_SEATS_PER_BOOKING`).
- **One active hold per customer** (across all movies, anti-hoarding). Release or pay before holding again.
- Payment is **simulated**. A **failed payment keeps the hold** until it expires so the user can retry; it never marks seats SOLD.
- Customer accounts (name, email, password); no admin role. Money is stored as **integer minor units** (paise).
- Prices and totals are calculated **only on the server**. Clients cannot send prices, amounts or statuses (unknown fields → 400).

**Rules enforced in the database layer**
1. Only `AVAILABLE` seats, or `HELD` seats whose `holdExpiresAt <= now`, can be held.
2. An active hold belongs to exactly one booking (`seat.bookingId`), and that booking to one session.
3. `SOLD` seats are never matched by a hold filter.
4. Payment requires the booking to be `HELD`, unexpired, owned by the caller, **and** every seat still `HELD` by that booking.
5. Multi-seat holds are atomic. If one seat fails, nothing is held.
6. At most one `SUCCEEDED` payment per booking (partial unique index). Same idempotency key → same stored result.
7. Server time decides expiry; the frontend countdown is cosmetic.

**Roles**

| Action | Logged-in customer (own bookings) | Other customer |
|---|---|---|
| View concert & seat statuses | ✅ | ✅ |
| Hold available seats | ✅ | ✅ |
| View booking / expiry | ✅ | ❌ 403 |
| Pay / release hold | ✅ | ❌ 403 |
| Set price, amount, status, extend hold | ❌ | ❌ |

## 5. Architecture

```
 Browser (React SPA)
   │  fetch /api/*  (X-Session-Token, Idempotency-Key)
   ▼
 Vite dev proxy ──► Express app (stateless; N instances possible)
                     ├─ helmet / cors / rate-limit / json(10kb)
                     ├─ routes → validate → requireSession → controllers
                     ├─ services/bookingService.js   (hold, release, expiry)
                     ├─ services/paymentService.js   (pay + idempotency)
                     └─ workers/expirationWorker.js  (setInterval sweep)
                              │ Mongoose (pool 50)
                              ▼
                MongoDB replica set: concerts · seats · bookings · payments
```

### Folder structure

```
backend/
  src/config/env.js            typed env config + validation
  src/config/db.js             connect, bufferCommands off, syncIndexes
  src/models/*.js              Concert, Seat, Booking, Payment schemas + indexes
  src/utils/transaction.js     runInTransaction(): bounded retry of transient errors
  src/utils/AppError.js        error with HTTP status + code
  src/services/bookingService.js  ★ hold (transaction), release, expiry sweep, DTOs
  src/services/paymentService.js  ★ simulated payment transaction + idempotency
  src/middleware/sessionMiddleware.js  sign/verify anonymous session tokens
  src/middleware/validate.js   ObjectId / body allowlist / idempotency-key checks
  src/middleware/errorHandler.js  one JSON error format, no stack traces
  src/controllers/*.js         HTTP ↔ service glue only
  src/routes/*.js              URL → middleware chain → controller
  src/workers/expirationWorker.js periodic cleanup
  src/app.js / src/server.js   express setup / startup + graceful shutdown
  scripts/seed.js              seed concert + 96 seats (refuses in production)
  scripts/concurrencyTest.js   N-user race over real HTTP
  tests/booking.test.js        27 integration tests
frontend/
  src/api/api.js               fetch wrapper, session token, ApiError, money format
  src/pages/BookingPage.jsx    seat map, selection, hold, polling
  src/pages/CheckoutPage.jsx   countdown, pay / fail / release, idempotency key
  src/pages/ConfirmationPage.jsx  booking + payment reference
  src/components/SeatMap.jsx, CountdownTimer.jsx
```

## 6. Database design

```
Concert 1 ──── * Seat  (seat.concertId)
Concert 1 ──── * Booking (booking.concertId)
Booking 1 ──── * Seat  (booking.seatIds[]  ⇄  seat.bookingId while HELD/SOLD)
Booking 1 ──── * Payment (payment.bookingId; ≤ 1 SUCCEEDED)
```

**concerts**: `name` (String, req), `description` (String, ""), `venue` (String, req), `eventDate` (Date, req), `currency` (String, "INR"), timestamps.

**seats**: permanent documents, never deleted.

| Field | Type | Notes |
|---|---|---|
| concertId | ObjectId → Concert | required |
| seatNumber | String | required, e.g. `A7` |
| section / row / number | String / String / Number | required |
| priceInMinorUnits | Integer ≥ 0 | required |
| status | `AVAILABLE`\|`HELD`\|`SOLD` | default AVAILABLE |
| bookingId | ObjectId → Booking | holder/owner, default null |
| holdExpiresAt | Date | only while HELD |

Indexes: **unique `{concertId, seatNumber}`**, `{concertId, status}`, `{status, holdExpiresAt}` (sweep), `{bookingId}`.

**bookings**: `concertId`, `sessionId` (64-hex, private), `seatIds[]` (non-empty), `seatNumbers[]`, `totalAmountInMinorUnits` (int), `currency`, `status` (`HELD`|`CONFIRMED`|`RELEASED`|`EXPIRED`), `expiresAt`, `confirmedAt`. Indexes `{sessionId, status}`, `{status, expiresAt}`.

**payments**: `bookingId`, `sessionId`, `idempotencyKey`, `amountInMinorUnits`, `currency`, `status` (`SUCCEEDED`|`FAILED`), `transactionReference`, `failureReason`. Indexes: **unique `{idempotencyKey}`**, **partial unique `{bookingId}` where status = SUCCEEDED**. This collection exists because it gives a DB-enforced idempotency and an audit trail of attempts.

Sample seat while held:
```json
{ "_id": "6b19…d99", "concertId": "6b19…d98", "seatNumber": "A1", "section": "VIP", "row": "A", "number": 1,
  "priceInMinorUnits": 750000, "status": "HELD", "bookingId": "6b19…504", "holdExpiresAt": "2026-12-09T07:28:18.280Z" }
```

**No TTL index** is used. A TTL index would *delete* documents, and seats must not be deleted. TTL also runs only about once a minute, so it is too imprecise to enforce a hold deadline.

## 7. Seat lifecycle

```
AVAILABLE ──hold──► HELD ──pay (in time)──► SOLD
    ▲                 │
    └──expire/release─┘
```

## 8. Concurrency control: how double-booking is prevented

**The race:** "read seat → it's AVAILABLE → update it" is unsafe. Two requests can both read AVAILABLE before either writes, and both "win".

**The fix:** the availability check *is* the write filter:

```js
Seat.updateMany(
  { _id: { $in: ids }, concertId,
    $or: [{ status: 'AVAILABLE' }, { status: 'HELD', holdExpiresAt: { $lte: now } }] },
  { $set: { status: 'HELD', bookingId, holdExpiresAt: expiresAt } },
  { session })
```

MongoDB applies each document update atomically. Once one request sets a seat to HELD, any other request's filter no longer matches it.

**Multi-seat atomicity** (`bookingService.holdSeats`): inside `runInTransaction`:
1. Start a session and a transaction (snapshot read concern, majority write concern).
2. Run the conditional `updateMany`.
3. If `modifiedCount !== requested`, throw → the transaction **aborts** and the seats that were grabbed roll back → 409 listing the unavailable seats (or 404 if a seat doesn't exist or belongs to another concert).
4. Compute the total from the seat documents and insert the Booking.
5. Commit.

**Write conflicts:** if two transactions modify the same seat at the same time, MongoDB aborts one with a `TransientTransactionError` (WriteConflict). `runInTransaction` retries the whole transaction up to 5 times with jittered backoff. On retry the seat is already HELD, so the request fails cleanly with 409. `UnknownTransactionCommitResult` retries just the commit.

**Same seat at exactly the same time:** both transactions try to modify the same document. One commits; the other hits a write conflict, retries, finds the seat no longer matches, and gets **409**. Verified with 100 and 500 simultaneous requests (exactly one 201).

**Why a replica set:** MongoDB multi-document transactions need the oplog, which exists only on replica sets and sharded clusters. A standalone `mongod` rejects `startTransaction`.

**Multiple backend instances:** all correctness lives in MongoDB filters and transactions, never in process memory. Any number of stateless instances behave the same.

## 9. Automatic hold expiration

- `holdExpiresAt` / `expiresAt` are stored in MongoDB using the **server clock**.
- **Lazy reclaim:** the hold filter treats `HELD && holdExpiresAt <= now` as available, so expired seats can be re-held even if the worker never ran. The seats API also reports such seats as AVAILABLE, and the booking API reports such bookings as EXPIRED.
- **Payment refuses** an expired hold (filters `expiresAt > now`, `holdExpiresAt > now`) → 410, no charge.
- **Background sweep** (`expirationWorker`, every 10 s and at startup): `updateMany({status:'HELD', holdExpiresAt:{$lte:now}}, → AVAILABLE)`. It is idempotent, safe to run from many instances, and can't release a seat that is SOLD or re-held by someone else, because their status or expiry no longer matches the filter (test TC24).
- **Restart-safe:** all state is in MongoDB; the first sweep runs at boot.
- **Payment vs expiry race:** both write the same seat documents, so MongoDB serialises them. Either the payment commits (seat SOLD, sweep no longer matches) or the sweep/reclaim commits first (the payment's filter fails → 410, transaction aborted, no Payment row). Tested in TC27.
- The frontend countdown uses `serverTime` from the API to correct for clock skew, and re-fetches the booking at 00:00. It is display only.

## 10. Simulated payment & idempotency

`POST /api/bookings/:id/pay` with header `Idempotency-Key` (8–100 chars `[A-Za-z0-9_-]`):

1. **Replay check:** if a Payment with that key exists → return its stored result (`replayed: true`). Success → 200 with the same payment; failure → 402. A key reused by another session or for another booking → 409.
2. Ownership (403), status checks (409 paid/released, 410 expired).
3. `simulateOutcome: "FAIL"` → store a FAILED payment and return 402. **Seats stay HELD** until expiry.
4. Success → **one transaction**: Booking `HELD→CONFIRMED` (conditional) + all Seats `HELD(by this booking, unexpired)→SOLD` + insert SUCCEEDED Payment. Any failure → abort → nothing changes (TC20 forces a failure on the last step and checks the rollback).
5. Concurrent duplicates: the loser's transaction fails on write conflict or condition, then finds the winner's Payment by key and returns it. With a different key it gets 409 `BOOKING_ALREADY_PAID`. The partial unique index guarantees **one SUCCEEDED payment per booking** even if code were wrong.

The frontend generates one key per payment attempt and keeps it in `sessionStorage`. A network error keeps the key, so clicking Pay again replays safely. A definite answer clears it.

**This is a simulation.** The "charge" is a DB row. A MongoDB transaction **cannot roll back a real card charge**. See the production design below.

## 11. API

All responses: `{ "success": true, "data": … }` or `{ "success": false, "error": { "code", "message", "details?" } }`.
🔒 routes need `Authorization: Bearer <token>` from login/register; missing, forged or expired → **401**. In the tables below read `concert` as `movie` (`/api/movies`, `movieId`).

| Method & URL | Purpose | Body / headers | Success | Errors |
|---|---|---|---|---|
| `GET /api/health` | App + DB health | – | 200 | 503 |
| `POST /api/auth/register` | Create customer | `{name, email, password(8-128)}` | 201 `{token, user}` | 400, 409 `EMAIL_TAKEN`, 429 |
| `POST /api/auth/login` | Log in | `{email, password}` | 200 `{token, user}` | 400, 401 `INVALID_CREDENTIALS`, 429 |
| `GET /api/auth/me` 🔒 | Current user | – | 200 | 401 |
| `GET /api/concerts` | List concerts | – | 200 | 503 |
| `GET /api/concerts/:concertId` | Concert info | – | 200 | 400, 404 |
| `GET /api/concerts/:concertId/seats` | Seat availability (no holder info) | – | 200 `{serverTime, seats[]}` | 400, 404 |
| `POST /api/bookings/hold` 🔒 | Hold seats atomically | `{concertId, seatIds[]}` | 201 booking (HELD, expiresAt, total) | 400 invalid/dupe/too many/unknown field, 404 seat, 409 `SEATS_UNAVAILABLE` / `ACTIVE_HOLD_EXISTS` |
| `GET /api/bookings/:bookingId` 🔒 owner | Booking + expiry (+payment if confirmed) | – | 200 | 400, 403, 404 |
| `POST /api/bookings/:bookingId/pay` 🔒 owner | Simulated payment | `Idempotency-Key` header; `{simulateOutcome?: "SUCCESS"\|"FAIL"}` | 200 CONFIRMED (+`replayed`) | 400, 402 `PAYMENT_FAILED`, 403, 404, 409 `BOOKING_ALREADY_PAID`/`BOOKING_NOT_PAYABLE`/`IDEMPOTENCY_KEY_CONFLICT`, 410 `HOLD_EXPIRED` |
| `POST /api/bookings/:bookingId/release` 🔒 owner | Release active hold | – | 200 RELEASED | 403, 404, 409 `BOOKING_NOT_ACTIVE` |

Also 413 (body > 10 kb), 429 (rate limit), 500 (generic, no internals), 503 (DB down or persistent contention).

Example:
```bash
TOKEN=$(curl -s -X POST localhost:5080/api/sessions | jq -r .data.token)
curl -s -X POST localhost:5080/api/bookings/hold -H "X-Session-Token: $TOKEN" \
  -H 'Content-Type: application/json' -d '{"concertId":"<id>","seatIds":["<seatId>"]}'
curl -s -X POST localhost:5080/api/bookings/<bookingId>/pay -H "X-Session-Token: $TOKEN" \
  -H 'Idempotency-Key: my-key-123456' -H 'Content-Type: application/json' -d '{}'
```

## 12. Security

- Strict validation: 24-hex ObjectId regex (rejects `{"$gt":""}` operator injection), field allowlists, max seats, duplicate check, `strictQuery`.
- Passwords hashed with Node's built-in **scrypt** (random 16-byte salt); login errors don't reveal whether an email exists. Auth token = `userId.expiry.HMAC_SHA256(userId.expiry, AUTH_SECRET)`, checked with `timingSafeEqual` and expiring after `AUTH_TOKEN_TTL_HOURS`. It is sent as a **Bearer header, not a cookie**, so there is no CSRF exposure. Tokens are stateless, so logout only clears them on the client.
- Ownership enforced on every booking read and write. Seat API never exposes holders. Booking DTO never returns `sessionId`.
- Helmet, CORS restricted to `CORS_ORIGIN` with explicit methods and headers, `express-rate-limit` (300/min general, 30/min writes per IP), `express.json({limit:'10kb'})`.
- Central error handler: no stack traces or DB messages in responses. Secrets only in `.env` (gitignored); `.env.example` provided.

## 13. Setup & running

**Prerequisites:** Node ≥ 18 (tested on 26), MongoDB ≥ 6 running as a **replica set**.

```bash
# 1. MongoDB single-node replica set (local)
mkdir -p .mongo-data
mongod --replSet rs0 --dbpath ./.mongo-data --port 27017 --bind_ip 127.0.0.1
# in another terminal, once:
mongosh --eval 'rs.initiate({_id:"rs0",members:[{_id:0,host:"127.0.0.1:27017"}]})'
#   (Docker alternative: docker run -d -p 27017:27017 mongo:8 --replSet rs0 --bind_ip_all, then rs.initiate as above)
#   (Atlas works too: clusters are replica sets; put the SRV string in MONGODB_URI)

# 2. Backend
cd backend
cp .env.example .env          # set MONGODB_URI and AUTH_SECRET (command is in the file)
npm install
npm run seed                  # 4 movies × 96 seats + demo user (wipes the app DB)
npm run dev                   # http://localhost:5080

# 3. Frontend (new terminal)
cd frontend
cp .env.example .env
npm install
npm run dev                   # http://localhost:5173  (proxies /api → :5080)
```

> Port 5080 is the default because macOS uses port 5000 for AirPlay. Change `PORT` and `VITE_PROXY_TARGET` together.

### Environment variables (backend)

| Var | Default | Purpose |
|---|---|---|
| `MONGODB_URI` | – (required) | MongoDB Atlas / replica-set connection string |
| `MONGODB_DB_NAME` | concert_booking | App database; tests automatically use `<name>_test` on the same cluster |
| `AUTH_SECRET` | – (required, ≥ 32 chars) | HMAC key for login tokens |
| `AUTH_TOKEN_TTL_HOURS` | 24 | Login token lifetime |
| `PORT` | 5080 | API port |
| `CORS_ORIGIN` | http://localhost:5173 | Allowed origins (comma-separated) |
| `HOLD_DURATION_SECONDS` | 300 | Hold length |
| `MAX_SEATS_PER_BOOKING` | 6 | Seats per hold |
| `EXPIRY_SWEEP_INTERVAL_MS` | 10000 | Cleanup interval |
| `RATE_LIMIT_ENABLED` / `RATE_LIMIT_PER_MINUTE` / `WRITE_RATE_LIMIT_PER_MINUTE` | true / 300 / 30 | Rate limiting (disabled automatically in tests) |

Frontend: `VITE_API_BASE_URL` (default `/api`), `VITE_PROXY_TARGET` (default `http://localhost:5080`).

## 14. Testing

```bash
cd backend
npm test                          # 28 integration tests (uses the <MONGODB_DB_NAME>_test database)
npm run test:concurrency          # 100 users race over real HTTP
node scripts/concurrencyTest.js 500   # any N
```
Tests refuse to run unless the connected DB name contains `test`. Expiry is tested by moving `expiresAt` into the past in the DB ("time travel") rather than sleeping.

### Actual results

Latest run (2026-12-09, after adding login + movies): **MongoDB Atlas**, `npm test` → **28 passed, 0 failed** (adds TC00 auth: register, duplicate email 409, login, wrong password 401, operator injection 400, `/me`). Manual E2E through the Vite proxy: no token → 401, wrong password → 401, demo login → 4 movies → hold → pay → CONFIRMED.

Earlier run (local MongoDB 8.2.3 single-node RS, Node 26):

`npm test` → **27 passed, 0 failed** (run 3× consecutively, all green).
`npm run test:concurrency` → 100 holds on one seat: `{201: 1, 409: 99}`; 50 overlapping 3-seat requests: no shared seats, no partial holds; 20 concurrent same-key payments: all 200, **1** payment row. With N=500: `{201: 1, 409: 499}`, all checks PASS.

| ID | Feature | Scenario | Expected | Actual | Status |
|---|---|---|---|---|---|
| TC00 | Auth | Register / dup email / login / wrong pwd / injection / me | 201 / 409 / 200 / 401 / 400 / 200 | as expected | PASS |
| TC01 | Health | DB up | 200 `database: up` | as expected | PASS |
| TC02 | Seats | List concert + 96 seats, no holder leak | 200, all AVAILABLE | as expected | PASS |
| TC03 | Validation | Bad / unknown concert id | 400 / 404 | as expected | PASS |
| TC04 | Session | Missing / forged token | 401 | as expected | PASS |
| TC05 | Validation | Missing body, empty, dupes, bad id, `$gt` injection, >6 seats, unknown field, bad JSON | 400 | as expected | PASS |
| TC06 | Validation | Non-existent seat; seat of other concert | 404, nothing held | as expected | PASS |
| TC07 | Hold | 2 seats, server total | 201, ₹11,500 | as expected | PASS |
| TC08 | Hold | Seat held by other session | 409 | as expected | PASS |
| TC09 | Atomicity | 1 of 3 seats taken | 409, other 2 still AVAILABLE | as expected | PASS |
| TC10 | Rule | Second hold same session | 409 `ACTIVE_HOLD_EXISTS` | as expected | PASS |
| TC11 | Hold | Sold seat | 409 | as expected | PASS |
| TC12 | Ownership | Other session view/pay/release | 403 | as expected | PASS |
| TC13 | Payment | Success | CONFIRMED, seats SOLD, 1 payment | as expected | PASS |
| TC14 | Payment | No key / client amount / bad outcome | 400 | as expected | PASS |
| TC15 | Idempotency | Same key retry; new key after paid | 200 replayed; 409 | as expected | PASS |
| TC16 | Concurrency | 10× same key, then 10× new keys | all 200, then all 409; 1 payment | as expected | PASS |
| TC17 | Concurrency | 10 concurrent pays, different keys | exactly one 200 | as expected | PASS |
| TC18 | Payment | Simulated decline then retry | 402, seat HELD; retry 200 | as expected | PASS |
| TC19 | Expiry | Pay after expiry | 410, not SOLD, 0 payments | as expected | PASS |
| TC20 | Rollback | Failure on last txn step | booking & seats stay HELD | as expected | PASS |
| TC21 | Release | Release, re-release, pay released | 200, 409, 409 | as expected | PASS |
| TC22 | Expiry | Re-hold expired seat before sweep | 201; old owner 410 | as expected | PASS |
| TC23 | Expiry | Sweep twice | 2 released, then 0 | as expected | PASS |
| TC24 | Expiry | Stale sweep vs re-held & sold seats | untouched | as expected | PASS |
| TC25 | Concurrency | 100 sessions, 1 seat | 1×201, 99×409 | as expected | PASS |
| TC26 | Concurrency | 30 overlapping 3-seat groups | no shared seats, no partials | as expected | PASS |
| TC27 | Race | Pay vs expiry sweep (10 rounds) | consistent either way | as expected | PASS |
| M01 | E2E (manual curl via Vite proxy) | hold → 409 for 2nd user → pay → replay | as expected | as expected | PASS |
| F01 | Frontend | Visual check in a browser (seat map, countdown, refresh, multi-tab) | renders & works | **NOT RUN** (frontend builds; browser automation couldn't reach localhost) | NOT RUN |

## 15. Scalability design note (production proposal, **not implemented**)

What's implemented: a single stateless Express service and one MongoDB replica set, verified with 500 simultaneous requests on a laptop. **It has not been load-tested at 500k users.** The bullets below are the production plan.

- **Absorb the spike before it reaches the app.** 500k users in 10 min averages ~833/s, but the first seconds are far higher and each user makes many requests. Put static assets on a CDN, add a **virtual waiting room / admission control** that lets users into the seat map at a controlled rate (e.g. a few thousand active shoppers at a time), plus an L7 load balancer and per-IP/per-session rate limits at the edge (WAF).
- **Stateless, horizontally scaled Node.js** behind the load balancer, autoscaled on CPU/latency. Every instance shares a sized MongoDB connection pool (instances × `maxPoolSize` kept below the server's connection limits). Correctness doesn't depend on which instance serves a request, because all locking is in MongoDB.
- **MongoDB stays the single source of truth.** Atomic conditional writes plus short transactions keep contention per seat document, not global. 50,000 seats × small docs fit in memory easily. Use the `{concertId,status}` and `{status,holdExpiresAt}` indexes, majority writes, and a 3-node replica set for failover. Sharding is only needed across many concerts (shard key e.g. `{concertId, section}`); a single hot concert is better served by one well-sized primary than by cross-shard transactions.
- **Redis for reads, not for truth.** Serve the 50k-seat availability map from a Redis cache or bitmap, updated from MongoDB change streams, and push deltas to clients via WebSocket/SSE instead of every client polling the full map. Final hold/pay decisions still go through MongoDB's conditional writes.
- **Reliable payments.** Hold → create a PENDING payment intent with a gateway idempotency key → **authorize** → commit the booking (seats SOLD) in a MongoDB transaction → **capture**. If the commit fails or the hold expired, **void** the authorization (or refund if captured). Confirm status via **signed webhooks** handled idempotently, and run a periodic **reconciliation** job comparing gateway records with bookings. Expiry stays DB-driven (lazy + sweep), optionally with a queue for notifications.
- **Operate it.** Load-test the full flow (k6/Gatling) at more than the expected peak. Dashboards and alerts for p95 latency, 409/410/5xx rates, transaction retry counts, pool saturation, replica lag and oplog window. Structured logs with request IDs, tracing, backups with point-in-time restore, and runbooks for DB failover.

## 16. Known limitations

- The seat map returns all seats in one response and clients poll every 5 s. That's fine for 96 seats, but 50k seats would need caching, compression, section paging and push updates.
- "One active hold per session" is checked inside the transaction but isn't a unique constraint. Two simultaneous hold requests from the *same* session could both succeed (each still gets distinct seats). Anonymous sessions are free to create, so this is anti-hoarding UX, not security.
- A payment that commits within milliseconds of the expiry boundary uses that transaction's `now`, so there's a sub-second tolerance.
- No real payment gateway, auth, admin UI, or concert management (out of scope).
- Frontend was compiled and its API path tested through the dev proxy, but not visually tested by automation; no automated frontend tests.

## 17. Future improvements

WebSocket/SSE seat updates · Redis read cache · waiting room · real gateway (authorize/capture/void + webhooks + reconciliation) · user accounts and order history · admin concert/seat management · frontend tests (Vitest + Testing Library, Playwright E2E) · request-ID logging and metrics · Docker Compose for one-command setup.
