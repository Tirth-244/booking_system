const crypto = require('crypto');
const Seat = require('../models/Seat');
const Booking = require('../models/Booking');
const Payment = require('../models/Payment');
const AppError = require('../utils/AppError');
const { runInTransaction } = require('../utils/transaction');
const { toBookingDTO, getOwnedBooking } = require('./bookingService');

const { SEAT_STATUS } = Seat;
const { BOOKING_STATUS } = Booking;
const { PAYMENT_STATUS } = Payment;

/**
 * Returns the stored result for an idempotency key that was already used.
 * Same key + same booking + same customer => same answer, no new charge.
 */
async function replay(payment, bookingId, userId) {
  if (payment.userId !== userId || String(payment.bookingId) !== String(bookingId)) {
    throw new AppError(409, 'IDEMPOTENCY_KEY_CONFLICT', 'This idempotency key was already used for a different request');
  }
  if (payment.status === PAYMENT_STATUS.FAILED) {
    throw new AppError(402, 'PAYMENT_FAILED', payment.failureReason || 'Payment failed', { replayed: true });
  }
  const booking = await Booking.findById(bookingId).lean();
  return { booking: toBookingDTO(booking, payment), replayed: true };
}

/**
 * SIMULATED payment. There is no external gateway: "charging" is recording a
 * SUCCEEDED Payment row in the same transaction that marks the seats SOLD and
 * the booking CONFIRMED. Either all three happen, or none do.
 *
 * simulateOutcome: 'SUCCESS' (default) or 'FAIL' (demo a declined card).
 */
async function payForBooking({ bookingId, userId, idempotencyKey, simulateOutcome = 'SUCCESS' }) {
  // 1. Idempotent replay: has this exact request been processed already?
  const previous = await Payment.findOne({ idempotencyKey }).lean();
  if (previous) return replay(previous, bookingId, userId);

  try {
    return await attemptPayment({ bookingId, userId, idempotencyKey, simulateOutcome });
  } catch (err) {
    if (err instanceof AppError && err.code === 'PAYMENT_FAILED') throw err;
    // A concurrent request with the SAME key may have finished while we were
    // working (e.g. a double click). Answer with its stored result.
    const byKey = await Payment.findOne({ idempotencyKey }).lean();
    if (byKey) return replay(byKey, bookingId, userId);
    throw err;
  }
}

async function attemptPayment({ bookingId, userId, idempotencyKey, simulateOutcome }) {
  // 2. Ownership and state checks (fast rejections; the transaction re-checks).
  const booking = await getOwnedBooking(bookingId, userId);
  const now = new Date();
  if (booking.status === BOOKING_STATUS.CONFIRMED) {
    throw new AppError(409, 'BOOKING_ALREADY_PAID', 'This booking is already paid');
  }
  if (booking.status === BOOKING_STATUS.RELEASED) {
    throw new AppError(409, 'BOOKING_NOT_PAYABLE', 'This hold was released');
  }
  if (booking.status === BOOKING_STATUS.EXPIRED || booking.expiresAt <= now) {
    throw new AppError(410, 'HOLD_EXPIRED', 'Your hold has expired. You were not charged.');
  }

  const amountInMinorUnits = booking.totalAmountInMinorUnits; // server-side amount only
  const base = { bookingId: booking._id, userId, idempotencyKey, amountInMinorUnits, currency: booking.currency };

  // 3a. Simulated decline: record it, keep the hold until it expires (user may retry).
  if (simulateOutcome === 'FAIL') {
    try {
      await Payment.create({ ...base, status: PAYMENT_STATUS.FAILED, failureReason: 'Simulated card decline' });
    } catch (err) {
      if (err.code === 11000) return replay(await Payment.findOne({ idempotencyKey }).lean(), bookingId, userId);
      throw err;
    }
    throw new AppError(402, 'PAYMENT_FAILED', 'Simulated card decline. Your seats are still held; you can retry.');
  }

  // 3b. Success path: one transaction for payment + booking + seats.
  try {
    const payment = await runInTransaction(async (session) => {
      const txNow = new Date();

      const confirmed = await Booking.updateOne(
        { _id: booking._id, userId, status: BOOKING_STATUS.HELD, expiresAt: { $gt: txNow } },
        { $set: { status: BOOKING_STATUS.CONFIRMED, confirmedAt: txNow } },
        { session }
      );
      if (confirmed.modifiedCount !== 1) {
        throw new AppError(410, 'HOLD_EXPIRED', 'Your hold has expired. You were not charged.');
      }

      // Every seat must still be held by THIS booking and not expired.
      const sold = await Seat.updateMany(
        {
          _id: { $in: booking.seatIds },
          bookingId: booking._id,
          status: SEAT_STATUS.HELD,
          holdExpiresAt: { $gt: txNow },
        },
        { $set: { status: SEAT_STATUS.SOLD, holdExpiresAt: null } },
        { session }
      );
      if (sold.modifiedCount !== booking.seatIds.length) {
        throw new AppError(410, 'HOLD_EXPIRED', 'Some seats are no longer held for you. You were not charged.');
      }

      const [created] = await Payment.create(
        [{ ...base, status: PAYMENT_STATUS.SUCCEEDED, transactionReference: `SIM-${crypto.randomUUID()}` }],
        { session }
      );
      return created;
    });

    const updated = await Booking.findById(booking._id).lean();
    return { booking: toBookingDTO(updated, payment), replayed: false };
  } catch (err) {
    // A concurrent request with a DIFFERENT key may have paid first.
    const fresh = await Booking.findById(booking._id).select('status').lean();
    if (fresh && fresh.status === BOOKING_STATUS.CONFIRMED) {
      throw new AppError(409, 'BOOKING_ALREADY_PAID', 'This booking is already paid');
    }
    throw err;
  }
}

module.exports = { payForBooking };
