const config = require('../config/env');
const AppError = require('../utils/AppError');

// Strict 24-hex check. Only plain strings pass, so objects like {"$gt": ""}
// (NoSQL operator injection) are rejected before they reach a query.
const OBJECT_ID = /^[a-f0-9]{24}$/i;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,100}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

const isObjectId = (v) => typeof v === 'string' && OBJECT_ID.test(v);
const bad = (message, details) => new AppError(400, 'VALIDATION_ERROR', message, details);

function onlyAllowedKeys(body, allowed) {
  if (body === undefined) return {};
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw bad('Request body must be a JSON object');
  const extra = Object.keys(body).filter((k) => !allowed.includes(k));
  if (extra.length) throw bad(`Unknown field(s): ${extra.join(', ')}`);
  return body;
}

const objectIdParam = (name) => (req, _res, next) => {
  if (!isObjectId(req.params[name])) return next(bad(`Invalid ${name}`));
  next();
};

function holdBody(req, _res, next) {
  const body = onlyAllowedKeys(req.body, ['movieId', 'seatIds']);
  const { movieId, seatIds } = body;
  if (!isObjectId(movieId)) return next(bad('movieId must be a valid id'));
  if (!Array.isArray(seatIds) || seatIds.length === 0) return next(bad('seatIds must be a non-empty array'));
  if (seatIds.length > config.maxSeatsPerBooking) {
    return next(bad(`You can hold at most ${config.maxSeatsPerBooking} seats per booking`));
  }
  if (!seatIds.every(isObjectId)) return next(bad('Every seatId must be a valid id'));
  const normalised = seatIds.map((id) => id.toLowerCase());
  if (new Set(normalised).size !== normalised.length) return next(bad('seatIds must not contain duplicates'));
  req.body = { movieId: movieId.toLowerCase(), seatIds: normalised };
  next();
}

function payRequest(req, _res, next) {
  const body = onlyAllowedKeys(req.body, ['simulateOutcome']);
  const outcome = body.simulateOutcome ?? 'SUCCESS';
  if (!['SUCCESS', 'FAIL'].includes(outcome)) return next(bad("simulateOutcome must be 'SUCCESS' or 'FAIL'"));
  const key = req.get('Idempotency-Key');
  if (!key || !IDEMPOTENCY_KEY.test(key)) {
    return next(bad('Idempotency-Key header is required (8-100 chars: letters, digits, - or _)'));
  }
  req.body = { simulateOutcome: outcome };
  req.idempotencyKey = key;
  next();
}

function credentials(body) {
  const { email, password } = body;
  if (typeof email !== 'string' || !EMAIL.test(email.trim())) throw bad('A valid email is required');
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw bad('Password must be 8-128 characters');
  }
  return { email: email.trim().toLowerCase(), password };
}

function registerBody(req, _res, next) {
  const body = onlyAllowedKeys(req.body, ['name', 'email', 'password']);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 80) return next(bad('Name must be 2-80 characters'));
  req.body = { name, ...credentials(body) };
  next();
}

function loginBody(req, _res, next) {
  req.body = credentials(onlyAllowedKeys(req.body, ['email', 'password']));
  next();
}

function emptyBody(req, _res, next) {
  onlyAllowedKeys(req.body, []);
  next();
}

module.exports = { objectIdParam, holdBody, payRequest, emptyBody, registerBody, loginBody, isObjectId };
