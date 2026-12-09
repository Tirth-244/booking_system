const bookingService = require('../services/bookingService');
const paymentService = require('../services/paymentService');

async function holdSeats(req, res) {
  const booking = await bookingService.holdSeats({ ...req.body, userId: req.userId });
  res.status(201).json({ success: true, data: booking });
}

async function listMyBookings(req, res) {
  const bookings = await bookingService.listMyBookings(req.userId);
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: bookings });
}

async function getBooking(req, res) {
  const booking = await bookingService.getBooking(req.params.bookingId, req.userId);
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: booking });
}

async function payForBooking(req, res) {
  const result = await paymentService.payForBooking({
    bookingId: req.params.bookingId,
    userId: req.userId,
    idempotencyKey: req.idempotencyKey,
    simulateOutcome: req.body.simulateOutcome,
  });
  res.status(200).json({ success: true, data: result.booking, replayed: result.replayed });
}

async function releaseHold(req, res) {
  const booking = await bookingService.releaseHold({ bookingId: req.params.bookingId, userId: req.userId });
  res.json({ success: true, data: booking });
}

module.exports = { listMyBookings, holdSeats, getBooking, payForBooking, releaseHold };
