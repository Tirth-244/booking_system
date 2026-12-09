const AppError = require('../utils/AppError');

function notFound(req, _res, next) {
  next(new AppError(404, 'NOT_FOUND', `Route ${req.method} ${req.path} not found`));
}

// Single place that turns any error into the standard JSON error shape.
// Never leaks stack traces, connection strings or raw database errors.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Something went wrong. Please try again.';
  let details;

  if (err instanceof AppError) {
    ({ status, code, message, details } = err);
  } else if (err.type === 'entity.parse.failed') {
    status = 400; code = 'INVALID_JSON'; message = 'Request body is not valid JSON';
  } else if (err.type === 'entity.too.large') {
    status = 413; code = 'PAYLOAD_TOO_LARGE'; message = 'Request body is too large';
  } else if (err.code === 11000) {
    status = 409; code = 'CONFLICT'; message = 'Conflicting request. Please refresh and retry.';
  } else if (err.name === 'CastError' || err.name === 'ValidationError') {
    status = 400; code = 'VALIDATION_ERROR'; message = 'Invalid input';
  } else if (
    ['MongoServerSelectionError', 'MongoNetworkError', 'MongoNotConnectedError'].includes(err.name) ||
    /buffering timed out|not connected|Client must be connected/i.test(err.message || '') ||
    (typeof err.hasErrorLabel === 'function' && err.hasErrorLabel('TransientTransactionError'))
  ) {
    status = 503; code = 'SERVICE_UNAVAILABLE'; message = 'Service temporarily unavailable. Please retry.';
  }

  if (status >= 500) console.error(`[${req.method} ${req.originalUrl}]`, err);

  res.status(status).json({ success: false, error: { code, message, ...(details ? { details } : {}) } });
}

module.exports = { notFound, errorHandler };
