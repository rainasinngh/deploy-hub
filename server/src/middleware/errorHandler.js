import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';

/** Converts unmatched API routes into a standard 404 error. */
export function notFound(req, res, next) {
  next(new ApiError(404, `Not found: ${req.method} ${req.path}`));
}

// Central error handler. Integration failures (Jenkins/Bitbucket
// unreachable, DB down) surface here as 502/500 with a clean JSON body.
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  const status = Number.isInteger(err.status) ? err.status : (err.name === 'FetchError' ? 502 : 500);
  const isInternal = status >= 500;
  const publicMessage = err.type === 'entity.too.large'
    ? 'Request body is too large'
    : err.type === 'entity.parse.failed'
      ? 'Request body must contain valid JSON'
      : isInternal && process.env.NODE_ENV === 'production'
        ? 'Internal Server Error'
        : err.message || 'Internal Server Error';
  const payload = { error: publicMessage, requestId: req.requestId };
  if (!isInternal && err.details) payload.details = err.details;
  const fields = {
    requestId: req.requestId,
    method: req.method,
    path: req.path,
    status,
    errorName: err.name || 'Error',
    error: err.message || 'Internal Server Error',
    ...(req.path?.startsWith('/api/onboard/') ? {
      onboarding: {
        stack: req.body?.stack,
        deployMode: req.body?.deployMode,
        operation: req.body?.operation,
        environments: Array.isArray(req.body?.environments)
          ? req.body.environments.map((environment) => ({
              name: environment?.name,
              vmSetup: environment?.vmSetup,
              webPort: environment?.webPort,
              phpPort: environment?.phpPort,
            }))
          : [],
      },
    } : {}),
    ...(status >= 500 && err.stack ? { stack: err.stack } : {}),
  };
  if (status >= 500) logger.error({ ...fields, stack: err.stack }, 'request failed');
  else if (status >= 400) logger.warn(fields, 'request rejected');
  res.status(status).json(payload);
}
