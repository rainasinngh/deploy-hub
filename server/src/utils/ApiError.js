// Small typed error so routes can signal HTTP status codes cleanly.
export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const badRequest = (msg, details) => new ApiError(400, msg, details);
export const notFoundError = (msg) => new ApiError(404, msg);
export const unavailableError = (msg) => new ApiError(503, msg);
