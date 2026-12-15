import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import { randomUUID } from 'node:crypto';
import config from './config.js';
import store from './db/store.js';
import * as jenkins from './services/jenkins.js';
import * as bitbucket from './services/bitbucket.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';
import healthRoutes from './routes/health.js';
import projectRoutes from './routes/projects.js';
import vmRoutes from './routes/vms.js';
import deploymentRoutes from './routes/deployments.js';
import onboardingRoutes from './routes/onboarding.js';

const app = express();

app.use(cors({ origin: config.corsOrigin }));
app.use((req, res, next) => {
  const suppliedId = req.get('x-request-id');
  req.requestId = suppliedId && /^[A-Za-z0-9._-]{1,80}$/.test(suppliedId) ? suppliedId : randomUUID();
  res.setHeader('x-request-id', req.requestId);
  next();
});
morgan.token('request-id', (req) => req.requestId || '-');
morgan.token('request-path', (req) => req.path || '-');
app.use(morgan(':date[iso] :request-id :method :request-path :status :response-time ms bytes=:res[content-length]'));
app.use(express.json({ limit: '1mb' }));

// All application endpoints live under /api.
app.use('/api', healthRoutes);
app.use('/api', projectRoutes);
app.use('/api', vmRoutes);
app.use('/api', deploymentRoutes);
app.use('/api', onboardingRoutes);

app.use(notFound);
app.use(errorHandler);

const banner = () => {
  const mode = (live) => (live ? 'LIVE' : 'mock');
  console.log('');
  console.log('  DeployHub API');
  console.log(`  ├─ Listening   http://localhost:${config.port}`);
  console.log(`  ├─ Setup Jenkins   ${mode(!jenkins.isSetupMock)}${config.jenkins.setup.url ? ` (${config.jenkins.setup.url})` : ''}`);
  console.log(`  ├─ Delivery Jenkins ${mode(!jenkins.isDeliveryMock)}${config.jenkins.delivery.url ? ` (${config.jenkins.delivery.url})` : ''}`);
  console.log(`  ├─ Bitbucket   ${mode(!bitbucket.isMock)}${config.bitbucket.url ? ` (${config.bitbucket.url})` : ''}`);
  console.log(`  └─ Database    ${store.kind}`);
  console.log('');
  if (jenkins.isSetupMock || jenkins.isDeliveryMock || bitbucket.isMock || config.mock.database) {
    console.log('  Running with simulated integrations where credentials are absent.');
    console.log('  Set values in server/.env to switch any integration to live.');
    console.log('');
  }
};

app.listen(config.port, banner);
