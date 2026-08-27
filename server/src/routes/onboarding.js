import config from '../config.js';
import { Router } from 'express';
import store from '../db/store.js';
import * as bitbucket from '../services/bitbucket.js';
import * as jenkins from '../services/jenkins.js';
import { detectStack, STACK_OPTIONS } from '../services/stackDetect.js';
import { generateProjectYml, generateJenkinsfile } from '../services/templates.js';
import { jobName } from '../utils/jobName.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { badRequest, notFoundError } from '../utils/ApiError.js';

const router = Router();

const VALID_ENVS = ['QA', 'UAT', 'PROD', 'QA-SAAS'];
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
// Visible pacing for the progress tracker in mock mode; live mode is
// paced by real API latency plus a small floor.
const STEP_DELAY = jenkins.isMock ? 1400 : 400;

// POST /api/onboard/validate-repo  { repoUrl }
router.post(
  '/onboard/validate-repo',
  asyncHandler(async (req, res) => {
    const { repoUrl } = req.body || {};
    if (!repoUrl) throw badRequest('repoUrl is required');
    const parsed = bitbucket.parseRepoUrl(repoUrl);
    if (!parsed) {
      return res.json({ valid: false, message: 'Could not parse a Bitbucket project/repo from that URL.' });
    }
    const result = await bitbucket.validateRepo(parsed.project, parsed.repo);
    res.json({ ...result, project: parsed.project, repo: parsed.repo });
  }),
);

// POST /api/onboard/detect-stack  { repoUrl }
router.post(
  '/onboard/detect-stack',
  asyncHandler(async (req, res) => {
    const { repoUrl } = req.body || {};
    if (!repoUrl) throw badRequest('repoUrl is required');
    const parsed = bitbucket.parseRepoUrl(repoUrl);
    if (!parsed) throw badRequest('Could not parse a Bitbucket project/repo from that URL.');
    const files = await bitbucket.listFiles(parsed.project, parsed.repo);
    const detection = detectStack(files);
    res.json({ ...detection, files, options: STACK_OPTIONS });
  }),
);

function validateConfig(body) {
  const { name, repoUrl, stack, environments } = body || {};
  if (!name || !name.trim()) throw badRequest('App name is required');
  if (!repoUrl || !repoUrl.trim()) throw badRequest('Repository URL is required');
  if (!STACK_OPTIONS.includes(stack)) throw badRequest(`stack must be one of: ${STACK_OPTIONS.join(', ')}`);
  if (!Array.isArray(environments) || environments.length === 0) {
    throw badRequest('Select at least one environment');
  }
  for (const e of environments) {
    if (!VALID_ENVS.includes(e.name)) throw badRequest(`Invalid environment "${e.name}"`);
    if (!e.vmId) throw badRequest(`Select a VM for the ${e.name} environment`);
  }
  return { name: name.trim(), repoUrl: repoUrl.trim(), stack, environments };
}

async function withVmNames(environments) {
  const vms = await store.listVms();
  const byId = new Map(vms.map((v) => [v.id, v]));
  return environments.map((e) => ({ ...e, vmName: byId.get(e.vmId)?.name || e.vmId }));
}

// POST /api/onboard/preview — render the files that will be committed.
router.post(
  '/onboard/preview',
  asyncHandler(async (req, res) => {
    const cfg = validateConfig(req.body);
    const environments = await withVmNames(cfg.environments);
    res.json({
      projectYml: generateProjectYml({ ...cfg, environments }),
      jenkinsfile: generateJenkinsfile({ ...cfg, environments }),
      files: ['.jenkins/project.yml', 'Jenkinsfile'],
    });
  }),
);

// The three (+1) tracker steps shown after confirm.
function initialSteps() {
  return [
    { key: 'provision', label: 'Provisioning VMs', status: 'pending' },
    { key: 'jenkins', label: 'Creating Jenkins jobs', status: 'pending' },
    { key: 'commit', label: 'Committing files to repo', status: 'pending' },
    { key: 'register', label: 'Registering project', status: 'pending' },
  ];
}

async function setStep(id, key, patch) {
  const rec = await store.getOnboarding(id);
  if (!rec) return;
  const steps = rec.steps.map((s) => (s.key === key ? { ...s, ...patch } : s));
  await store.updateOnboarding(id, { steps });
}

// Background worker that walks the tracker steps and performs the real
// (or simulated) provisioning, Jenkins setup, commits and registration.
async function processOnboarding(id, cfg) {
  try {
    const environments = await withVmNames(cfg.environments);

    // 1) Provision VMs
    await setStep(id, 'provision', { status: 'running' });
    for (const e of environments) {
      if (e.vmId) await store.setVmStatus(e.vmId, 'in-use');
    }
    await delay(STEP_DELAY);
    await setStep(id, 'provision', { status: 'done' });

    // 2) Create Jenkins jobs via the setup pipeline
    await setStep(id, 'jenkins', { status: 'running' });
    await jenkins.triggerSetup(
      config.jenkins.setupJob,
      {
        PROJECT_NAME: cfg.name,
        REPO_URL: cfg.repoUrl,
        ENVIRONMENTS: environments.map((e) => e.name).join(','),
      },
      { by: 'you' },
    );
    await delay(STEP_DELAY);
    await setStep(id, 'jenkins', { status: 'done' });

    // 3) Commit generated files to the repo
    await setStep(id, 'commit', { status: 'running' });
    const parsed = bitbucket.parseRepoUrl(cfg.repoUrl);
    const jenkinsfile = generateJenkinsfile({ ...cfg, environments });
    const projectYml = generateProjectYml({ ...cfg, environments });
    await bitbucket.commitFile(parsed.project, parsed.repo, 'Jenkinsfile', jenkinsfile, 'Add Jenkinsfile (via DeployHub)');
    await bitbucket.commitFile(parsed.project, parsed.repo, '.jenkins/project.yml', projectYml, 'Add project.yml (via DeployHub)');
    await delay(STEP_DELAY);
    await setStep(id, 'commit', { status: 'done' });

    // 4) Register the project so it appears on the dashboard
    await setStep(id, 'register', { status: 'running' });
    const created = await store.createProject({
      name: cfg.name,
      stack: cfg.stack,
      repoUrl: cfg.repoUrl,
      bitbucketProject: parsed.project,
      bitbucketRepo: parsed.repo,
      environments: cfg.environments.map((e) => ({
        name: e.name,
        vmId: e.vmId,
        jobName: jobName(cfg.name, e.name),
      })),
    });
    await delay(STEP_DELAY);
    await setStep(id, 'register', { status: 'done' });

    await store.updateOnboarding(id, { status: 'done', projectId: created.id });
  } catch (err) {
    const rec = await store.getOnboarding(id);
    if (rec) {
      const steps = rec.steps.map((s) => (s.status === 'running' ? { ...s, status: 'failed', error: err.message } : s));
      await store.updateOnboarding(id, { steps, status: 'failed', error: err.message });
    }
  }
}

// POST /api/onboard/confirm — kick off provisioning; returns an id to poll.
router.post(
  '/onboard/confirm',
  asyncHandler(async (req, res) => {
    const cfg = validateConfig(req.body);
    const rec = await store.createOnboarding({
      name: cfg.name,
      repoUrl: cfg.repoUrl,
      stack: cfg.stack,
      environments: cfg.environments,
      status: 'running',
      steps: initialSteps(),
    });
    // Fire-and-forget; the client polls the progress endpoint.
    processOnboarding(rec.id, cfg);
    res.status(202).json({ onboardingId: rec.id, steps: rec.steps, status: rec.status });
  }),
);

// GET /api/onboard/:id/progress — poll the tracker.
router.get(
  '/onboard/:id/progress',
  asyncHandler(async (req, res) => {
    const rec = await store.getOnboarding(req.params.id);
    if (!rec) throw notFoundError('Onboarding not found');
    res.json({
      id: rec.id,
      status: rec.status,
      steps: rec.steps,
      projectId: rec.projectId || null,
      error: rec.error || null,
    });
  }),
);

export default router;