import { Router } from 'express';
import store from '../db/store.js';
import * as jenkins from '../services/jenkins.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { badRequest, notFoundError } from '../utils/ApiError.js';
const router = Router();

// No auth layer in this demo; deploys are attributed to this user.
const DEMO_USER = 'you';

// Attach live Jenkins status + VM names to each environment.
async function enrichProject(project, vmMap) {
  const environments = await Promise.all(
    project.environments.map(async (e) => {
      const status = await jenkins.getStatus(e.jobName);
      return {
        name: e.name,
        vmId: e.vmId,
        vmName: vmMap.get(e.vmId)?.name || e.vmId,
        jobName: e.jobName,
        status: status.status,
        buildNumber: status.buildNumber,
        durationMs: status.durationMs,
        triggeredBy: status.triggeredBy,
        building: status.building,
      };
    }),
  );
  return { ...project, environments };
}

/** Builds a VM lookup map for project and environment responses. */
async function vmMap() {
  const vms = await store.listVms();
  return new Map(vms.map((v) => [v.id, v]));
}

// GET /api/projects — full list with live environment badges.
router.get(
  '/projects',
  asyncHandler(async (req, res) => {
    const [projects, vms] = await Promise.all([store.listProjects(), vmMap()]);
    const enriched = await Promise.all(projects.map((p) => enrichProject(p, vms)));
    res.json(enriched);
  }),
);

// GET /api/stats — dashboard stats bar.
router.get(
  '/stats',
  asyncHandler(async (req, res) => {
    const [projects, vms, today] = await Promise.all([
      store.listProjects(),
      vmMap(),
      store.listDeployments({ todayOnly: true }),
    ]);
    const enriched = await Promise.all(projects.map((p) => enrichProject(p, vms)));

    let successful = 0;
    let failed = 0;
    let running = 0;
    for (const p of enriched) {
      for (const e of p.environments) {
        if (e.status === 'success') successful += 1;
        else if (e.status === 'failed') failed += 1;
        else if (e.status === 'running') running += 1;
      }
    }

    res.json({
      totalProjects: projects.length,
      deploymentsToday: today.length,
      successful,
      failed,
      running,
    });
  }),
);

// GET /api/projects/:id
router.get(
  '/projects/:id',
  asyncHandler(async (req, res) => {
    const project = await store.getProject(req.params.id);
    if (!project) throw notFoundError('Project not found');
    const enriched = await enrichProject(project, await vmMap());
    res.json(enriched);
  }),
);

// GET /api/projects/:id/deployments — history for one project.
router.get(
  '/projects/:id/deployments',
  asyncHandler(async (req, res) => {
    const rows = await store.listDeployments({ projectId: req.params.id });
    res.json(rows);
  }),
);

/** Finds an environment on a project by its configured name. */
function findEnv(project, envName) {
  return project.environments.find((e) => e.name === envName);
}

// POST /api/projects/:id/deploy  { environment, triggeredBy? }
router.post(
  '/projects/:id/deploy',
  asyncHandler(async (req, res) => {
    const project = await store.getProject(req.params.id);
    if (!project) throw notFoundError('Project not found');

    const { environment, triggeredBy } = req.body || {};
    if (!environment) throw badRequest('environment is required');
    const env = findEnv(project, environment);
    if (!env) throw badRequest(`Unknown environment "${environment}" for this project`);

    const by = triggeredBy || DEMO_USER;
    const result = await jenkins.triggerBuild(env.jobName, { by });
    const now = new Date().toISOString();

    await store.setProjectDeployMeta(project.id, { by, at: now });
    await store.recordDeployment({
      projectId: project.id,
      projectName: project.name,
      environment,
      buildNumber: result.number ?? null,
      status: 'running',
      triggeredBy: by,
      startedAt: now,
      durationMs: null,
    });

    res.status(202).json({
      ok: true,
      jobName: env.jobName,
      buildNumber: result.number ?? null,
      environment,
      triggeredBy: by,
    });
  }),
);

// GET /api/projects/:id/environments/:env/status — live status only.
router.get(
  '/projects/:id/environments/:env/status',
  asyncHandler(async (req, res) => {
    const project = await store.getProject(req.params.id);
    if (!project) throw notFoundError('Project not found');
    const env = findEnv(project, req.params.env);
    if (!env) throw notFoundError('Environment not found');
    const status = await jenkins.getStatus(env.jobName);
    res.json({ environment: env.name, jobName: env.jobName, ...status });
  }),
);

// GET /api/projects/:id/environments/:env/logs — status + console text.
router.get(
  '/projects/:id/environments/:env/logs',
  asyncHandler(async (req, res) => {
    const project = await store.getProject(req.params.id);
    if (!project) throw notFoundError('Project not found');
    const env = findEnv(project, req.params.env);
    if (!env) throw notFoundError('Environment not found');

    const [status, consoleText] = await Promise.all([
      jenkins.getStatus(env.jobName),
      jenkins.getConsole(env.jobName),
    ]);

    res.json({
      project: { id: project.id, name: project.name, stack: project.stack },
      environment: env.name,
      jobName: env.jobName,
      status: status.status,
      buildNumber: status.buildNumber,
      durationMs: status.durationMs,
      triggeredBy: status.triggeredBy,
      timestamp: status.timestamp,
      building: status.building,
      consoleText,
    });
  }),
);

export default router;
