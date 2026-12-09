// Integration tests against a REAL MongoDB replica set (separate test DB).
// Run: npm test
process.env.NODE_ENV = 'test';

const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const request = require('supertest');
const mongoose = require('mongoose');

const app = require('../src/app');
const { connectDB, disconnectDB } = require('../src/config/db');
const { seedDatabase } = require('../scripts/seed');
const { expireStaleHolds } = require('../src/services/bookingService');
const Movie = require('../src/models/Movie');
const Seat = require('../src/models/Seat');
const Booking = require('../src/models/Booking');
const Payment = require('../src/models/Payment');

let movieId;
let seats; // seat docs keyed by seatNumber

// Registers a fresh customer and returns their auth token.
let userCounter = 0;
async function newSession() {
  userCounter += 1;
  const res = await request(app).post('/api/auth/register')
    .send({ name: 'Test User', email: `user${userCounter}-${crypto.randomUUID()}@test.dev`, password: 'Passw0rd!' })
    .expect(201);
  return res.body.data.token;
}
const key = () => crypto.randomUUID();
const hold = (token, seatIds, cId = movieId) => {
  const req = request(app).post('/api/bookings/hold');
  if (token) req.set('Authorization', `Bearer ${token}`);
  return req.send({ movieId: cId, seatIds });
};
const pay = (token, bookingId, idemKey = key(), body = {}) =>
  request(app).post(`/api/bookings/${bookingId}/pay`).set('Authorization', 'Bearer ' + token).set('Idempotency-Key', idemKey).send(body);
const release = (token, bookingId) =>
  request(app).post(`/api/bookings/${bookingId}/release`).set('Authorization', 'Bearer ' + token);
const id = (seatNumber) => String(seats[seatNumber]._id);
const seatDoc = (seatNumber) => Seat.findById(id(seatNumber)).lean();

// Simulates the passage of time: makes a hold already expired in the DB.
async function forceExpire(bookingId) {
  const past = new Date(Date.now() - 1000);
  await Booking.updateOne({ _id: bookingId }, { $set: { expiresAt: past } });
  await Seat.updateMany({ bookingId }, { $set: { holdExpiresAt: past } });
}

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test$/, 'Refusing to run tests against a non-test database');
});
after(async () => {
  await disconnectDB();
});
beforeEach(async () => {
  const { movie } = await seedDatabase();
  movieId = String(movie._id);
  seats = Object.fromEntries((await Seat.find({ movieId }).lean()).map((s) => [s.seatNumber, s]));
});

describe('Health, movies and seats', () => {
  it('TC01 health check reports database up', async () => {
    const res = await request(app).get('/api/health').expect(200);
    assert.equal(res.body.data.database, 'up');
  });

  it('TC02 lists movies and 96 available seats with prices', async () => {
    const c = await request(app).get('/api/movies').expect(200);
    assert.equal(c.body.data.length, 4);
    const s = await request(app).get(`/api/movies/${movieId}/seats`).expect(200);
    assert.equal(s.body.data.seats.length, 96);
    assert.ok(s.body.data.seats.every((x) => x.status === 'AVAILABLE'));
    assert.ok(!('bookingId' in s.body.data.seats[0]), 'must not expose holder');
  });

  it('TC03 invalid / unknown movie id', async () => {
    await request(app).get('/api/movies/not-an-id/seats').expect(400);
    await request(app).get(`/api/movies/${new mongoose.Types.ObjectId()}/seats`).expect(404);
  });
});

describe('Auth and validation', () => {
  it('TC00 register, duplicate email, login, wrong password, /me', async () => {
    const email = `alice-${crypto.randomUUID()}@test.dev`;
    const reg = await request(app).post('/api/auth/register').send({ name: 'Alice', email, password: 'Passw0rd!' }).expect(201);
    assert.ok(!('passwordHash' in reg.body.data.user));
    await request(app).post('/api/auth/register').send({ name: 'Alice', email, password: 'Passw0rd!' }).expect(409);
    await request(app).post('/api/auth/register').send({ name: 'A', email: 'bad', password: 'x' }).expect(400);
    const login = await request(app).post('/api/auth/login').send({ email: email.toUpperCase(), password: 'Passw0rd!' }).expect(200);
    await request(app).post('/api/auth/login').send({ email, password: 'WrongPass1' }).expect(401);
    await request(app).post('/api/auth/login').send({ email: { $ne: null }, password: 'Passw0rd!' }).expect(400);
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${login.body.data.token}`).expect(200);
    assert.equal(me.body.data.email, email);
    await request(app).post('/api/auth/login').send({ email: 'demo@example.com', password: 'Demo@1234' }).expect(200);
  });

  it('TC04 rejects missing and forged auth tokens', async () => {
    await hold(undefined, [id('A1')]).expect(401);
    const forged = `${'a'.repeat(24)}.9999999999.${'b'.repeat(64)}`;
    await request(app).post('/api/bookings/hold').set('Authorization', 'Bearer ' + forged).send({ movieId, seatIds: [id('A1')] }).expect(401);
  });

  it('TC05 rejects bad hold bodies', async () => {
    const t = await newSession();
    await request(app).post('/api/bookings/hold').set('Authorization', 'Bearer ' + t).expect(400); // missing body
    await hold(t, []).expect(400); // empty
    await hold(t, [id('A1'), id('A1')]).expect(400); // duplicate
    await hold(t, ['xyz']).expect(400); // invalid id
    await hold(t, [{ $gt: '' }]).expect(400); // NoSQL operator injection
    await hold(t, [id('A1')], { $ne: null }).expect(400);
    await hold(t, ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'].map(id)).expect(400); // > max
    await request(app).post('/api/bookings/hold').set('Authorization', 'Bearer ' + t)
      .send({ movieId, seatIds: [id('A1')], priceInMinorUnits: 1 }).expect(400); // unknown field
    await request(app).post('/api/bookings/hold').set('Authorization', 'Bearer ' + t)
      .set('Content-Type', 'application/json').send('{bad json').expect(400);
  });

  it('TC06 non-existing seat and seat from another movie -> 404, nothing held', async () => {
    const t = await newSession();
    const res = await hold(t, [id('A1'), String(new mongoose.Types.ObjectId())]).expect(404);
    assert.equal(res.body.error.code, 'SEAT_NOT_FOUND');
    const other = await Movie.create({ name: 'Other', venue: 'X', eventDate: new Date() });
    const otherSeat = await Seat.create({ movieId: other._id, seatNumber: 'Z1', section: 'S', row: 'Z', number: 1, priceInMinorUnits: 100 });
    await hold(t, [id('A2'), String(otherSeat._id)]).expect(404);
    assert.equal((await seatDoc('A1')).status, 'AVAILABLE');
    assert.equal((await seatDoc('A2')).status, 'AVAILABLE');
  });
});

describe('Holding seats', () => {
  it('TC07 holds multiple seats with server-calculated total', async () => {
    const t = await newSession();
    const res = await hold(t, [id('A1'), id('C1')]).expect(201);
    assert.equal(res.body.data.status, 'HELD');
    assert.equal(res.body.data.totalAmountInMinorUnits, 50000 + 30000);
    assert.deepEqual(res.body.data.seatNumbers, ['A1', 'C1']);
    const a1 = await seatDoc('A1');
    assert.equal(a1.status, 'HELD');
    assert.equal(String(a1.bookingId), res.body.data.id);
  });

  it('TC08 a seat held by another session cannot be held (409)', async () => {
    await hold(await newSession(), [id('A1')]).expect(201);
    const res = await hold(await newSession(), [id('A1')]).expect(409);
    assert.equal(res.body.error.code, 'SEATS_UNAVAILABLE');
  });

  it('TC09 all-or-nothing: one unavailable seat fails the whole request', async () => {
    await hold(await newSession(), [id('B5')]).expect(201);
    const res = await hold(await newSession(), [id('B4'), id('B5'), id('B6')]).expect(409);
    assert.deepEqual(res.body.error.details.seatNumbers, ['B5']);
    assert.equal((await seatDoc('B4')).status, 'AVAILABLE');
    assert.equal((await seatDoc('B6')).status, 'AVAILABLE');
    assert.equal(await Booking.countDocuments(), 1);
  });

  it('TC10 one active hold per session', async () => {
    const t = await newSession();
    await hold(t, [id('A1')]).expect(201);
    const res = await hold(t, [id('A2')]).expect(409);
    assert.equal(res.body.error.code, 'ACTIVE_HOLD_EXISTS');
  });

  it('TC11 sold seat cannot be held again', async () => {
    const t = await newSession();
    const b = (await hold(t, [id('A1')]).expect(201)).body.data;
    await pay(t, b.id).expect(200);
    await hold(await newSession(), [id('A1')]).expect(409);
  });
});

describe('Ownership', () => {
  it('TC12 another session cannot view, pay or release my booking', async () => {
    const owner = await newSession();
    const b = (await hold(owner, [id('A1')]).expect(201)).body.data;
    const intruder = await newSession();
    await request(app).get(`/api/bookings/${b.id}`).set('Authorization', 'Bearer ' + intruder).expect(403);
    await pay(intruder, b.id).expect(403);
    await release(intruder, b.id).expect(403);
    await request(app).get(`/api/bookings/${b.id}`).set('Authorization', 'Bearer ' + owner).expect(200);
    await request(app).get(`/api/bookings/${new mongoose.Types.ObjectId()}`).set('Authorization', 'Bearer ' + owner).expect(404);
    await request(app).get('/api/bookings/bad-id').set('Authorization', 'Bearer ' + owner).expect(400);
  });
});

describe('Payment', () => {
  it('TC13 successful payment confirms booking and sells seats', async () => {
    const t = await newSession();
    const b = (await hold(t, [id('A1'), id('A2')]).expect(201)).body.data;
    const res = await pay(t, b.id).expect(200);
    assert.equal(res.body.data.status, 'CONFIRMED');
    assert.match(res.body.data.payment.transactionReference, /^SIM-/);
    assert.equal(res.body.data.payment.amountInMinorUnits, 100000);
    assert.equal((await seatDoc('A1')).status, 'SOLD');
    assert.equal((await seatDoc('A2')).status, 'SOLD');
    assert.equal(await Payment.countDocuments({ status: 'SUCCEEDED' }), 1);
  });

  it('TC14 payment requires Idempotency-Key and ignores client amount', async () => {
    const t = await newSession();
    const b = (await hold(t, [id('A1')]).expect(201)).body.data;
    await request(app).post(`/api/bookings/${b.id}/pay`).set('Authorization', 'Bearer ' + t).expect(400);
    await pay(t, b.id, key(), { amountInMinorUnits: 1 }).expect(400);
    await pay(t, b.id, key(), { simulateOutcome: 'MAYBE' }).expect(400);
  });

  it('TC15 retry with same key returns same result, no second payment', async () => {
    const t = await newSession();
    const b = (await hold(t, [id('A1')]).expect(201)).body.data;
    const k = key();
    const first = await pay(t, b.id, k).expect(200);
    const second = await pay(t, b.id, k).expect(200);
    assert.equal(second.body.replayed, true);
    assert.equal(second.body.data.payment.id, first.body.data.payment.id);
    const third = await pay(t, b.id, key()).expect(409); // new key, already paid
    assert.equal(third.body.error.code, 'BOOKING_ALREADY_PAID');
    assert.equal(await Payment.countDocuments(), 1);
  });

  it('TC16 concurrent duplicate payments (same key and different keys) charge once', async () => {
    const t = await newSession();
    const b = (await hold(t, [id('A1'), id('A2')]).expect(201)).body.data;
    const k = key();
    const sameKey = await Promise.all(Array.from({ length: 10 }, () => pay(t, b.id, k)));
    assert.ok(sameKey.every((r) => r.status === 200), `statuses: ${sameKey.map((r) => r.status)}`);
    const diffKeys = await Promise.all(Array.from({ length: 10 }, () => pay(t, b.id, key())));
    assert.ok(diffKeys.every((r) => r.status === 409));
    assert.equal(await Payment.countDocuments({ status: 'SUCCEEDED' }), 1);
  });

  it('TC17 concurrent payments with different keys on a fresh hold: exactly one succeeds', async () => {
    const t = await newSession();
    const b = (await hold(t, [id('D1')]).expect(201)).body.data;
    const results = await Promise.all(Array.from({ length: 10 }, () => pay(t, b.id, key())));
    assert.equal(results.filter((r) => r.status === 200).length, 1, `statuses: ${results.map((r) => r.status)}`);
    assert.equal(await Payment.countDocuments({ status: 'SUCCEEDED' }), 1);
  });

  it('TC18 failed payment keeps hold; retry with new key succeeds', async () => {
    const t = await newSession();
    const b = (await hold(t, [id('A1')]).expect(201)).body.data;
    const k = key();
    const failed = await pay(t, b.id, k, { simulateOutcome: 'FAIL' }).expect(402);
    assert.equal(failed.body.error.code, 'PAYMENT_FAILED');
    assert.equal((await seatDoc('A1')).status, 'HELD');
    await pay(t, b.id, k).expect(402); // same key replays the failure
    await pay(t, b.id, key()).expect(200);
    assert.equal((await seatDoc('A1')).status, 'SOLD');
  });

  it('TC19 payment after expiry is refused (410) and nothing is sold', async () => {
    const t = await newSession();
    const b = (await hold(t, [id('A1')]).expect(201)).body.data;
    await forceExpire(b.id);
    const res = await pay(t, b.id).expect(410);
    assert.equal(res.body.error.code, 'HOLD_EXPIRED');
    assert.notEqual((await seatDoc('A1')).status, 'SOLD');
    assert.equal(await Payment.countDocuments(), 0);
  });

  it('TC20 failure inside the payment transaction rolls everything back', async () => {
    const t = await newSession();
    const b = (await hold(t, [id('A1'), id('A2')]).expect(201)).body.data;
    // Plant a conflicting SUCCEEDED payment so the final insert violates the
    // "one success per booking" unique index AFTER seats/booking were updated.
    await Payment.collection.insertOne({
      bookingId: new mongoose.Types.ObjectId(b.id), userId: 'x', idempotencyKey: 'planted-key',
      amountInMinorUnits: 1, status: 'SUCCEEDED',
    });
    const res = await pay(t, b.id);
    assert.ok(res.status >= 400);
    assert.equal((await Booking.findById(b.id).lean()).status, 'HELD');
    assert.equal((await seatDoc('A1')).status, 'HELD');
    assert.equal((await seatDoc('A2')).status, 'HELD');
  });
});

describe('My tickets', () => {
  it('TC28 lists only my bookings with movie info and payment reference', async () => {
    const me = await newSession();
    const other = await newSession();
    const b = (await hold(me, [id('A1')]).expect(201)).body.data;
    await pay(me, b.id).expect(200);
    await hold(other, [id('A2')]).expect(201);
    const res = await request(app).get('/api/bookings').set('Authorization', 'Bearer ' + me).expect(200);
    assert.equal(res.body.data.length, 1);
    assert.equal(res.body.data[0].status, 'CONFIRMED');
    assert.equal(res.body.data[0].movie.id, movieId);
    assert.match(res.body.data[0].payment.transactionReference, /^SIM-/);
    await request(app).get('/api/bookings').expect(401);
  });
});

describe('Release and expiration', () => {
  it('TC21 release frees seats; cannot release twice or pay afterwards', async () => {
    const t = await newSession();
    const b = (await hold(t, [id('A1')]).expect(201)).body.data;
    const res = await release(t, b.id).expect(200);
    assert.equal(res.body.data.status, 'RELEASED');
    assert.equal((await seatDoc('A1')).status, 'AVAILABLE');
    await release(t, b.id).expect(409);
    await pay(t, b.id).expect(409);
    await hold(await newSession(), [id('A1')]).expect(201);
  });

  it('TC22 expired seat can be re-held before the cleanup worker runs', async () => {
    const a = await newSession();
    const b = (await hold(a, [id('A1')]).expect(201)).body.data;
    await forceExpire(b.id);
    const seatsRes = await request(app).get(`/api/movies/${movieId}/seats`).expect(200);
    assert.equal(seatsRes.body.data.seats.find((s) => s.seatNumber === 'A1').status, 'AVAILABLE');
    const got = (await hold(await newSession(), [id('A1')]).expect(201)).body.data;
    await pay(a, b.id).expect(410); // old owner can no longer pay
    const view = await request(app).get(`/api/bookings/${b.id}`).set('Authorization', 'Bearer ' + a).expect(200);
    assert.equal(view.body.data.status, 'EXPIRED');
    assert.equal(String((await seatDoc('A1')).bookingId), got.id);
  });

  it('TC23 cleanup releases expired holds and is idempotent', async () => {
    const t = await newSession();
    const b = (await hold(t, [id('A1'), id('A2')]).expect(201)).body.data;
    await forceExpire(b.id);
    assert.deepEqual(await expireStaleHolds(), { seatsReleased: 2, bookingsExpired: 1 });
    assert.deepEqual(await expireStaleHolds(), { seatsReleased: 0, bookingsExpired: 0 });
    assert.equal((await seatDoc('A1')).status, 'AVAILABLE');
    assert.equal((await Booking.findById(b.id).lean()).status, 'EXPIRED');
  });

  it('TC24 stale cleanup never releases a seat re-held by someone else or sold', async () => {
    const a = await newSession();
    const old = (await hold(a, [id('A1')]).expect(201)).body.data;
    await forceExpire(old.id);
    const staleNow = new Date(); // cleanup "decided" at this time...
    const fresh = (await hold(await newSession(), [id('A1')]).expect(201)).body.data;
    const buyer = await newSession();
    const sold = (await hold(buyer, [id('A2')]).expect(201)).body.data;
    await pay(buyer, sold.id).expect(200);
    await expireStaleHolds(staleNow); // ...but runs later
    const a1 = await seatDoc('A1');
    assert.equal(a1.status, 'HELD');
    assert.equal(String(a1.bookingId), fresh.id);
    assert.equal((await seatDoc('A2')).status, 'SOLD');
  });
});

describe('Concurrency', () => {
  it('TC25 100 sessions race for one seat: exactly one wins', async () => {
    const tokens = await Promise.all(Array.from({ length: 100 }, newSession));
    const results = await Promise.all(tokens.map((t) => hold(t, [id('A1')])));
    const statuses = results.map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 201).length, 1, `statuses: ${statuses}`);
    assert.equal(statuses.filter((s) => s === 409).length, 99, `statuses: ${statuses}`);
    assert.equal(await Booking.countDocuments({ seatIds: seats.A1._id, status: 'HELD' }), 1);
  });

  it('TC26 overlapping multi-seat requests never share a seat', async () => {
    const pool = ['E1', 'E2', 'E3', 'E4', 'E5', 'E6'];
    const groups = Array.from({ length: 30 }, (_, i) => [pool[i % 6], pool[(i + 1) % 6], pool[(i + 3) % 6]]);
    const tokens = await Promise.all(groups.map(newSession));
    const results = await Promise.all(groups.map((g, i) => hold(tokens[i], g.map(id))));
    assert.ok(results.every((r) => [201, 409].includes(r.status)), `statuses: ${results.map((r) => r.status)}`);
    const bookings = await Booking.find({ status: 'HELD' }).lean();
    const all = bookings.flatMap((b) => b.seatIds.map(String));
    assert.equal(new Set(all).size, all.length, 'a seat appears in two bookings');
    for (const b of bookings) {
      const held = await Seat.find({ _id: { $in: b.seatIds } }).lean();
      assert.ok(held.every((s) => String(s.bookingId) === String(b._id)));
    }
    // Seats not in any booking must be AVAILABLE (no partial holds left behind).
    const heldCount = await Seat.countDocuments({ status: 'HELD' });
    assert.equal(heldCount, all.length);
  });

  it('TC27 payment racing with expiry ends in a consistent state', async () => {
    for (let round = 0; round < 10; round += 1) {
      const t = await newSession();
      const seatNo = `F${round + 1}`;
      const b = (await hold(t, [id(seatNo)]).expect(201)).body.data;
      const soon = new Date(Date.now() + 15);
      await Booking.updateOne({ _id: b.id }, { $set: { expiresAt: soon } });
      await Seat.updateOne({ _id: id(seatNo) }, { $set: { holdExpiresAt: soon } });
      const sweeps = (async () => {
        for (let i = 0; i < 10; i += 1) {
          await expireStaleHolds();
          await new Promise((r) => setTimeout(r, 3));
        }
      })();
      const [payRes] = await Promise.all([new Promise((r) => setTimeout(r, 12)).then(() => pay(t, b.id)), sweeps]);
      const booking = await Booking.findById(b.id).lean();
      const seat = await seatDoc(seatNo);
      const paid = await Payment.countDocuments({ bookingId: b.id, status: 'SUCCEEDED' });
      if (payRes.status === 200) {
        assert.equal(booking.status, 'CONFIRMED');
        assert.equal(seat.status, 'SOLD');
        assert.equal(paid, 1);
      } else {
        assert.equal(payRes.status, 410);
        assert.notEqual(booking.status, 'CONFIRMED');
        assert.notEqual(seat.status, 'SOLD');
        assert.equal(paid, 0);
      }
    }
  });
});
