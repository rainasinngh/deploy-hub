import { ApiError } from '../utils/ApiError.js';

export function notFound(req, res, next) {
  next(new ApiError(404, `Not found: ${req.method} ${req.originalUrl}`));
}

// Central error handler. Integration failures (Jenkins/Bitbucket
// unreachable, DB down) surface here as 502/500 with a clean JSON body.
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  const status = err.status || (err.name === 'FetchError' ? 502 : 500);
  const payload = { error: err.message || 'Internal Server Error' };
  if (err.details) payload.details = err.details;
  if (status >= 500) {
    console.error(`[error] ${req.method} ${req.originalUrl}:`, err);
  }
  res.status(status).json(payload);
}
