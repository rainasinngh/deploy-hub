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
import { logger } from '../utils/logger.js';
const router = Router();
const VALID_ENVS = ['QA', 'UAT', 'PROD', 'QA-SAAS'];
const ANSIBLE_STACK = { 'php-laravel': 'php', nodejs: 'nodejs', java: 'java', wordpress: 'wordpress' };

/** Adds a short delay to mock setup progress so the UI can display each state. */
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
// Visible pacing for the progress tracker in mock mode; live mode is
// paced by real API latency plus a small floor.
const STEP_DELAY = jenkins.isSetupMock ? 1400 : 400;
const CALLBACK_STEPS = new Set(['setup', 'vm', 'agent', 'repo', 'pipeline', 'deploy', 'verify']);
const progressChecks = new Map();

/** Compares the Jenkins callback token without leaking timing information. */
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

/** Validates and normalizes onboarding input before preview or setup. */
function validateConfig(body) {
  const { name, repoUrl, stack, environments, operation = 'new-project', projectId, deployMode = 'dockerized' } = body || {};
  if (!['new-project', 'add-environment'].includes(operation)) throw badRequest('operation must be new-project or add-environment');
  if (!['dockerized', 'flat'].includes(deployMode)) throw badRequest('deployMode must be dockerized or flat');
  if (!name || !name.trim()) throw badRequest('App name is required');
  if (!repoUrl || !repoUrl.trim()) throw badRequest('Repository URL is required');
  if (!STACK_OPTIONS.includes(stack)) throw badRequest(`stack must be one of: ${STACK_OPTIONS.join(', ')}`);
  if (!Array.isArray(environments) || environments.length === 0) {
    throw badRequest('Select at least one environment');
  }
  let totalEnvironmentBytes = 0;
  const seenEnvironments = new Set();
  for (const e of environments) {
    if (seenEnvironments.has(e.name)) throw badRequest(`Environment "${e.name}" was selected more than once`);
    seenEnvironments.add(e.name);
    if (!VALID_ENVS.includes(e.name)) throw badRequest(`Invalid environment "${e.name}"`);
    if (!e.vmId) throw badRequest(`Select a VM for the ${e.name} environment`);
    if (!String(e.branch || '').trim()) throw badRequest(`Enter a deployment branch for the ${e.name} environment`);
    const appEnvContent = String(e.appEnvContent || '');
    const dockerEnvContent = String(e.dockerEnvContent || '');
    totalEnvironmentBytes += Buffer.byteLength(appEnvContent, 'utf8') + Buffer.byteLength(dockerEnvContent, 'utf8');
    if (appEnvContent.length > 65536 || dockerEnvContent.length > 65536) {
      throw badRequest(`Environment file contents for ${e.name} must be no larger than 64 KB each`);
    }
    if (appEnvContent.includes('\0') || dockerEnvContent.includes('\0')) {
      throw badRequest(`Environment files for ${e.name} cannot contain null characters`);
    }
    if (!['new', 'existing'].includes(e.vmSetup)) {
      throw badRequest(`vmSetup for ${e.name} must be 'new' or 'existing'`);
    }
    if (e.domain && !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(e.domain)) {
      throw badRequest(`Invalid domain for ${e.name}`);
    }
    const relevantPorts = stack === 'php-laravel'
      ? [['phpPort', e.phpPort]]
      : ['nodejs', 'java'].includes(stack)
        ? [['webPort', e.webPort]]
        : [];
    for (const [field, value] of relevantPorts) {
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
  if (totalEnvironmentBytes > 256 * 1024) {
    throw badRequest('Environment files must total no more than 256 KB across selected environments');
  }
  return {
    name: name.trim(),
    repoUrl: repoUrl.trim(),
    stack,
    deployMode,
    operation,
    projectId: projectId || null,
    environments: environments.map((e) => ({
      ...e,
      vmSetup: e.vmSetup,
      branch: (e.branch || '').trim(),
      domain: (e.domain || '').trim(),
      appEnvContent: String(e.appEnvContent || ''),
      dockerEnvContent: String(e.dockerEnvContent || ''),
      agentLabel: (e.agentLabel || '').trim(),
      webPort: ['nodejs', 'java'].includes(stack) && e.webPort ? Number(e.webPort) : null,
      phpPort: stack === 'php-laravel' && e.phpPort ? Number(e.phpPort) : null,
    })),
  };
}

/** Resolves the submitted project and VM references against stored records. */
async function resolveConfig(body) {
  const cfg = validateConfig(body);
  if (!jenkins.isSetupMock && cfg.stack === 'docker') {
    throw badRequest('Generic Docker setup is not supported by the current Ansible roles. Select the application language stack or add a generic Docker role to the ops repo.');
  }
  if (cfg.deployMode === 'flat' && cfg.stack === 'wordpress') {
    throw badRequest('Flat WordPress setup needs database provisioning details not collected by this wizard yet. Choose Dockerized setup for WordPress.');
  }
  if (!ANSIBLE_STACK[cfg.stack]) {
    throw badRequest(`Stack "${cfg.stack}" has no matching Ansible project role.`);
  }
  for (const e of cfg.environments) {
    if (!await store.getVm(e.vmId)) throw badRequest(`Unknown VM "${e.vmId}" for ${e.name}`);
  }
  if (cfg.operation === 'new-project') {
    return { ...cfg, environments: await withVmNames(cfg.environments) };
  }
  if (!cfg.projectId) throw badRequest('projectId is required when adding an environment');
  const project = await store.getProject(cfg.projectId);
  if (!project) throw notFoundError('Project to extend was not found');
  const existingEnvNames = new Set(project.environments.map((e) => e.name));
  for (const e of cfg.environments) {
    if (existingEnvNames.has(e.name)) throw badRequest(`${e.name} already exists for this project`);
  }
  const resolved = {
    ...cfg,
    name: project.name,
    repoUrl: project.repoUrl,
    stack: project.stack,
    deployMode: project.deployMode || cfg.deployMode,
    existingEnvironments: project.environments,
  };
  return { ...resolved, environments: await withVmNames(resolved.environments) };
}

/** Checks the requested Bitbucket branches for Dockerfiles and a supported Compose file. */
async function validateRepositoryDeploymentFiles(cfg) {
  if (jenkins.isSetupMock || bitbucket.isMock || cfg.deployMode !== 'dockerized') return;
  const parsed = bitbucket.parseRepoUrl(cfg.repoUrl);
  if (!parsed) throw badRequest('Could not parse the Bitbucket repository URL for Dockerized setup.');
  const composeNames = new Set(['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml']);
  for (const environment of cfg.environments) {
    const branch = environment.branch || undefined;
    const files = await bitbucket.listFiles(parsed.project, parsed.repo, branch);
    const rootFiles = new Set(files.map((file) => String(file)));
    const composeFound = [...composeNames].some((file) => rootFiles.has(file));
    const dockerfileFound = files.some((file) => String(file).split('/').pop() === 'Dockerfile');
    const missing = [
      ...(!dockerfileFound ? ['a Dockerfile (root or build-context directory)'] : []),
      ...(!composeFound ? ['a root docker-compose.yml/.yaml or compose.yml/.yaml'] : []),
    ];
    if (missing.length) {
      throw badRequest(`Bitbucket repo ${parsed.project}/${parsed.repo} branch ${branch || '(default)'} must include ${missing.join(' and ')} before Dockerized setup.`);
    }
  }
}

/** Resolves VM names in onboarding input to the configured VM inventory records. */
async function withVmNames(environments) {
  const vms = await store.listVms();
  const byId = new Map(vms.map((v) => [v.id, v]));
  return environments.map((e) => {
    const vm = byId.get(e.vmId);
    return { ...e, vmName: vm?.name || e.vmId, agentLabel: vm?.agentLabel || vm?.name || e.vmId };
  });
}

/** Maps onboarding fields to the variable names expected by Ansible roles. */
function ansibleVarsFor(cfg, env) {
  const projectName = slugify(cfg.name);
  return {
    server_state: env.vmSetup,
    project_type: ANSIBLE_STACK[cfg.stack],
    dockerize: cfg.deployMode === 'flat' ? 'n' : 'y',
    username: projectName,
    groupname: projectName,
    repo: cfg.repoUrl,
    branch: env.branch,
    project_name: projectName,
    ENV: env.name.toLowerCase(),
    domain: env.domain || '',
    ...(cfg.stack === 'nodejs' || cfg.stack === 'java' ? { WEB_PORT: env.webPort } : {}),
    ...(cfg.stack === 'php-laravel' ? { PHP_PORT: env.phpPort } : {}),
    ...(cfg.stack === 'java' && cfg.deployMode === 'flat' ? {
      java_version: env.javaVersion || '21',
      buildProfile: env.buildProfile || 'prod',
      project_subdir: env.projectSubdir || '.',
    } : {}),
    ...(cfg.stack === 'php-laravel' && cfg.deployMode === 'flat' ? { php_version: env.phpVersion || '8.2' } : {}),
  };
}

// POST /api/onboard/preview — render the files that will be committed.
router.post(
  '/onboard/preview',
  asyncHandler(async (req, res) => {
    const cfg = await resolveConfig(req.body);
    await validateRepositoryDeploymentFiles(cfg);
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
    { key: 'setup', label: 'Starting Setup Jenkins pipeline', status: 'pending' },
    { key: 'vm', label: 'Preparing project directories and VM', status: 'pending' },
    { key: 'agent', label: 'Jenkins agent readiness (new VM registration is manual)', status: 'pending' },
    { key: 'repo', label: 'Cloning repo and setting environment', status: 'pending' },
    { key: 'pipeline', label: 'Configuring Delivery Jenkins jobs', status: 'pending' },
    { key: 'deploy', label: 'Running first deployment', status: 'pending' },
    { key: 'verify', label: 'Verifying containers and health', status: 'pending' },
    { key: 'exposure', label: 'DNS and SSL (after approval)', status: 'manual' },
  ];
}

/** Keeps non-secret setup values for a retry while recording which files need re-entry. */
function safeConfig(cfg) {
  return {
    ...cfg,
    environments: cfg.environments.map((environment) => {
      const { appEnvContent, dockerEnvContent, ...safeEnvironment } = environment;
      return {
        ...safeEnvironment,
        requiresAppEnv: Boolean(appEnvContent) || Boolean(environment.requiresAppEnv),
        requiresDockerEnv: Boolean(dockerEnvContent) || Boolean(environment.requiresDockerEnv),
      };
    }),
  };
}

/** Checks the required env files and live integrations before any onboarding record is created. */
async function validateProvisionRequest(cfg) {
  for (const environment of cfg.environments) {
    if (cfg.stack === 'php-laravel' && !environment.appEnvContent) {
      throw badRequest(`Enter the application .env values for ${environment.name}`);
    }
    if (cfg.deployMode === 'dockerized' && cfg.stack === 'php-laravel' && !environment.dockerEnvContent) {
      throw badRequest(`Enter the Docker Compose environment values for ${environment.name}`);
    }
    if (cfg.deployMode === 'dockerized' && cfg.stack === 'java' && !environment.dockerEnvContent) {
      throw badRequest(`Enter the Docker Compose environment values for ${environment.name}`);
    }
  }
  if (!jenkins.isSetupMock && !config.jenkins.delivery.url) {
    throw unavailableError('Live setup requires DELIVERY_JENKINS_URL (or JENKINS_URL) so Setup Jenkins can configure and trigger application jobs.');
  }
  if (!jenkins.isSetupMock && !config.bitbucket.jenkinsCredentialId) {
    throw unavailableError('Live setup requires BITBUCKET_JENKINS_CREDENTIAL_ID so Jenkins can publish the generated pipeline files.');
  }
  if (!jenkins.isSetupMock && (!config.jenkins.deployHubUrl || !config.jenkins.callbackToken)) {
    throw unavailableError('Live setup requires DEPLOYHUB_PUBLIC_URL and DEPLOYHUB_CALLBACK_TOKEN so Jenkins can report progress.');
  }
  if (!jenkins.isSetupMock) {
    try {
      const existingAgentLabels = cfg.environments
        .filter((environment) => environment.vmSetup === 'existing')
        .map((environment) => environment.agentLabel || environment.vmName)
        .filter(Boolean);
      const requiredCredentials = [
        { id: config.bitbucket.jenkinsCredentialId, type: 'usernamePassword' },
        ...cfg.environments.map((environment) => ({ id: environment.agentLabel || environment.vmName, type: 'ssh' })),
      ];
      await jenkins.checkSetupPrerequisites({
        requiredLabels: ['deployhub-ansible', ...existingAgentLabels],
        requiredCredentials,
        requiredJobs: ['setup-trigger', 'deployhub-delivery-seed'],
      });
    } catch (err) {
      logger.warn({ operation: cfg.operation, error: err.message }, 'setup agent preflight failed');
      throw unavailableError(err.message);
    }
  }
  await validateRepositoryDeploymentFiles(cfg);
}

/** Creates a fresh attempt while keeping all of its non-secret settings retryable. */
async function startOnboarding(cfg, { retryOf = null, attempt = 1 } = {}) {
  await validateProvisionRequest(cfg);
  const storedConfig = safeConfig(cfg);
  const rec = await store.createOnboarding({
    name: cfg.name,
    repoUrl: cfg.repoUrl,
    stack: cfg.stack,
    deployMode: cfg.deployMode,
    environments: storedConfig.environments,
    config: storedConfig,
    status: 'running',
    steps: initialSteps(),
    ...(retryOf ? { retryOf } : {}),
    attempt,
  });
  // This worker also watches Jenkins so a pre-stage compile failure gets surfaced.
  processOnboarding(rec.id, cfg).catch((err) => failOnboarding(rec.id, err.message));
  return rec;
}

/** Updates one progress step in a stored onboarding request. */
async function setStep(id, key, patch) {
  const rec = await store.getOnboarding(id);
  if (!rec) return;
  const steps = rec.steps.map((s) => (s.key === key ? { ...s, ...patch } : s));
  await store.updateOnboarding(id, { steps });
}

/** Marks the active onboarding step failed and removes its temporary Jenkins files. */
async function failOnboarding(id, message, buildUrl) {
  const rec = await store.getOnboarding(id);
  if (!rec) return rec;
  // A Jenkins callback can mark the record failed before the API's build poller
  // observes the result. Always clean temporary credentials, even in that race.
  if (rec.status === 'done') return rec;
  if (rec.status === 'failed') {
    await cleanupTemporaryCredentials(id, rec.temporaryCredentialIds || []);
    return rec;
  }
  let activeStep = rec.steps.find((step) => step.status === 'running') || rec.steps.find((step) => step.key === 'vm');
  let steps = rec.steps.map((step) => step.key === activeStep?.key
    ? { ...step, status: 'failed', error: message }
    : step);
  // Older requests marked VM provisioning as running before Jenkins had started.
  // If no pipeline callback has arrived, surface a controller/compile failure as setup.
  if (!rec.steps.some((step) => step.key === 'setup')
    && activeStep?.key === 'vm'
    && !rec.steps.some((step) => step.status === 'done' || step.message)) {
    activeStep = { key: 'setup' };
    steps = [
      { key: 'setup', label: 'Starting Setup Jenkins pipeline', status: 'failed', error: message },
      ...rec.steps.map((step) => step.key === 'vm' && step.status === 'running' ? { ...step, status: 'pending' } : step),
    ];
  }
  const failed = await store.updateOnboarding(id, {
    status: 'failed',
    error: message,
    steps,
    failedStep: activeStep?.key || 'setup',
    failedAt: new Date().toISOString(),
    ...(buildUrl ? { setupBuildUrl: buildUrl } : {}),
  });
  logger.error({ requestId: id, failedStep: activeStep?.key || null, error: message, jenkinsBuildUrl: buildUrl || rec.setupBuildUrl || null }, 'onboarding setup failed');
  await cleanupTemporaryCredentials(id, rec.temporaryCredentialIds || []);
  return failed;
}

/** Removes onboarding-only environment files from Jenkins after the attempt ends. */
async function cleanupTemporaryCredentials(requestId, credentialIds) {
  if (!credentialIds.length) return;
  const results = await Promise.allSettled(credentialIds.map((credentialId) => jenkins.deleteSetupCredential(credentialId)));
  const failedCount = results.filter((result) => result.status === 'rejected').length;
  if (failedCount) {
    logger.warn({ requestId, failedCount }, 'could not remove all temporary Jenkins environment credentials');
    return;
  }
  await store.updateOnboarding(requestId, { temporaryCredentialIds: [] });
}

/** Corrects old tracker records that called a pre-pipeline Jenkins error a VM failure. */
async function normalizeLegacySetupFailure(rec) {
  if (rec?.status !== 'failed'
    || rec.failedStep !== 'vm'
    || rec.steps.some((step) => step.key === 'setup' || step.status === 'done' || step.message)
    || !String(rec.error || '').startsWith('Setup Jenkins build')) return rec;
  const error = rec.error;
  return store.updateOnboarding(rec.id, {
    failedStep: 'setup',
    steps: [
      { key: 'setup', label: 'Starting Setup Jenkins pipeline', status: 'failed', error },
      ...rec.steps.map((step) => step.key === 'vm' ? { ...step, status: 'pending', error: undefined } : step),
    ],
  });
}

/** Reconciles a running onboarding with Jenkins if the API restarted or lost its monitor. */
async function reconcileSetupExecution(rec) {
  if (jenkins.isSetupMock || rec.status !== 'running') return rec;
  if (!rec.setupQueueUrl) {
    const startedAt = new Date(rec.createdAt).getTime();
    if (Number.isFinite(startedAt) && Date.now() - startedAt > 5 * 60 * 1000) {
      return failOnboarding(rec.id, 'DeployHub could not find a Setup Jenkins queue item after five minutes. Check the API logs and start a retry.');
    }
    return rec;
  }
  const checkedAt = progressChecks.get(rec.id) || 0;
  if (Date.now() - checkedAt < 5000) return rec;
  progressChecks.set(rec.id, Date.now());
  try {
    const execution = await jenkins.getSetupExecution(rec.setupQueueUrl, rec.setupBuildUrl, rec.id);
    if (execution.message && execution.message !== rec.setupQueueMessage) {
      await store.updateOnboarding(rec.id, { setupQueueMessage: execution.message });
    }
    if (execution.buildUrl && execution.buildUrl !== rec.setupBuildUrl) {
      await store.updateOnboarding(rec.id, { setupBuildUrl: execution.buildUrl });
    }
    if (execution.state === 'failed') {
      const label = execution.buildNumber ? ` #${execution.buildNumber}` : '';
      return failOnboarding(
        rec.id,
        execution.message || `Setup Jenkins build${label} failed${execution.result ? ` (${execution.result})` : ''}. Open the Jenkins build for its console error.`,
        execution.buildUrl,
      );
    }
    if (execution.state === 'success') {
      await delay(1200);
      const latest = await store.getOnboarding(rec.id);
      if (latest?.status === 'running') {
        return failOnboarding(rec.id, 'Setup Jenkins completed without sending the final verification update to DeployHub.', execution.buildUrl);
      }
      return latest;
    }
    const latest = await store.getOnboarding(rec.id);
    if (latest) await store.updateOnboarding(rec.id, { monitorError: null });
    return latest || rec;
  } catch (err) {
    logger.warn({ requestId: rec.id, error: err.message }, 'could not check setup Jenkins status');
    await store.updateOnboarding(rec.id, { monitorError: `Unable to check Jenkins status: ${err.message}` });
    return store.getOnboarding(rec.id);
  }
}

/** Persists a project after its setup pipeline reports verification success. */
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
    deployMode: cfg.deployMode,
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
  const createdCredentialIds = [];
  try {
    let environments = await withVmNames(cfg.environments);
    if (jenkins.isSetupMock) {
      await setStep(id, 'setup', { status: 'done' });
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

    await setStep(id, 'setup', { status: 'running' });
    const configuredEnvironments = [];
    for (const environment of environments) {
      const envKey = environment.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const credentialPrefix = `deployhub-${id.slice(0, 8)}-${envKey}`;
      const appEnvCredentialId = environment.appEnvContent ? `${credentialPrefix}-app-env` : undefined;
      const dockerEnvCredentialId = environment.dockerEnvContent ? `${credentialPrefix}-docker-env` : undefined;
      if (environment.appEnvContent) {
        await jenkins.createSetupSecretFile(appEnvCredentialId, '.env', environment.appEnvContent, `Temporary DeployHub ${cfg.name} ${environment.name} application environment`);
        createdCredentialIds.push(appEnvCredentialId);
        await store.updateOnboarding(id, { temporaryCredentialIds: [...createdCredentialIds] });
      }
      if (environment.dockerEnvContent) {
        await jenkins.createSetupSecretFile(dockerEnvCredentialId, '.docker.env', environment.dockerEnvContent, `Temporary DeployHub ${cfg.name} ${environment.name} Docker environment`);
        createdCredentialIds.push(dockerEnvCredentialId);
        await store.updateOnboarding(id, { temporaryCredentialIds: [...createdCredentialIds] });
      }
      configuredEnvironments.push({ ...environment, appEnvCredentialId, dockerEnvCredentialId });
    }
    environments = configuredEnvironments;
    // Secret values are not included in REQUEST_JSON or the onboarding record.
    environments = environments.map(({ appEnvContent, dockerEnvContent, ...environment }) => environment);
    const runtimeCfg = { ...cfg, environments };
    const vmMap = new Map((await store.listVms()).map((v) => [v.id, v]));
    const requestPayload = {
      requestId: id,
      operation: runtimeCfg.operation,
      project: { id: runtimeCfg.projectId, name: runtimeCfg.name, stack: runtimeCfg.stack, repoUrl: runtimeCfg.repoUrl, containerized: runtimeCfg.deployMode === 'dockerized', deployMode: runtimeCfg.deployMode },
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
        ansibleVars: ansibleVarsFor(runtimeCfg, e),
      })),
      generatedFiles: {
        '.jenkins/project.yml': generateProjectYml({ ...runtimeCfg, environments: runtimeCfg.operation === 'add-environment'
          ? await withVmNames([...runtimeCfg.existingEnvironments, ...runtimeCfg.environments])
          : environments }),
        Jenkinsfile: generateJenkinsfile({ ...runtimeCfg, environments: runtimeCfg.operation === 'add-environment'
          ? await withVmNames([...runtimeCfg.existingEnvironments, ...runtimeCfg.environments])
          : environments }),
      },
      temporaryCredentialIds: createdCredentialIds,
    };
    const triggered = await jenkins.triggerSetup(config.jenkins.setup.job, {
      DEPLOYHUB_REQUEST_ID: id,
      OPERATION: requestPayload.operation,
      PROJECT_NAME: runtimeCfg.name,
      STACK: runtimeCfg.stack,
      BITBUCKET_CREDENTIAL_ID: config.bitbucket.jenkinsCredentialId,
      DEPLOYHUB_BASE_URL: config.jenkins.deployHubUrl,
      DELIVERY_JENKINS_URL: config.jenkins.delivery.url,
      REQUEST_JSON: JSON.stringify(requestPayload),
    }, { by: 'you' });
    if (!triggered.queueUrl) throw new Error('Jenkins accepted setup-trigger but did not return a queue URL, so DeployHub cannot track the build.');
    await store.updateOnboarding(id, { setupQueueUrl: triggered.queueUrl });
    const execution = await jenkins.waitForSetupBuild(triggered.queueUrl, id, {
      onBuildUrl: (build) => store.updateOnboarding(id, { setupBuildUrl: build.buildUrl, setupQueueMessage: null }),
      onQueueMessage: (message) => store.updateOnboarding(id, { setupQueueMessage: message }),
    });
    if (execution.state === 'failed') {
      const label = execution.buildNumber ? ` #${execution.buildNumber}` : '';
      throw new Error(execution.message || `Setup Jenkins build${label} failed${execution.result ? ` (${execution.result})` : ''}. Open the Jenkins build for its console error.`);
    }
    await delay(1200);
    const latest = await store.getOnboarding(id);
    if (latest?.status === 'running') {
      throw new Error('Setup Jenkins completed without sending the final verification update to DeployHub.');
    }
    if (latest?.status === 'done') {
      await cleanupTemporaryCredentials(id, createdCredentialIds);
    } else if (latest?.status === 'failed') {
      await cleanupTemporaryCredentials(id, createdCredentialIds);
    }
  } catch (err) {
    logger.error({ requestId: id, operation: cfg.operation, stackName: cfg.stack, deployMode: cfg.deployMode, errorName: err.name || 'Error', error: err.message, ...(err.stack ? { stack: err.stack } : {}) }, 'onboarding setup trigger failed');
    await failOnboarding(id, err.message);
  }
}

// POST /api/onboard/confirm — kick off provisioning; returns an id to poll.
router.post(
  '/onboard/confirm',
  asyncHandler(async (req, res) => {
    const cfg = await resolveConfig(req.body);
    const rec = await startOnboarding(cfg);
    res.status(202).json({ onboardingId: rec.id, steps: rec.steps, status: rec.status });
  }),
);

// POST /api/onboard/:id/retry — create a new attempt from a failed request.
router.post(
  '/onboard/:id/retry',
  asyncHandler(async (req, res) => {
    const previous = await store.getOnboarding(req.params.id);
    if (!previous) throw notFoundError('Onboarding request not found');
    if (previous.status !== 'failed') throw badRequest('Only a failed onboarding can be retried');
    if (!previous.config) throw badRequest('This onboarding does not contain a retryable configuration; start it again in the setup wizard.');
    const submittedEnvironments = new Map((Array.isArray(req.body?.environments) ? req.body.environments : [])
      .map((environment) => [environment.name, environment]));
    for (const environment of previous.config.environments || []) {
      const submitted = submittedEnvironments.get(environment.name) || {};
      if (environment.requiresAppEnv && !String(submitted.appEnvContent || '').trim()) {
        throw badRequest(`Re-enter the application .env values for ${environment.name} before retrying`);
      }
      if (environment.requiresDockerEnv && !String(submitted.dockerEnvContent || '').trim()) {
        throw badRequest(`Re-enter the Docker Compose .docker.env values for ${environment.name} before retrying`);
      }
    }
    const retryInput = {
      ...previous.config,
      environments: previous.config.environments.map((environment) => {
        const submitted = submittedEnvironments.get(environment.name) || {};
        return {
          ...environment,
          appEnvContent: String(submitted.appEnvContent || ''),
          dockerEnvContent: String(submitted.dockerEnvContent || ''),
        };
      }),
    };
    const cfg = await resolveConfig(retryInput);
    const rec = await startOnboarding(cfg, {
      retryOf: previous.retryOf || previous.id,
      attempt: Number(previous.attempt || 1) + 1,
    });
    logger.info({ requestId: rec.id, retryOf: previous.id, attempt: rec.attempt }, 'onboarding retry started');
    res.status(202).json({ onboardingId: rec.id, retryOf: previous.id, attempt: rec.attempt, steps: rec.steps, status: rec.status });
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
    const { step, status, message, buildUrl } = req.body || {};
    if (!CALLBACK_STEPS.has(step)) throw badRequest(`step must be one of: ${[...CALLBACK_STEPS].join(', ')}`);
    if (!['running', 'done', 'failed'].includes(status)) throw badRequest('status must be running, done, or failed');
    if (rec.status === 'done' || rec.status === 'failed') {
      return res.json({ ok: true, status: rec.status });
    }

    if (step !== 'setup' && status === 'running') {
      await setStep(rec.id, 'setup', { status: 'done' });
    }
    await setStep(rec.id, step, {
      status,
      ...(message ? { message: String(message).slice(0, 500) } : {}),
      ...(status === 'failed' && message ? { error: String(message).slice(0, 500) } : {}),
    });
    if (buildUrl && typeof buildUrl === 'string') {
      await store.updateOnboarding(rec.id, { setupBuildUrl: buildUrl });
    }
    if (status === 'failed') {
      await store.updateOnboarding(rec.id, {
        status: 'failed',
        error: String(message || `${step} failed`).slice(0, 500),
        failedStep: step,
        failedAt: new Date().toISOString(),
      });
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
  '/onboard/resume',
  asyncHandler(async (_req, res) => {
    let rec = await store.getLatestResumableOnboarding();
    if (!rec) return res.json({ onboarding: null });
    rec = await normalizeLegacySetupFailure(await reconcileSetupExecution(rec));
    res.json({
      onboarding: {
        id: rec.id,
        status: rec.status,
        steps: rec.steps,
        projectId: rec.projectId || null,
        error: rec.error || null,
        failedStep: rec.failedStep || null,
        setupBuildUrl: rec.setupBuildUrl || null,
        monitorError: rec.monitorError || null,
        setupQueueMessage: rec.setupQueueMessage || null,
        retryOf: rec.retryOf || null,
        attempt: rec.attempt || 1,
        config: rec.config || null,
      },
    });
  }),
);

// POST /api/onboard/:id/dismiss — leave a failed attempt and start a different setup.
router.post(
  '/onboard/:id/dismiss',
  asyncHandler(async (req, res) => {
    const rec = await store.getOnboarding(req.params.id);
    if (!rec) throw notFoundError('Onboarding request not found');
    if (rec.status !== 'failed') throw badRequest('Only a failed onboarding can be dismissed');
    await store.updateOnboarding(rec.id, { dismissed: true });
    res.json({ ok: true });
  }),
);

router.get(
  '/onboard/:id/progress',
  asyncHandler(async (req, res) => {
    let rec = await store.getOnboarding(req.params.id);
    if (!rec) throw notFoundError('Onboarding not found');
    rec = await normalizeLegacySetupFailure(await reconcileSetupExecution(rec));
    res.json({
      id: rec.id,
      status: rec.status,
      steps: rec.steps,
      projectId: rec.projectId || null,
      error: rec.error || null,
      failedStep: rec.failedStep || null,
      setupBuildUrl: rec.setupBuildUrl || null,
      monitorError: rec.monitorError || null,
      setupQueueMessage: rec.setupQueueMessage || null,
      retryOf: rec.retryOf || null,
      attempt: rec.attempt || 1,
      config: rec.config || null,
    });
  }),
);

export default router;
