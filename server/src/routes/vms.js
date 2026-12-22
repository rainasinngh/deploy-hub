import { Router } from 'express';
import { isIP } from 'node:net';
import store from '../db/store.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { badRequest } from '../utils/ApiError.js';
const router = Router();
const VALID_ENVS = ['QA', 'UAT', 'PROD', 'QA-SAAS'];
const SAMPLE_VM_IDS = new Set(['vm-qa-01', 'vm-qa-02', 'vm-uat-01', 'vm-prod-01', 'vm-prod-02', 'vm-saas-01']);

// GET /api/vms — VM inventory for the onboarding environment step.
router.get(
  '/vms',
  asyncHandler(async (req, res) => {

    /** Builds the map used to attach VM details to environment responses. */
    const vms = (await store.listVms()).filter((vm) => !SAMPLE_VM_IDS.has(vm.id));
    res.json(vms);
  }),
);

// POST /api/vms — add a real deployment target to inventory.
router.post(
  '/vms',
  asyncHandler(async (req, res) => {
    const { name, host, envType, agentLabel } = req.body || {};
    const cleanName = String(name || '').trim();
    const cleanHost = String(host || '').trim();
    const cleanLabel = String(agentLabel || '').trim();
    const hostname = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(cleanName)) {
      throw badRequest('VM name must use letters, numbers, dots, underscores, or hyphens.');
    }
    if (!isIP(cleanHost) && !hostname.test(cleanHost)) {
      throw badRequest('Enter a reachable IP address or hostname for the VM.');
    }
    if (!VALID_ENVS.includes(envType)) throw badRequest(`envType must be one of: ${VALID_ENVS.join(', ')}`);
    if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(cleanLabel)) {
      throw badRequest('Enter the Jenkins agent label configured for this VM.');
    }
    const existing = await store.listVms();
    if (existing.some((vm) => vm.name.toLowerCase() === cleanName.toLowerCase() && vm.envType === envType)) {
      throw badRequest(`A VM named "${cleanName}" already exists for ${envType}.`);
    }

    const vm = await store.createVm({ name: cleanName, host: cleanHost, envType, agentLabel: cleanLabel });
    res.status(201).json(vm);
  }),
);

export default router;
