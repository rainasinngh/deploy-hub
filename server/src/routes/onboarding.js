import config from '../config.js';
import { Router } from 'express';
import store from '../db/store.js';
import * as bitbucket from '../services/bitbucket.js';
import * as jenkins from '../services/jenkins.js';
import { detectStack, STACK_OPTIONS } from '../services/stackDetect.js';
import { generateProjectYml, generateJenkinsfile } from '../services/templates.js';
import { jobName, slugify } from '../utils/jobName.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { badRequest, notFoundError, unavailableError } from '../utils/ApiError.js';
import { timingSafeEqual } from 'node:crypto';

const router = Router();

const VALID_ENVS = ['QA', 'UAT', 'PROD', 'QA-SAAS'];
const ANSIBLE_STACK = { 'php-laravel': 'php', nodejs: 'nodejs', java: 'java', wordpress: 'wordpress' };
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
// Visible pacing for the progress tracker in mock mode; live mode is
// paced by real API latency plus a small floor.
const STEP_DELAY = jenkins.isSetupMock ? 1400 : 400;
const CALLBACK_STEPS = new Set(['vm', 'agent', 'repo', 'pipeline', 'deploy', 'verify']);

function validCallbackToken(value) {
  const expected = config.jenkins.callbackToken;
  if (!expected || !value) return false;
  const suppliedBuffer = Buffer.from(value);
  const expectedBuffer = Buffer.from(expected);
  return suppliedBuffer.length === expectedBuffer.length && timingSafeEqual(suppliedBuffer, expectedBuffer);
}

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
  const { name, repoUrl, stack, environments, operation = 'new-project', projectId } = body || {};
  if (!['new-project', 'add-environment'].includes(operation)) throw badRequest('operation must be new-project or add-environment');
  if (!name || !name.trim()) throw badRequest('App name is required');
  if (!repoUrl || !repoUrl.trim()) throw badRequest('Repository URL is required');
  if (!STACK_OPTIONS.includes(stack)) throw badRequest(`stack must be one of: ${STACK_OPTIONS.join(', ')}`);
  if (!Array.isArray(environments) || environments.length === 0) {
    throw badRequest('Select at least one environment');
  }
  const seenEnvironments = new Set();
  for (const e of environments) {
    if (seenEnvironments.has(e.name)) throw badRequest(`Environment "${e.name}" was selected more than once`);
    seenEnvironments.add(e.name);
    if (!VALID_ENVS.includes(e.name)) throw badRequest(`Invalid environment "${e.name}"`);
    if (!e.vmId) throw badRequest(`Select a VM for the ${e.name} environment`);
    if (!String(e.branch || '').trim()) throw badRequest(`Enter a deployment branch for the ${e.name} environment`);
    const appEnvCredentialId = String(e.appEnvCredentialId || e.secretsCredentialId || '').trim();
    const dockerEnvCredentialId = String(e.dockerEnvCredentialId || '').trim();
    if (stack === 'php-laravel' && (!appEnvCredentialId || !dockerEnvCredentialId)) {
      throw badRequest(`PHP / Laravel requires Jenkins Secret file credential IDs for both .env and .docker.env in ${e.name}`);
    }
    if (stack === 'java' && !dockerEnvCredentialId) {
      throw badRequest(`Java requires a Jenkins Secret file credential ID for .docker.env in ${e.name}`);
    }
    if (!['new', 'existing'].includes(e.vmSetup)) {
      throw badRequest(`vmSetup for ${e.name} must be 'new' or 'existing'`);
    }
    if (e.domain && !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(e.domain)) {
      throw badRequest(`Invalid domain for ${e.name}`);
    }
    for (const [field, value] of [['webPort', e.webPort], ['phpPort', e.phpPort]]) {
      if (value !== undefined && (!/^\d+$/.test(String(value)) || Number(value) < 1 || Number(value) > 65535)) {
        throw badRequest(`Invalid ${field} for ${e.name}; use a port from 1 to 65535`);
      }
    }
    if ((stack === 'php-laravel' && !e.phpPort) || (['nodejs', 'java'].includes(stack) && !e.webPort)) {
      throw badRequest(`Enter the application port configured for the ${e.name} environment`);
    }
    if (e.agentLabel && !/^[a-zA-Z0-9_.-]{1,128}$/.test(e.agentLabel)) {
      throw badRequest(`Invalid Jenkins agent label for ${e.name}`);
    }
  }
  return {
    name: name.trim(),
    repoUrl: repoUrl.trim(),
    stack,
    operation,
    projectId: projectId || null,
    environments: environments.map((e) => ({
      ...e,
      vmSetup: e.vmSetup,
      branch: (e.branch || '').trim(),
      domain: (e.domain || '').trim(),
      appEnvCredentialId: (e.appEnvCredentialId || e.secretsCredentialId || '').trim(),
      dockerEnvCredentialId: (e.dockerEnvCredentialId || '').trim(),
      agentLabel: (e.agentLabel || '').trim(),
      webPort: e.webPort ? Number(e.webPort) : null,
      phpPort: e.phpPort ? Number(e.phpPort) : null,
    })),
  };
}

async function resolveConfig(body) {
  const cfg = validateConfig(body);
  if (!jenkins.isSetupMock && cfg.stack === 'docker') {
    throw badRequest('Generic Docker setup is not supported by the current Ansible roles. Select the application language stack or add a generic Docker role to the ops repo.');
  }
  if (!ANSIBLE_STACK[cfg.stack]) {
    throw badRequest(`Stack "${cfg.stack}" has no matching Ansible project role.`);
  }
  for (const e of cfg.environments) {
    if (!await store.getVm(e.vmId)) throw badRequest(`Unknown VM "${e.vmId}" for ${e.name}`);
  }
  if (cfg.operation === 'new-project') return cfg;
  if (!cfg.projectId) throw badRequest('projectId is required when adding an environment');
  const project = await store.getProject(cfg.projectId);
  if (!project) throw notFoundError('Project to extend was not found');
  const existingEnvNames = new Set(project.environments.map((e) => e.name));
  for (const e of cfg.environments) {
    if (existingEnvNames.has(e.name)) throw badRequest(`${e.name} already exists for this project`);
  }
  return {
    ...cfg,
    name: project.name,
    repoUrl: project.repoUrl,
    stack: project.stack,
    existingEnvironments: project.environments,
  };
}

async function withVmNames(environments) {
  const vms = await store.listVms();
  const byId = new Map(vms.map((v) => [v.id, v]));
  return environments.map((e) => {
    const vm = byId.get(e.vmId);
    return { ...e, vmName: vm?.name || e.vmId, agentLabel: vm?.agentLabel || vm?.name || e.vmId };
  });
}

function ansibleVarsFor(cfg, env) {
  const projectName = slugify(cfg.name);
  return {
    server_state: env.vmSetup,
    project_type: ANSIBLE_STACK[cfg.stack],
    dockerize: 'y',
    username: projectName,
    groupname: projectName,
    repo: cfg.repoUrl,
    branch: env.branch,
    project_name: projectName,
    ENV: env.name.toLowerCase(),
    domain: env.domain || '',
    ...(cfg.stack === 'nodejs' || cfg.stack === 'java' ? { WEB_PORT: env.webPort } : {}),
    ...(cfg.stack === 'php-laravel' ? { PHP_PORT: env.phpPort } : {}),
  };
}

// POST /api/onboard/preview — render the files that will be committed.
router.post(
  '/onboard/preview',
  asyncHandler(async (req, res) => {
    const cfg = await resolveConfig(req.body);
    const environments = await withVmNames(cfg.environments);
    const allEnvironments = cfg.operation === 'add-environment'
      ? await withVmNames([...cfg.existingEnvironments, ...cfg.environments])
      : environments;
    res.json({
      projectYml: generateProjectYml({ ...cfg, environments: allEnvironments }),
      jenkinsfile: generateJenkinsfile({ ...cfg, environments: allEnvironments }),
      ansibleVars: Object.fromEntries(environments.map((e) => [e.name, ansibleVarsFor(cfg, e)])),
      files: ['.jenkins/project.yml', 'Jenkinsfile'],
    });
  }),
);

// Each setup-trigger stage reports progress to the callback endpoint.
function initialSteps() {
  return [
    { key: 'vm', label: 'Preparing project directories and VM', status: 'pending' },
    { key: 'agent', label: 'Jenkins agent readiness (new VM registration is manual)', status: 'pending' },
    { key: 'repo', label: 'Cloning repo and setting environment', status: 'pending' },
    { key: 'pipeline', label: 'Configuring Delivery Jenkins jobs', status: 'pending' },
    { key: 'deploy', label: 'Running first deployment', status: 'pending' },
    { key: 'verify', label: 'Verifying containers and health', status: 'pending' },
    { key: 'exposure', label: 'DNS and SSL (after approval)', status: 'manual' },
  ];
}

async function setStep(id, key, patch) {
  const rec = await store.getOnboarding(id);
  if (!rec) return;
  const steps = rec.steps.map((s) => (s.key === key ? { ...s, ...patch } : s));
  await store.updateOnboarding(id, { steps });
}

async function registerCompletedProject(id, cfg) {
  const rec = await store.getOnboarding(id);
  if (!rec || rec.projectId) return rec?.projectId || null;
  if (cfg.operation === 'add-environment') {
    await store.addProjectEnvironments(cfg.projectId, cfg.environments.map((e) => ({
      name: e.name,
      vmId: e.vmId,
      jobName: jobName(cfg.name, e.name),
    })));
    return cfg.projectId;
  }
  const parsed = bitbucket.parseRepoUrl(cfg.repoUrl);
  const project = await store.createProject({
    name: cfg.name,
    stack: cfg.stack,
    repoUrl: cfg.repoUrl,
    bitbucketProject: parsed?.project,
    bitbucketRepo: parsed?.repo,
    environments: cfg.environments.map((e) => ({
      name: e.name,
      vmId: e.vmId,
      jobName: jobName(cfg.name, e.name),
    })),
  });
  await store.updateOnboarding(id, { projectId: project.id });
  return project.id;
}

// In mock mode, walk the real workflow stages so the demo stays usable.
// Live mode waits for setup-trigger Jenkins to post authenticated updates.
async function processOnboarding(id, cfg) {
  try {
    const environments = await withVmNames(cfg.environments);
    if (jenkins.isSetupMock) {
      for (const key of ['vm', 'agent', 'repo', 'pipeline', 'deploy', 'verify']) {
        await setStep(id, key, { status: 'running' });
        await delay(STEP_DELAY);
        await setStep(id, key, { status: 'done' });
      }
      for (const e of environments) await store.setVmStatus(e.vmId, 'in-use');
      await registerCompletedProject(id, cfg);
      await store.updateOnboarding(id, { status: 'done' });
      return;
    }

    const vmMap = new Map((await store.listVms()).map((v) => [v.id, v]));
    const requestPayload = {
      requestId: id,
      operation: cfg.operation,
      project: { id: cfg.projectId, name: cfg.name, stack: cfg.stack, repoUrl: cfg.repoUrl, containerized: true },
      environments: environments.map((e) => ({
        name: e.name,
        vmId: e.vmId,
        host: vmMap.get(e.vmId)?.host,
        vmSetup: e.vmSetup,
        agentLabel: e.agentLabel || e.vmName,
        branch: e.branch || undefined,
        domain: e.domain || undefined,
        appEnvCredentialId: e.appEnvCredentialId || undefined,
        dockerEnvCredentialId: e.dockerEnvCredentialId || undefined,
        ansibleVars: ansibleVarsFor(cfg, e),
      })),
      generatedFiles: {
        '.jenkins/project.yml': generateProjectYml({ ...cfg, environments: cfg.operation === 'add-environment'
          ? await withVmNames([...cfg.existingEnvironments, ...cfg.environments])
          : environments }),
        Jenkinsfile: generateJenkinsfile({ ...cfg, environments: cfg.operation === 'add-environment'
          ? await withVmNames([...cfg.existingEnvironments, ...cfg.environments])
          : environments }),
      },
    };
    await setStep(id, 'vm', { status: 'running' });
    const triggered = await jenkins.triggerSetup(config.jenkins.setup.job, {
      DEPLOYHUB_REQUEST_ID: id,
      OPERATION: requestPayload.operation,
      PROJECT_NAME: cfg.name,
      STACK: cfg.stack,
      REPOSITORY_URL: cfg.repoUrl,
      BITBUCKET_CREDENTIAL_ID: config.bitbucket.jenkinsCredentialId,
      DEPLOYHUB_BASE_URL: config.jenkins.deployHubUrl,
      DELIVERY_JENKINS_URL: config.jenkins.delivery.url,
      REQUEST_JSON: JSON.stringify(requestPayload),
    }, { by: 'you' });
    await store.updateOnboarding(id, { setupQueueUrl: triggered.queueUrl || null });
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
    const cfg = await resolveConfig(req.body);
    if (!jenkins.isSetupMock && !config.jenkins.delivery.url) {
      throw unavailableError('Live setup requires DELIVERY_JENKINS_URL (or JENKINS_URL) so Setup Jenkins can configure and trigger application jobs.');
    }
    if (!jenkins.isSetupMock && !config.bitbucket.jenkinsCredentialId) {
      throw unavailableError('Live setup requires BITBUCKET_JENKINS_CREDENTIAL_ID so Jenkins can publish the generated pipeline files.');
    }
    if (!jenkins.isSetupMock && (!config.jenkins.deployHubUrl || !config.jenkins.callbackToken)) {
      throw unavailableError('Live setup requires DEPLOYHUB_PUBLIC_URL and DEPLOYHUB_CALLBACK_TOKEN so Jenkins can report progress.');
    }
    if (!jenkins.isSetupMock && !bitbucket.isMock) {
      const parsed = bitbucket.parseRepoUrl(cfg.repoUrl);
      const files = parsed ? await bitbucket.listFiles(parsed.project, parsed.repo) : [];
      const rootFiles = new Set(files.map((file) => String(file).split('/').pop()));
      const missing = ['Dockerfile', 'docker-compose.yml'].filter((file) => !rootFiles.has(file));
      if (missing.length) {
        throw badRequest(`The repository must include ${missing.join(' and ')} before setup, as required by the deployment SOP.`);
      }
    }
    const rec = await store.createOnboarding({
      name: cfg.name,
      repoUrl: cfg.repoUrl,
      stack: cfg.stack,
      environments: cfg.environments,
      config: cfg,
      status: 'running',
      steps: initialSteps(),
    });
    // Fire-and-forget; the client polls the progress endpoint.
    processOnboarding(rec.id, cfg);
    res.status(202).json({ onboardingId: rec.id, steps: rec.steps, status: rec.status });
  }),
);

// POST /api/onboard/:id/events — authenticated stage updates from setup-trigger Jenkins.
router.post(
  '/onboard/:id/events',
  asyncHandler(async (req, res) => {
    if (!validCallbackToken(req.get('x-deployhub-callback-token'))) {
      return res.status(401).json({ error: 'Invalid callback credentials' });
    }
    const rec = await store.getOnboarding(req.params.id);
    if (!rec) throw notFoundError('Onboarding not found');
    const { step, status, message } = req.body || {};
    if (!CALLBACK_STEPS.has(step)) throw badRequest(`step must be one of: ${[...CALLBACK_STEPS].join(', ')}`);
    if (!['running', 'done', 'failed'].includes(status)) throw badRequest('status must be running, done, or failed');
    if (rec.status === 'done' || rec.status === 'failed') {
      return res.json({ ok: true, status: rec.status });
    }

    await setStep(rec.id, step, {
      status,
      ...(message ? { message: String(message).slice(0, 500) } : {}),
      ...(status === 'failed' && message ? { error: String(message).slice(0, 500) } : {}),
    });
    if (status === 'failed') {
      await store.updateOnboarding(rec.id, { status: 'failed', error: String(message || `${step} failed`).slice(0, 500) });
    } else if (step === 'verify' && status === 'done') {
      const cfg = rec.config;
      const projectId = await registerCompletedProject(rec.id, cfg);
      await store.updateOnboarding(rec.id, { status: 'done', projectId });
    }
    res.json({ ok: true });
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
