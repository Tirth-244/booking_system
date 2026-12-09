const crypto = require('crypto');
const config = require('../config/env');
const AppError = require('../utils/AppError');

// Stateless signed token: "<userId>.<expiresAtSeconds>.<HMAC-SHA256>".
// Sent as "Authorization: Bearer <token>" (not a cookie, so no CSRF risk).
// The server verifies it without a DB lookup; it cannot be forged without
// AUTH_SECRET, and it stops working after AUTH_TOKEN_TTL_HOURS.
const TOKEN_PATTERN = /^([a-f0-9]{24})\.(\d{1,12})\.([a-f0-9]{64})$/;

function sign(payload) {
  return crypto.createHmac('sha256', config.authSecret).update(payload).digest('hex');
}

function createAuthToken(userId) {
  const exp = Math.floor(Date.now() / 1000) + config.authTokenTtlHours * 3600;
  const payload = `${userId}.${exp}`;
  return `${payload}.${sign(payload)}`;
}

function verifyAuthToken(token) {
  const match = typeof token === 'string' ? TOKEN_PATTERN.exec(token) : null;
  if (!match) return null;
  const [, userId, exp, signature] = match;
  const expected = Buffer.from(sign(`${userId}.${exp}`), 'hex');
  if (!crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return null;
  if (Number(exp) * 1000 <= Date.now()) return null;
  return userId;
}

function requireAuth(req, _res, next) {
  const header = req.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const userId = verifyAuthToken(token);
  if (!userId) return next(new AppError(401, 'UNAUTHENTICATED', 'Please log in to continue'));
  req.userId = userId;
  next();
}

module.exports = { createAuthToken, verifyAuthToken, requireAuth };
