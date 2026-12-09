const express = require('express');
const controller = require('../controllers/bookingController');
const { requireAuth } = require('../middleware/authMiddleware');
const { objectIdParam, holdBody, payRequest, emptyBody } = require('../middleware/validate');

// `writeLimiter` is a stricter rate limit for state-changing requests.
module.exports = function bookingRoutes(writeLimiter) {
  const router = express.Router();

  router.get('/bookings', requireAuth, controller.listMyBookings);
  router.post('/bookings/hold', writeLimiter, requireAuth, holdBody, controller.holdSeats);
  router.get('/bookings/:bookingId', requireAuth, objectIdParam('bookingId'), controller.getBooking);
  router.post(
    '/bookings/:bookingId/pay',
    writeLimiter,
    requireAuth,
    objectIdParam('bookingId'),
    payRequest,
    controller.payForBooking
  );
  router.post(
    '/bookings/:bookingId/release',
    writeLimiter,
    requireAuth,
    objectIdParam('bookingId'),
    emptyBody,
    controller.releaseHold
  );

  return router;
};
