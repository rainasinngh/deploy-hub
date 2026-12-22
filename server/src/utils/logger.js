const SERVICE = 'deployhub-api';

/** Writes a structured JSON log record to container stdout. */
function write(level, fields, message) {
  const record = {
    timestamp: new Date().toISOString(),
    level,
    service: SERVICE,
    ...fields,
    ...(message ? { message } : {}),
  };
  process.stdout.write(`${JSON.stringify(record)}\n`);
}
export const logger = {
  info: (fields, message) => write('info', fields, message),
  warn: (fields, message) => write('warn', fields, message),
  error: (fields, message) => write('error', fields, message),
};
