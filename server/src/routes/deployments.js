import { Router } from 'express';
import store from '../db/store.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

// GET /api/deployments?today=1 — global deployment history.
router.get(
  '/deployments',
  asyncHandler(async (req, res) => {
    const todayOnly = req.query.today === '1' || req.query.today === 'true';
    const rows = await store.listDeployments({ todayOnly });
    res.json(rows);
  }),
);

export default router;
