# Movie Seat Booking System (MERN)

Customers log in, pick a movie, hold seats for 5 minutes, and pay (simulated).
**A seat can never be sold twice, and nobody pays for a seat they don't get.**

**Flow:** Login → Dashboard (4 movies) → Seat map → Hold seats → Checkout (countdown) → Pay → Confirmation → **My Tickets** (navbar)

---

## Tech stack

- **Frontend:** React + Vite, React Router, plain CSS
- **Backend:** Node.js, Express, Mongoose
- **Database:** MongoDB Atlas (a replica set, which transactions need)
- **Tests:** Node test runner + Supertest, plus a concurrency script

---

## Quick start

```bash
# Backend
cd backend
cp .env.example .env        # fill in MONGODB_URI and AUTH_SECRET
npm install
npm run seed                # 4 movies × 96 seats + demo user
npm run dev                 # http://localhost:5080

# Frontend (new terminal)
cd frontend
cp .env.example .env
npm install
npm run dev                 # http://localhost:5173
```

**Demo login:** `demo@example.com` / `Demo@1234`. You can also register a new account.

Generate an `AUTH_SECRET` with:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## Environment variables (`backend/.env`)

| Variable | Example | Meaning |
|---|---|---|
| `MONGODB_URI` | `mongodb+srv://user:pass@cluster.mongodb.net/` | Atlas connection string |
| `MONGODB_DB_NAME` | `concert_booking` | App database (tests use `<name>_test`) |
| `AUTH_SECRET` | 64 random hex chars | Signs login tokens |
| `PORT` | `5080` | API port (macOS uses 5000 for AirPlay) |
| `HOLD_DURATION_SECONDS` | `300` | How long seats stay held |
| `MAX_SEATS_PER_BOOKING` | `6` | Seats per booking |

---

## Seat lifecycle

```
AVAILABLE ──hold──► HELD ──pay in time──► SOLD
    ▲                 │
    └─expire/release──┘
```

---

## How the key problems are solved

### 1. No double-booking
Checking that a seat is free and taking it happen in **one database operation**:

```js
Seat.updateMany(
  { _id: { $in: seatIds }, $or: [{ status: 'AVAILABLE' },
                                 { status: 'HELD', holdExpiresAt: { $lte: now } }] },
  { $set: { status: 'HELD', bookingId, holdExpiresAt } })
```

If 100 users click the same seat at once, MongoDB lets only **one** update match. The other 99 get **409 Conflict**.

### 2. All-or-nothing for multiple seats
The hold runs inside a **MongoDB transaction**. If you ask for 3 seats and only 2 are free, the transaction is cancelled, so none are held.

### 3. Hold expiry
- Every hold stores `holdExpiresAt`, set from the **server clock**.
- Expired seats can be taken again **immediately**, even before cleanup runs.
- A background worker resets expired seats every 10 seconds. It is safe to run many times and survives restarts.
- The countdown on the page is only for display. The server decides.

### 4. Safe payment
- Payment does 3 things in **one transaction**: records the payment, confirms the booking, and marks the seats SOLD. If any step fails, nothing changes.
- Payment is refused (410) if the hold has expired.
- **Idempotency:** every pay request sends an `Idempotency-Key`. Sending the same key again returns the saved result and never charges twice.
- A database rule allows **only one successful payment per booking**.
- A failed payment keeps the seats held until the hold expires, so the user can retry.

### 5. Security
- Passwords are hashed with `scrypt`.
- Login returns a signed token that expires after 24 hours. It's sent as `Authorization: Bearer <token>`.
- Only the owner can view, pay for or release a booking (403 for anyone else).
- Every input is validated, which blocks NoSQL injection like `{"$gt": ""}`.
- Helmet, CORS, rate limiting and a 10 kb body limit are on.
- Prices are always calculated by the server.

---

## API

🔒 = requires `Authorization: Bearer <token>`

| Method | URL | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Create account → token |
| POST | `/api/auth/login` | Log in → token |
| GET | `/api/auth/me` 🔒 | Current user |
| GET | `/api/movies` | List movies |
| GET | `/api/movies/:movieId` | Movie details |
| GET | `/api/movies/:movieId/seats` | Seat availability |
| GET | `/api/bookings` 🔒 | My Tickets (my bookings + movie + payment ref) |
| POST | `/api/bookings/hold` 🔒 | Hold seats `{ movieId, seatIds }` |
| GET | `/api/bookings/:id` 🔒 | Booking + expiry time |
| POST | `/api/bookings/:id/pay` 🔒 | Pay (header `Idempotency-Key`) |
| POST | `/api/bookings/:id/release` 🔒 | Release held seats |
| GET | `/api/health` | Server + DB status |

**Status codes:**

| Code | Meaning |
|---|---|
| 200 / 201 | OK / created |
| 400 | Invalid input |
| 401 | Not logged in |
| 402 | Payment failed |
| 403 | Not your booking |
| 404 | Not found |
| 409 | Seat taken or already paid |
| 410 | Hold expired |
| 429 | Too many requests |
| 503 | Database down |

---

## Database (4 collections)

| Collection | Important fields | Indexes |
|---|---|---|
| `users` | name, email, passwordHash | unique email |
| `movies` | name, genre, language, venue, eventDate | – |
| `seats` | movieId, seatNumber, priceInMinorUnits, status, bookingId, holdExpiresAt | unique (movieId, seatNumber); (status, holdExpiresAt) |
| `bookings` | userId, movieId, seatIds, totalAmountInMinorUnits, status, expiresAt | (userId, status); (status, expiresAt) |
| `payments` | bookingId, idempotencyKey, amount, status, transactionReference | unique idempotencyKey; one SUCCEEDED per booking |

Money is stored in **paise** (integers) to avoid decimal errors.

---

## Testing

```bash
cd backend
npm test                       # 29 integration tests
npm run test:concurrency       # 100 users race for one seat
```

**Latest results (MongoDB Atlas):**
- `npm test`: **29 passed, 0 failed**
- Concurrency (earlier run, before login was added): 100 users on one seat → **1 success, 99 conflicts**. 20 duplicate payments → **1 payment**.

**What's covered:** login and register, validation, holds, all-or-nothing rollback, ownership, payment success and failure, idempotency, expiry, stale cleanup, and payment racing with expiry.

---

## Project structure

```
backend/src/
  config/        env + MongoDB connection
  models/        User, Movie, Seat, Booking, Payment
  services/      bookingService (holds, expiry), paymentService, authService  ← main logic
  middleware/    auth, validation, error handler
  routes/ controllers/   HTTP layer
  utils/transaction.js   transaction helper with retries
  workers/expirationWorker.js   releases expired holds
backend/scripts/  seed.js, concurrencyTest.js
backend/tests/    booking.test.js

frontend/src/
  pages/         Login, Dashboard, Booking (seat map), Checkout, Confirmation, MyTickets
  components/    SeatMap, CountdownTimer
  api/api.js     API calls + login token
```

---

## Scaling to 500,000 users (design note, not implemented)

1. **Control the crowd:** CDN for the frontend, a load balancer, a **virtual waiting room** that lets users in gradually, and rate limiting.
2. **Scale the API:** many stateless Node.js servers behind the load balancer with autoscaling. Correctness lives in MongoDB, so any server can handle any request.
3. **Database:** MongoDB replica set with atomic conditional updates, short transactions and proper indexes. Shard by movie/show only when there are many shows.
4. **Fast reads:** cache seat maps in **Redis** and push updates with WebSockets instead of polling. MongoDB stays the source of truth.
5. **Real payments:** authorize the payment → confirm the booking → capture it. Void or refund on failure, use gateway idempotency keys and verified webhooks, and reconcile daily.
6. **Operations:** load testing, monitoring (latency, errors, DB health), alerts and backups.

> This project has been tested with up to 500 simultaneous requests, not 500,000.

---

## Known limitations

- Payment is simulated; there's no real payment gateway.
- The seat map refreshes every 5 seconds (no WebSockets).
- Logging out only clears the token in the browser; the token stays valid until it expires.
- No admin panel for adding movies (use the seed script).
- No automated frontend tests.
