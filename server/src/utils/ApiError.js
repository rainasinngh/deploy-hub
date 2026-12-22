// Small typed error so routes can signal HTTP status codes cleanly.
export class ApiError extends Error {

  /** Creates an API error carrying an HTTP status and optional structured details. */
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/** Creates a 400 API error for invalid client input. */
export const badRequest = (msg, details) => new ApiError(400, msg, details);

/** Creates a 404 API error when a requested record does not exist. */
export const notFoundError = (msg) => new ApiError(404, msg);

/** Creates a 503 API error when a required integration is unavailable. */
export const unavailableError = (msg) => new ApiError(503, msg);
