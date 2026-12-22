import { Router } from 'express';
import config from '../config.js';
import store from '../db/store.js';
import * as jenkins from '../services/jenkins.js';
import * as bitbucket from '../services/bitbucket.js';
const router = Router();

router.get('/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// Readiness fails when the persistent store cannot serve application requests.
router.get('/ready', async (req, res) => {
  try {
    await store.health();
    res.json({ status: 'ready' });
  } catch {
    res.status(503).json({ status: 'not-ready', requestId: req.requestId });
  }
});

// Powers the Settings screen — reports which integrations are live vs
// simulated, without ever exposing tokens.
router.get('/config', (req, res) => {
  res.json({
    integrations: {
      setupJenkins: {
        mode: jenkins.isSetupMock ? 'mock' : 'live',
        url: config.jenkins.setup.url || null,
        job: config.jenkins.setup.job,
      },
      deliveryJenkins: {
        mode: jenkins.isDeliveryMock ? 'mock' : 'live',
        url: config.jenkins.delivery.url || null,
      },
      bitbucket: { mode: bitbucket.isMock ? 'mock' : 'live', url: config.bitbucket.url || null },
      database: { mode: config.mock.database ? 'mock' : 'live', kind: store.kind },
    },
  });
});

export default router;
