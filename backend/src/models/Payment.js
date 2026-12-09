const mongoose = require('mongoose');

const PAYMENT_STATUS = Object.freeze({ SUCCEEDED: 'SUCCEEDED', FAILED: 'FAILED' });

// One document per payment attempt. The unique idempotencyKey makes a retried
// request return the stored result instead of charging again.
const paymentSchema = new mongoose.Schema(
  {
    bookingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true },
    userId: { type: String, required: true },
    idempotencyKey: { type: String, required: true },
    amountInMinorUnits: { type: Number, required: true, min: 0, validate: Number.isInteger },
    currency: { type: String, default: 'INR' },
    status: { type: String, enum: Object.values(PAYMENT_STATUS), required: true },
    transactionReference: { type: String, default: null },
    failureReason: { type: String, default: null },
  },
  { timestamps: true }
);

paymentSchema.index({ idempotencyKey: 1 }, { unique: true });
// Database-level guarantee: at most ONE successful payment per booking.
paymentSchema.index(
  { bookingId: 1 },
  { unique: true, partialFilterExpression: { status: PAYMENT_STATUS.SUCCEEDED }, name: 'one_success_per_booking' }
);

module.exports = mongoose.model('Payment', paymentSchema);
module.exports.PAYMENT_STATUS = PAYMENT_STATUS;
