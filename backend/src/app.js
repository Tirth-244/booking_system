const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const config = require('./config/env');
const movieRoutes = require('./routes/movieRoutes');
const bookingRoutes = require('./routes/bookingRoutes');
const authRoutes = require('./routes/authRoutes');
const { notFound, errorHandler } = require('./middleware/errorHandler');

function limiter(limit) {
  if (!config.rateLimitEnabled) return (_req, _res, next) => next();
  return rateLimit({
    windowMs: 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) =>
      res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests. Slow down.' } }),
  });
}

const app = express();

app.disable('x-powered-by');
app.use(helmet());
app.use(
  cors({
    origin: config.corsOrigin,
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
  })
);
app.use(express.json({ limit: '10kb' }));
app.use('/api', limiter(config.rateLimitPerMinute));

app.get('/api/health', async (_req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) throw new Error('not connected');
    await mongoose.connection.db.admin().ping();
    res.json({ success: true, data: { status: 'ok', database: 'up', serverTime: new Date() } });
  } catch {
    res.status(503).json({ success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'Database unavailable' } });
  }
});

const writeLimiter = limiter(config.writeRateLimitPerMinute);
app.use('/api/auth', authRoutes(writeLimiter));
app.use('/api/movies', movieRoutes);
app.use('/api', bookingRoutes(writeLimiter));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
