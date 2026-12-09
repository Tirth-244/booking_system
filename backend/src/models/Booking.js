const mongoose = require('mongoose');

// HELD -> CONFIRMED (paid) | RELEASED (user cancelled) | EXPIRED (timed out)
const BOOKING_STATUS = Object.freeze({
  HELD: 'HELD',
  CONFIRMED: 'CONFIRMED',
  RELEASED: 'RELEASED',
  EXPIRED: 'EXPIRED',
});

const bookingSchema = new mongoose.Schema(
  {
    movieId: { type: mongoose.Schema.Types.ObjectId, ref: 'Movie', required: true },
    // Logged-in customer who owns this booking (User._id as a hex string).
    userId: { type: String, required: true, match: /^[a-f0-9]{24}$/ },
    seatIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Seat' }],
      validate: (v) => Array.isArray(v) && v.length > 0,
    },
    seatNumbers: { type: [String], default: [] }, // denormalised for display
    totalAmountInMinorUnits: { type: Number, required: true, min: 0, validate: Number.isInteger },
    currency: { type: String, default: 'INR' },
    status: { type: String, enum: Object.values(BOOKING_STATUS), default: BOOKING_STATUS.HELD, required: true },
    expiresAt: { type: Date, required: true },
    confirmedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

bookingSchema.index({ userId: 1, status: 1 });
bookingSchema.index({ status: 1, expiresAt: 1 }); // expiration sweep

module.exports = mongoose.model('Booking', bookingSchema);
module.exports.BOOKING_STATUS = BOOKING_STATUS;
