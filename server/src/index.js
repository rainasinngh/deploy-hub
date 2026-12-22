import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import config, { assertProductionConfig } from './config.js';
import store from './db/store.js';
import { logger } from './utils/logger.js';
import * as jenkins from './services/jenkins.js';
import * as bitbucket from './services/bitbucket.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';
import healthRoutes from './routes/health.js';
import projectRoutes from './routes/projects.js';
import vmRoutes from './routes/vms.js';
import deploymentRoutes from './routes/deployments.js';
import onboardingRoutes from './routes/onboarding.js';
assertProductionConfig();
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', config.trustProxyHops);
app.use(helmet());
app.use(cors({
  origin: config.corsOrigin,
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-Request-Id', 'X-DeployHub-Callback-Token'],
  maxAge: 600,
}));
app.use((req, res, next) => {
  req.requestId = randomUUID();
  res.setHeader('x-request-id', req.requestId);
  res.setHeader('cache-control', 'no-store');
  next();
});
app.use((req, res, next) => {
  const startedAt = process.hrtime.bigint();
  res.once('finish', () => {
    const status = res.statusCode;
    const fields = {
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      status,
      responseTimeMs: Number(process.hrtime.bigint() - startedAt) / 1e6,
      contentLength: Number(res.getHeader('content-length')) || 0,
    };
    const message = 'http request completed';
    if (status >= 500) logger.error(fields, message);
    else if (status >= 400) logger.warn(fields, message);
    else logger.info(fields, message);
  });
  next();
});

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1200,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: (req) => req.method === 'OPTIONS' || req.path === '/health' || req.path === '/ready',
});
const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: (req) => !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method),
});
app.use('/api', apiLimiter);
app.use('/api/onboard', writeLimiter);
app.use('/api/vms', writeLimiter);
app.use('/api/projects', writeLimiter);
app.use(express.json({ limit: '1mb', strict: true }));

// All application endpoints live under /api.
app.use('/api', healthRoutes);
app.use('/api', projectRoutes);
app.use('/api', vmRoutes);
app.use('/api', deploymentRoutes);
app.use('/api', onboardingRoutes);

app.use(notFound);
app.use(errorHandler);

// Convert malformed or oversized request bodies into the normal JSON error format.
/** Prints the startup banner with the active API mode and listening address. */
const banner = () => {
  /** Reports whether mock data or the live integration mode is active. */
  const mode = (live) => (live ? 'LIVE' : 'mock');
  const modes = {
    setupJenkins: mode(!jenkins.isSetupMock),
    deliveryJenkins: mode(!jenkins.isDeliveryMock),
    bitbucket: mode(!bitbucket.isMock),
    database: store.kind,
  };
  logger.info({ port: config.port, nodeEnv: process.env.NODE_ENV || 'development', integrations: modes }, 'DeployHub API started');
  if (Object.values(modes).includes('mock') || modes.database === 'memory') {
    logger.warn({ integrations: modes }, 'simulated integrations are enabled');
  }
};

const server = app.listen(config.port, banner);
server.requestTimeout = 30_000;
server.headersTimeout = 35_000;
server.keepAliveTimeout = 5_000;

// Stop accepting requests and close the database pool during container shutdown.
async function shutdown(signal) {
  logger.info({ signal }, 'shutdown started');
  server.close(async (error) => {
    try {
      await store.close?.();
      if (error) {
        logger.error({ error: error.message }, 'http server shutdown failed');
        process.exitCode = 1;
      }
    } finally {
      if (!error) logger.info({ signal }, 'shutdown complete');
    }
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('uncaughtException', (error) => {
  logger.error({ errorName: error.name, error: error.message, stack: error.stack }, 'uncaught exception');
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  logger.error({ error: reason instanceof Error ? reason.message : String(reason), ...(reason instanceof Error ? { stack: reason.stack } : {}) }, 'unhandled rejection');
});
