// Thin wrapper around fetch. Adds the login token, unwraps the JSON
// response envelope, and turns every failure into an ApiError.
const BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';
const TOKEN_KEY = 'auth.token';
const ACTIVE_BOOKING_KEY = 'booking.activeBookingId';

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status; // 0 means the server could not be reached
    this.code = code;
    this.details = details;
  }
}

async function rawRequest(path, { method = 'GET', body, headers = {} } = {}) {
  let res;
  try {
    res = await fetch(BASE_URL + path, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.');
  }
  let json;
  try {
    json = await res.json();
  } catch {
    throw new ApiError(res.status, 'INVALID_RESPONSE', `Unexpected response from server (HTTP ${res.status}).`);
  }
  if (!res.ok || !json || json.success !== true) {
    const e = (json && json.error) || {};
    throw new ApiError(res.status, e.code || 'UNKNOWN', e.message || 'Request failed', e.details);
  }
  return json;
}

const USER_KEY = 'auth.user';

// Logged-in state lives in localStorage so it survives refreshes and is shared by tabs.
export const auth = {
  token: () => localStorage.getItem(TOKEN_KEY),
  user: () => {
    try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch { return null; }
  },
  save: ({ token, user }) => {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  clear: () => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(ACTIVE_BOOKING_KEY);
  },
};

async function authed(path, options = {}) {
  try {
    return await rawRequest(path, { ...options, headers: { ...options.headers, Authorization: `Bearer ${auth.token()}` } });
  } catch (err) {
    if (err.status === 401) {
      auth.clear(); // token missing/expired: send the user back to login
      window.location.assign('/login');
    }
    throw err;
  }
}

export const api = {
  register: (name, email, password) =>
    rawRequest('/auth/register', { method: 'POST', body: { name, email, password } }).then((j) => j.data),
  login: (email, password) => rawRequest('/auth/login', { method: 'POST', body: { email, password } }).then((j) => j.data),
  getMovies: () => rawRequest('/movies').then((j) => j.data),
  getMovie: (id) => rawRequest(`/movies/${id}`).then((j) => j.data),
  getSeats: (movieId) => rawRequest(`/movies/${movieId}/seats`).then((j) => j.data),
  holdSeats: (movieId, seatIds) =>
    authed('/bookings/hold', { method: 'POST', body: { movieId, seatIds } }).then((j) => j.data),
  getMyBookings: () => authed('/bookings').then((j) => j.data),
  getBooking: (id) => authed(`/bookings/${id}`).then((j) => j.data),
  pay: (id, idempotencyKey, simulateOutcome = 'SUCCESS') =>
    authed(`/bookings/${id}/pay`, {
      method: 'POST',
      body: { simulateOutcome },
      headers: { 'Idempotency-Key': idempotencyKey },
    }).then((j) => j.data),
  release: (id) => authed(`/bookings/${id}/release`, { method: 'POST' }).then((j) => j.data),
};

export const activeBooking = {
  get: () => localStorage.getItem(ACTIVE_BOOKING_KEY),
  set: (id) => localStorage.setItem(ACTIVE_BOOKING_KEY, id),
  clear: () => localStorage.removeItem(ACTIVE_BOOKING_KEY),
};

export function formatMoney(minorUnits, currency = 'INR') {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(minorUnits / 100);
}

// Deterministic gradient "poster" per movie (no copyrighted artwork needed).
const POSTER_GRADIENTS = [
  ['#3a0ca3', '#f72585'],
  ['#0f766e', '#facc15'],
  ['#111827', '#dc2626'],
  ['#1d4ed8', '#22d3ee'],
  ['#7c2d12', '#fb923c'],
];
export function posterStyle(movieId = '') {
  const n = [...movieId].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  const [a, b] = POSTER_GRADIENTS[n % POSTER_GRADIENTS.length];
  return { background: `linear-gradient(160deg, ${a}, ${b})` };
}

export const formatShowTime = (d) =>
  new Date(d).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
