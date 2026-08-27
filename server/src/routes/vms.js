import { Router } from 'express';
import store from '../db/store.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

// GET /api/vms — VM inventory for the onboarding environment step.
router.get(
  '/vms',
  asyncHandler(async (req, res) => {
    const vms = await store.listVms();
    res.json(vms);
  }),
);

export default router;
