const crypto = require('crypto');
const { promisify } = require('util');
const User = require('../models/User');
const AppError = require('../utils/AppError');
const { createAuthToken } = require('../middleware/authMiddleware');

const scrypt = promisify(crypto.scrypt);

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [saltHex, hashHex] = stored.split(':');
  const hash = await scrypt(password, Buffer.from(saltHex, 'hex'), 64);
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}

const toUserDTO = (u) => ({ id: String(u._id), name: u.name, email: u.email });

async function register({ name, email, password }) {
  try {
    const user = await User.create({ name, email, passwordHash: await hashPassword(password) });
    return { token: createAuthToken(String(user._id)), user: toUserDTO(user) };
  } catch (err) {
    if (err.code === 11000) throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
    throw err;
  }
}

async function login({ email, password }) {
  const user = await User.findOne({ email }).lean();
  // Same message for unknown email and wrong password (no account enumeration).
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password');
  }
  return { token: createAuthToken(String(user._id)), user: toUserDTO(user) };
}

async function getMe(userId) {
  const user = await User.findById(userId).lean();
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Please log in to continue');
  return toUserDTO(user);
}

module.exports = { register, login, getMe, hashPassword };
