const config = require('../config/env');
const { expireStaleHolds } = require('../services/bookingService');

// Periodic cleanup of expired holds. This is housekeeping, not the source of
// correctness: new hold requests already treat expired holds as available and
// payments refuse expired holds, even if this worker is late or stopped.
// Expiry times live in MongoDB, so a server restart loses nothing; the first
// sweep runs immediately at startup.
function startExpirationWorker() {
  let running = false;
  const sweep = async () => {
    if (running) return; // avoid overlapping sweeps in this process
    running = true;
    try {
      const { seatsReleased, bookingsExpired } = await expireStaleHolds();
      if (seatsReleased || bookingsExpired) {
        console.log(`[expiry] released ${seatsReleased} seat(s), expired ${bookingsExpired} booking(s)`);
      }
    } catch (err) {
      console.error('[expiry] sweep failed:', err.message);
    } finally {
      running = false;
    }
  };
  sweep();
  const timer = setInterval(sweep, config.expirySweepIntervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

module.exports = { startExpirationWorker };
