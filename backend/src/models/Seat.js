const mongoose = require('mongoose');

const SEAT_STATUS = Object.freeze({ AVAILABLE: 'AVAILABLE', HELD: 'HELD', SOLD: 'SOLD' });

// A seat is a permanent document. Its status changes in place through
// atomic conditional updates; it is never deleted (no TTL index here).
const seatSchema = new mongoose.Schema(
  {
    movieId: { type: mongoose.Schema.Types.ObjectId, ref: 'Movie', required: true },
    seatNumber: { type: String, required: true, trim: true, maxlength: 10 }, // e.g. "A7"
    section: { type: String, required: true, trim: true, maxlength: 50 }, // e.g. "VIP"
    row: { type: String, required: true, maxlength: 5 },
    number: { type: Number, required: true, min: 1 },
    priceInMinorUnits: { type: Number, required: true, min: 0, validate: Number.isInteger },
    status: { type: String, enum: Object.values(SEAT_STATUS), default: SEAT_STATUS.AVAILABLE, required: true },
    // Booking that currently holds (status HELD) or owns (status SOLD) this seat.
    bookingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', default: null },
    // Only meaningful while HELD. Server clock decides expiry.
    holdExpiresAt: { type: Date, default: null },
  },
  { timestamps: true }
);

seatSchema.index({ movieId: 1, seatNumber: 1 }, { unique: true });
seatSchema.index({ movieId: 1, status: 1 });
seatSchema.index({ status: 1, holdExpiresAt: 1 }); // expiration sweep
seatSchema.index({ bookingId: 1 });

module.exports = mongoose.model('Seat', seatSchema);
module.exports.SEAT_STATUS = SEAT_STATUS;
