// Loads and validates environment variables once, so the rest of the code
// reads typed values from `config` instead of touching process.env directly.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });

function int(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Environment variable ${name} must be a non-negative integer`);
  }
  return value;
}

const nodeEnv = process.env.NODE_ENV || 'development';
const isTest = nodeEnv === 'test';

const config = {
  nodeEnv,
  isTest,
  port: int('PORT', 5080),
  mongoUri: process.env.MONGODB_URI,
  // Same cluster, but tests always use a separate "<name>_test" database,
  // so running tests can never wipe the real data.
  dbName: (process.env.MONGODB_DB_NAME || 'movie_booking') + (isTest ? '_test' : ''),
  authSecret: process.env.AUTH_SECRET,
  authTokenTtlHours: int('AUTH_TOKEN_TTL_HOURS', 24),
  corsOrigin: (process.env.CORS_ORIGIN || 'http://localhost:5173').split(',').map((s) => s.trim()),
  holdDurationSeconds: int('HOLD_DURATION_SECONDS', 300),
  maxSeatsPerBooking: int('MAX_SEATS_PER_BOOKING', 6),
  expirySweepIntervalMs: int('EXPIRY_SWEEP_INTERVAL_MS', 10000),
  rateLimitEnabled: process.env.RATE_LIMIT_ENABLED !== 'false' && !isTest,
  rateLimitPerMinute: int('RATE_LIMIT_PER_MINUTE', 300),
  writeRateLimitPerMinute: int('WRITE_RATE_LIMIT_PER_MINUTE', 30),
};

if (!config.mongoUri) {
  throw new Error('MONGODB_URI is required');
}
if (!config.authSecret || config.authSecret.length < 32) {
  throw new Error('AUTH_SECRET is required and must be at least 32 characters');
}

module.exports = config;
