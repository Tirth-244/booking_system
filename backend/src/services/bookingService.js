const mongoose = require('mongoose');
const config = require('../config/env');
const Movie = require('../models/Movie');
const Seat = require('../models/Seat');
const Booking = require('../models/Booking');
const Payment = require('../models/Payment');
const AppError = require('../utils/AppError');
const { runInTransaction } = require('../utils/transaction');

const { SEAT_STATUS } = Seat;
const { BOOKING_STATUS } = Booking;

// ---------- helpers ----------

// What the client should see. A HELD booking past its expiry is reported as
// EXPIRED even if the background sweep has not run yet.
function effectiveBookingStatus(booking, now = new Date()) {
  if (booking.status === BOOKING_STATUS.HELD && booking.expiresAt <= now) return BOOKING_STATUS.EXPIRED;
  return booking.status;
}

function toBookingDTO(booking, payment = null, now = new Date()) {
  return {
    id: String(booking._id),
    movieId: String(booking.movieId),
    seatIds: booking.seatIds.map(String),
    seatNumbers: booking.seatNumbers,
    totalAmountInMinorUnits: booking.totalAmountInMinorUnits,
    currency: booking.currency,
    status: effectiveBookingStatus(booking, now),
    expiresAt: booking.expiresAt,
    confirmedAt: booking.confirmedAt,
    serverTime: now, // lets the client correct for clock skew in the countdown
    payment: payment
      ? {
          id: String(payment._id),
          status: payment.status,
          amountInMinorUnits: payment.amountInMinorUnits,
          transactionReference: payment.transactionReference,
        }
      : null,
  };
}

// Seats matching this filter can be taken by a new hold: free seats, or seats
// whose hold already expired (so expiry works even if the sweep is late).
function reservableFilter(now) {
  return {
    $or: [
      { status: SEAT_STATUS.AVAILABLE },
      { status: SEAT_STATUS.HELD, holdExpiresAt: { $lte: now } },
    ],
  };
}

async function getOwnedBooking(bookingId, userId) {
  const booking = await Booking.findById(bookingId).lean();
  if (!booking) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  // Same 404-vs-403 choice either way leaks existence; 403 is clearer for the demo.
  if (booking.userId !== userId) throw new AppError(403, 'FORBIDDEN', 'This booking belongs to another customer');
  return booking;
}

// ---------- queries ----------

async function listMovies() {
  return Movie.find().sort({ eventDate: 1 }).lean();
}

async function getMovie(movieId) {
  const movie = await Movie.findById(movieId).lean();
  if (!movie) throw new AppError(404, 'CONCERT_NOT_FOUND', 'Movie not found');
  return movie;
}

async function getSeats(movieId) {
  await getMovie(movieId);
  const now = new Date();
  const seats = await Seat.find({ movieId })
    .select('seatNumber section row number priceInMinorUnits status holdExpiresAt')
    .sort({ row: 1, number: 1 })
    .lean();
  // Never expose who holds a seat; only its public status.
  return seats.map((s) => ({
    id: String(s._id),
    seatNumber: s.seatNumber,
    section: s.section,
    row: s.row,
    number: s.number,
    priceInMinorUnits: s.priceInMinorUnits,
    status: s.status === SEAT_STATUS.HELD && s.holdExpiresAt <= now ? SEAT_STATUS.AVAILABLE : s.status,
  }));
}

async function getBooking(bookingId, userId) {
  const booking = await getOwnedBooking(bookingId, userId);
  const payment =
    booking.status === BOOKING_STATUS.CONFIRMED
      ? await Payment.findOne({ bookingId: booking._id, status: 'SUCCEEDED' }).lean()
      : null;
  return toBookingDTO(booking, payment);
}

/**
 * "My Tickets": the logged-in customer's bookings, newest first, with movie
 * details and (for confirmed ones) the payment reference.
 */
async function listMyBookings(userId) {
  const bookings = await Booking.find({ userId }).sort({ createdAt: -1 }).limit(50).lean();
  const movieIds = [...new Set(bookings.map((b) => String(b.movieId)))];
  const [movies, payments] = await Promise.all([
    Movie.find({ _id: { $in: movieIds } }).select('name venue eventDate genre language').lean(),
    Payment.find({ bookingId: { $in: bookings.map((b) => b._id) }, status: 'SUCCEEDED' }).lean(),
  ]);
  const movieById = new Map(movies.map((m) => [String(m._id), m]));
  const paymentByBooking = new Map(payments.map((p) => [String(p.bookingId), p]));
  const now = new Date();
  return bookings.map((b) => {
    const m = movieById.get(String(b.movieId));
    return {
      ...toBookingDTO(b, paymentByBooking.get(String(b._id)) || null, now),
      movie: m ? { id: String(m._id), name: m.name, venue: m.venue, eventDate: m.eventDate, genre: m.genre, language: m.language } : null,
    };
  });
}

// ---------- commands ----------

/**
 * Atomically holds ALL requested seats for one customer, or none of them.
 */
async function holdSeats({ movieId, seatIds, userId }) {
  await getMovie(movieId);
  const ids = seatIds.map((id) => new mongoose.Types.ObjectId(id));

  return runInTransaction(async (session) => {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + config.holdDurationSeconds * 1000);
    const bookingId = new mongoose.Types.ObjectId();

    // Business rule: one active hold per customer (limits seat hoarding).
    const active = await Booking.findOne({ userId, status: BOOKING_STATUS.HELD, expiresAt: { $gt: now } })
      .select('_id')
      .session(session)
      .lean();
    if (active) {
      throw new AppError(409, 'ACTIVE_HOLD_EXISTS', 'You already have an active hold. Pay for it or release it first.', {
        bookingId: String(active._id),
      });
    }

    // Fail-fast optimisation (NOT the safety mechanism): read the latest
    // committed state outside the snapshot. If a competing request already
    // won, answer 409 now instead of writing and causing more write conflicts.
    const taken = await Seat.find({
      _id: { $in: ids },
      $or: [{ status: SEAT_STATUS.SOLD }, { status: SEAT_STATUS.HELD, holdExpiresAt: { $gt: now } }],
    })
      .select('seatNumber')
      .lean();
    if (taken.length) {
      const seatNumbers = taken.map((s) => s.seatNumber).sort();
      throw new AppError(409, 'SEATS_UNAVAILABLE', `Seat(s) no longer available: ${seatNumbers.join(', ')}`, {
        seatNumbers,
      });
    }

    // THE critical step: a single conditional write. The filter re-checks
    // availability inside the database, so two requests can never both win.
    const result = await Seat.updateMany(
      { _id: { $in: ids }, movieId, ...reservableFilter(now) },
      { $set: { status: SEAT_STATUS.HELD, bookingId, holdExpiresAt: expiresAt } },
      { session }
    );

    // Snapshot read inside the transaction (sees our own writes).
    const seats = await Seat.find({ _id: { $in: ids } }).session(session).lean();

    if (result.modifiedCount !== ids.length) {
      // Throwing aborts the transaction, so the seats we did grab are rolled back.
      const found = new Set(seats.filter((s) => String(s.movieId) === String(movieId)).map((s) => String(s._id)));
      const missing = seatIds.filter((id) => !found.has(id));
      if (missing.length) {
        throw new AppError(404, 'SEAT_NOT_FOUND', 'One or more seats do not exist for this movie', { seatIds: missing });
      }
      const unavailable = seats.filter((s) => String(s.bookingId) !== String(bookingId)).map((s) => s.seatNumber);
      throw new AppError(409, 'SEATS_UNAVAILABLE', `Seat(s) no longer available: ${unavailable.join(', ')}`, {
        seatNumbers: unavailable,
      });
    }

    // Price is always computed on the server from the seat documents.
    const total = seats.reduce((sum, s) => sum + s.priceInMinorUnits, 0);
    const movie = await Movie.findById(movieId).select('currency').session(session).lean();

    const [booking] = await Booking.create(
      [
        {
          _id: bookingId,
          movieId,
          userId,
          seatIds: ids,
          seatNumbers: seats.map((s) => s.seatNumber).sort(),
          totalAmountInMinorUnits: total,
          currency: movie.currency,
          status: BOOKING_STATUS.HELD,
          expiresAt,
        },
      ],
      { session }
    );
    return toBookingDTO(booking.toObject(), null, now);
  });
}

/**
 * Releases the caller's own active hold. Seats return to AVAILABLE.
 */
async function releaseHold({ bookingId, userId }) {
  await getOwnedBooking(bookingId, userId);

  return runInTransaction(async (session) => {
    const now = new Date();
    const booking = await Booking.findOneAndUpdate(
      { _id: bookingId, userId, status: BOOKING_STATUS.HELD },
      { $set: { status: BOOKING_STATUS.RELEASED } },
      { session, returnDocument: 'after', lean: true }
    );
    if (!booking) {
      throw new AppError(409, 'BOOKING_NOT_ACTIVE', 'Only an active (unpaid) hold can be released');
    }
    // Only touch seats still held by THIS booking (never a re-held or sold seat).
    await Seat.updateMany(
      { _id: { $in: booking.seatIds }, bookingId: booking._id, status: SEAT_STATUS.HELD },
      { $set: { status: SEAT_STATUS.AVAILABLE, bookingId: null, holdExpiresAt: null } },
      { session }
    );
    return toBookingDTO(booking, null, now);
  });
}

/**
 * Background cleanup. Safe to run any number of times, from any number of
 * server instances: each update re-checks "still HELD and expired" atomically,
 * so it can never release a seat that was sold or re-held by someone else.
 */
async function expireStaleHolds(now = new Date()) {
  const seats = await Seat.updateMany(
    { status: SEAT_STATUS.HELD, holdExpiresAt: { $lte: now } },
    { $set: { status: SEAT_STATUS.AVAILABLE, bookingId: null, holdExpiresAt: null } }
  );
  const bookings = await Booking.updateMany(
    { status: BOOKING_STATUS.HELD, expiresAt: { $lte: now } },
    { $set: { status: BOOKING_STATUS.EXPIRED } }
  );
  return { seatsReleased: seats.modifiedCount, bookingsExpired: bookings.modifiedCount };
}

module.exports = {
  listMovies,
  getMovie,
  getSeats,
  getBooking,
  listMyBookings,
  holdSeats,
  releaseHold,
  expireStaleHolds,
  toBookingDTO,
  getOwnedBooking,
};
