// Standalone concurrency check over real HTTP. Uses the TEST database
// (MONGODB_URI_TEST) and re-seeds it. Usage: npm run test:concurrency
process.env.NODE_ENV = 'test';

const app = require('../src/app');
const { connectDB, disconnectDB } = require('../src/config/db');
const { seedDatabase } = require('./seed');
const Seat = require('../src/models/Seat');
const Booking = require('../src/models/Booking');
const Payment = require('../src/models/Payment');

const USERS = Number(process.argv[2]) || 100;
let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures += 1;
};
const tally = (statuses) => statuses.reduce((acc, s) => ({ ...acc, [s]: (acc[s] || 0) + 1 }), {});

async function main() {
  await connectDB();
  const { movie } = await seedDatabase();
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const post = (path, token, body, headers = {}) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: JSON.stringify(body ?? {}),
    });
  const newSessions = (n) =>
    Promise.all(Array.from({ length: n }, (_, i) => post('/auth/register', null, { name: 'Load User', email: `load${i}-${Date.now()}@test.dev`, password: 'Passw0rd!' }).then((r) => r.json()).then((j) => j.data.token)));
  const seatId = async (seatNumber) => String((await Seat.findOne({ movieId: movie._id, seatNumber }))._id);

  try {
    // --- Scenario 1: N users, one seat, same instant ---
    const target = await seatId('A1');
    const tokens = await newSessions(USERS);
    const t0 = Date.now();
    const results = await Promise.allSettled(
      tokens.map((t) => post('/bookings/hold', t, { movieId: String(movie._id), seatIds: [target] }))
    );
    const statuses = results.map((r) => (r.status === 'fulfilled' ? r.value.status : 'network-error'));
    console.log(`\n[1] ${USERS} simultaneous holds on seat A1 in ${Date.now() - t0}ms ->`, tally(statuses));
    check(statuses.filter((s) => s === 201).length === 1, 'exactly one hold succeeded');
    check(statuses.filter((s) => s === 409).length === USERS - 1, 'all other requests got 409 Conflict');
    const seat = await Seat.findById(target).lean();
    const activeBookings = await Booking.find({ seatIds: seat._id, status: 'HELD' }).lean();
    check(seat.status === 'HELD' && activeBookings.length === 1, 'MongoDB has one active hold for A1');
    check(String(seat.bookingId) === String(activeBookings[0]?._id), 'seat points at the winning booking');

    // --- Scenario 2: overlapping multi-seat groups ---
    const pool = await Promise.all(['B1', 'B2', 'B3', 'B4', 'B5', 'B6'].map(seatId));
    const groups = Array.from({ length: 50 }, (_, i) => [pool[i % 6], pool[(i + 1) % 6], pool[(i + 2) % 6]]);
    const gTokens = await newSessions(groups.length);
    const gRes = await Promise.all(
      groups.map((g, i) => post('/bookings/hold', gTokens[i], { movieId: String(movie._id), seatIds: g }))
    );
    console.log(`\n[2] ${groups.length} overlapping 3-seat requests ->`, tally(gRes.map((r) => r.status)));
    const held = await Booking.find({ status: 'HELD', seatIds: { $in: pool } }).lean();
    const allSeats = held.flatMap((b) => b.seatIds.map(String));
    check(new Set(allSeats).size === allSeats.length, 'no seat belongs to two bookings');
    check((await Seat.countDocuments({ _id: { $in: pool }, status: 'HELD' })) === allSeats.length, 'no partial holds left behind');

    // --- Scenario 3: winner double-clicks Pay 20 times ---
    const winnerIdx = statuses.indexOf(201);
    const winnerBooking = activeBookings[0];
    const idemKey = `conc-${Date.now()}`;
    const payRes = await Promise.all(
      Array.from({ length: 20 }, () =>
        post(`/bookings/${winnerBooking._id}/pay`, tokens[winnerIdx], {}, { 'Idempotency-Key': idemKey })
      )
    );
    console.log('\n[3] 20 concurrent pay requests (same key) ->', tally(payRes.map((r) => r.status)));
    check(payRes.every((r) => r.status === 200), 'every duplicate got the same success response');
    check((await Payment.countDocuments({ bookingId: winnerBooking._id, status: 'SUCCEEDED' })) === 1, 'exactly one successful payment');
    check((await Seat.findById(target).lean()).status === 'SOLD', 'seat A1 is SOLD');
  } finally {
    server.close();
    await disconnectDB();
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll concurrency checks passed');
  process.exitCode = failures ? 1 : 0;
}

main().catch(async (err) => {
  console.error(err);
  await disconnectDB();
  process.exit(1);
});
