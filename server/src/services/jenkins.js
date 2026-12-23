import config from '../config.js';
import * as mock from './mockJenkins.js';

const setup = config.jenkins.setup;
const delivery = config.jenkins.delivery;
export const isSetupMock = config.mock.setupJenkins;
export const isDeliveryMock = config.mock.deliveryJenkins;
// Kept as the dashboard's integration mode until the UI exposes both controllers.
export const isMock = isDeliveryMock;

/** Builds the Basic Authorization header for the configured integration account. */
function authHeader(target) {
  return `Basic ${Buffer.from(`${target.user}:${target.token}`).toString('base64')}`;
}

/** Builds a Jenkins job URL, encoding each folder and job name segment. */
function jobUrl(target, jobName, suffix = '') {
  const jobPath = jobName.split('/').filter(Boolean).map((part) => `/job/${encodeURIComponent(part)}`).join('');
  return `${target.url.replace(/\/+$/, '')}${jobPath}${suffix}`;
}

/** Fetches Jenkins’ CSRF crumb header; returns an empty header set when crumbs are unavailable. */
async function crumb(target) {
  try {
    const res = await fetch(`${target.url.replace(/\/+$/, '')}/crumbIssuer/api/json`, {
      headers: { Authorization: authHeader(target) },
    });
    if (!res.ok) return {};
    const data = await res.json();
    return { [data.crumbRequestField]: data.crumb };
  } catch {
    return {};
  }
}

/** Creates a temporary Jenkins Secret file credential for an onboarding env file. */
export async function createSetupSecretFile(id, fileName, contents, description) {
  if (isSetupMock) return { id };
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(id)) throw new Error('Invalid generated Jenkins credential id');
  if (!['.env', '.docker.env'].includes(fileName)) throw new Error('Unsupported environment credential file name');
  const secretBytes = Buffer.from(String(contents), 'utf8').toString('base64');

  /** Escapes XML-sensitive characters before inserting values into the Jenkins credential payload. */
  const escapeXml = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const xml = `<org.jenkinsci.plugins.plaincredentials.impl.FileCredentialsImpl plugin="plain-credentials"><scope>GLOBAL</scope><id>${escapeXml(id)}</id><description>${escapeXml(description)}</description><fileName>${escapeXml(fileName)}</fileName><secretBytes>{${secretBytes}}</secretBytes></org.jenkinsci.plugins.plaincredentials.impl.FileCredentialsImpl>`;
  const headers = { Authorization: authHeader(setup), 'Content-Type': 'application/xml', ...(await crumb(setup)) };
  const response = await fetch(`${setup.url.replace(/\/+$/, '')}/credentials/store/system/domain/_/createCredentials`, {
    method: 'POST', headers, body: xml,
  });
  if (!response.ok || response.redirected) throw new Error(`Setup Jenkins ${response.status} creating a temporary ${fileName} credential`);
  return { id };
}

/** Deletes a temporary Jenkins credential after setup. */
export async function deleteSetupCredential(id) {
  if (isSetupMock || !/^[A-Za-z0-9_.-]{1,128}$/.test(id)) return;
  const headers = { Authorization: authHeader(setup), ...(await crumb(setup)) };
  const response = await fetch(`${setup.url.replace(/\/+$/, '')}/credentials/store/system/domain/_/credential/${encodeURIComponent(id)}/doDelete`, {
    method: 'POST', headers,
  });
  if ((!response.ok && response.status !== 404) || response.redirected) throw new Error(`Setup Jenkins ${response.status} deleting a temporary credential`);
}

/** Fetches the latest build metadata from the Delivery Jenkins controller. */
async function liveGetBuild(jobName) {
  const res = await fetch(jobUrl(delivery, jobName, '/lastBuild/api/json'), {
    headers: { Authorization: authHeader(delivery) },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Delivery Jenkins ${res.status} fetching build for ${jobName}`);
  return res.json();
}

/** Fetches the latest build’s plain-text console output from Delivery Jenkins. */
async function liveGetConsole(jobName) {
  const res = await fetch(jobUrl(delivery, jobName, '/lastBuild/consoleText'), {
    headers: { Authorization: authHeader(delivery) },
  });
  if (res.status === 404) return '';
  if (!res.ok) throw new Error(`Delivery Jenkins ${res.status} fetching console for ${jobName}`);
  return res.text();
}

/** Queues a Jenkins build, with parameters when supplied, and returns its queue URL. */
async function liveTrigger(target, jobName, params) {
  const endpoint = params ? '/buildWithParameters' : '/build';
  const headers = { Authorization: authHeader(target), ...(await crumb(target)) };
  const options = { method: 'POST', headers };
  if (params) {
    options.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    options.body = new URLSearchParams(params).toString();
  }
  const res = await fetch(jobUrl(target, jobName, endpoint), options);
  if (!res.ok && res.status !== 201 && res.status !== 202) {
    throw new Error(`Jenkins ${res.status} triggering ${jobName}`);
  }
  const queueUrl = res.headers.get('location');
  return { queued: true, queueUrl };
}

/** Converts Jenkins build metadata into the status shape used by the API and UI. */
function normalize(raw) {
  if (!raw) return { status: 'unknown', buildNumber: null, durationMs: 0, timestamp: null, triggeredBy: null, building: false };
  const building = Boolean(raw.building);
  let status = 'unknown';
  if (building) status = 'running';
  else if (raw.result === 'SUCCESS') status = 'success';
  else if (raw.result === 'FAILURE' || raw.result === 'UNSTABLE') status = 'failed';
  else if (raw.result === 'ABORTED') status = 'unknown';
  const cause = raw.actions?.find((a) => a?.causes)?.causes?.[0];
  const durationMs = building ? Math.max(0, Date.now() - raw.timestamp) : raw.duration || 0;
  return {
    status,
    buildNumber: raw.number ?? null,
    durationMs,
    timestamp: raw.timestamp ?? null,
    triggeredBy: cause?.userName || null,
    building,
  };
}

const statusCache = new Map();
const STATUS_TTL_MS = 2500;

// Use the configured controller origin when following URLs returned by Jenkins.
// Local Jenkins often returns `localhost` even though the API container needs
// to reach the same host through `host.docker.internal`.
function controllerUrl(target, reference) {
  const parsed = new URL(reference, `${target.url.replace(/\/+$/, '')}/`);
  const base = new URL(target.url);
  return `${base.origin}${parsed.pathname}${parsed.search}`;
}

/** Fetches a Jenkins JSON endpoint and turns non-success responses into useful errors. */
async function liveJson(target, reference, action) {
  const res = await fetch(controllerUrl(target, reference), {
    headers: { Authorization: authHeader(target) },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Jenkins ${res.status} ${action}`);
  return res.json();
}

/** Resolves a Setup Jenkins queue item or build into a normalized execution state. */
export async function getSetupExecution(queueUrl, buildUrl, requestId) {
  if (buildUrl) {
    const build = await liveJson(setup, `${buildUrl.replace(/\/+$/, '')}/api/json?tree=number,building,result,url`, 'checking setup build status');
    return {
      state: build.building ? 'running' : build.result === 'SUCCESS' ? 'success' : 'failed',
      buildNumber: build.number ?? null,
      buildUrl: controllerUrl(setup, build.url || buildUrl),
      result: build.result || null,
    };
  }
  if (!queueUrl) throw new Error('Jenkins did not return a queue URL for setup-trigger');
  let item;
  try {
    item = await liveJson(setup, `${queueUrl.replace(/\/+$/, '')}/api/json?tree=cancelled,why,executable[number,url]`, 'checking setup queue status');
  } catch (err) {
    if (!String(err.message).includes('Jenkins 404') || !requestId) throw err;
    // Jenkins removes completed queue items. Match the request parameter on the
    // latest build so an API restart can still recover a finished build result.
    const lastBuildUrl = jobUrl(setup, setup.job, '/lastBuild/api/json?tree=number,building,result,url,actions[parameters[name,value]]');
    const build = await liveJson(setup, lastBuildUrl, 'recovering setup build status');
    const params = build.actions?.flatMap((action) => action.parameters || []) || [];
    const buildRequestId = params.find((parameter) => parameter.name === 'DEPLOYHUB_REQUEST_ID')?.value;
    if (buildRequestId !== requestId) {
      return { state: 'failed', result: 'NOT_FOUND', message: 'Jenkins no longer has the queued setup request.' };
    }
    return {
      state: build.building ? 'running' : build.result === 'SUCCESS' ? 'success' : 'failed',
      buildNumber: build.number ?? null,
      buildUrl: controllerUrl(setup, build.url || lastBuildUrl),
      result: build.result || null,
    };
  }
  if (item.cancelled) return { state: 'failed', result: 'CANCELLED', message: item.why || 'Jenkins cancelled the queued setup.' };
  const queueReason = String(item.why || '');
  if (/no nodes? with the label|no online nodes? with the label|label .+ does not exist/i.test(queueReason)) {
    return { state: 'failed', result: 'NO_AGENT', message: `Jenkins cannot schedule setup-trigger: ${queueReason}` };
  }
  if (item.executable?.url) {
    return {
      state: 'running',
      buildNumber: item.executable.number ?? null,
      buildUrl: controllerUrl(setup, item.executable.url),
      result: null,
    };
  }
  return { state: 'queued', buildNumber: null, buildUrl: null, result: null, message: queueReason || null };
}

/** Checks a Jenkins REST endpoint and returns its JSON response or an actionable error. */
async function setupJson(path, operation) {
  const res = await fetch(`${setup.url.replace(/\/+$/, '')}${path}`, {
    headers: { Authorization: authHeader(setup) },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Setup Jenkins ${res.status} ${operation}`);
  return res.json();
}

/** Checks agents, seed jobs, and credential IDs needed before an onboarding request starts. */
export async function checkSetupPrerequisites({ requiredLabels = [], requiredCredentials = [], requiredJobs = [] } = {}) {
  const url = `${setup.url.replace(/\/+$/, '')}/computer/api/json?tree=computer[displayName,offline,temporarilyOffline,assignedLabels[name]]`;
  const res = await fetch(url, {
    headers: { Authorization: authHeader(setup) },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Setup Jenkins ${res.status} checking its Ansible agent`);
  const data = await res.json();
  const nodes = data.computer || [];
  const issues = [];
  const missingLabels = requiredLabels.filter((requiredLabel) => !nodes.some((node) =>
    !node.offline && !node.temporarilyOffline
    && (node.displayName === requiredLabel || (node.assignedLabels || []).some((label) => label.name === requiredLabel))));
  if (missingLabels.length) {
    const available = nodes.map((node) => `${node.displayName}${node.offline || node.temporarilyOffline ? ' (offline)' : ''}`).join(', ');
    const setupMissing = missingLabels.includes('deployhub-ansible');
    issues.push(`no online node for label(s): ${missingLabels.join(', ')}. Available nodes: ${available || 'none'}.${setupMissing ? ' Configure an online setup node with Ansible, Git, Python, SSH, and curl.' : ' Bring each selected existing VM agent online or choose a new VM and register its agent during setup.'}`);
  }

  if (requiredCredentials.length) {
    const data = await setupJson('/credentials/store/system/domain/_/api/json?tree=credentials[id,typeName]', 'checking required credentials');
    const credentials = new Map((data.credentials || []).map((credential) => [credential.id, credential.typeName]));
    const missing = requiredCredentials.filter(({ id, type }) => {
      const typeName = credentials.get(id);
      if (!typeName) return true;
      return type === 'ssh' ? !typeName.toLowerCase().includes('ssh username with private key')
        : type === 'usernamePassword' ? !typeName.toLowerCase().includes('username with password') : false;
    });
    if (missing.length) issues.push(`missing required credential(s) or wrong credential type: ${missing.map(({ id, type }) => `${id} (${type})`).join(', ')}.`);
  }

  for (const jobName of requiredJobs) {
    try {
      await setupJson(`/job/${encodeURIComponent(jobName)}/api/json?tree=name`, `checking required job '${jobName}'`);
    } catch (err) {
      if (String(err.message).includes(' 404 ')) issues.push(`job '${jobName}' does not exist; run the Job DSL seed job to create it before onboarding.`);
      else throw err;
    }
  }
  if (issues.length) throw new Error(`Setup Jenkins preflight failed: ${issues.join(' ')}`);
  return { ready: true };
}

/** Checks the executor label required by the Setup pipeline before queuing a request. */
export async function checkSetupAgentReady(requiredLabel = 'deployhub-ansible') {
  return checkSetupPrerequisites({ requiredLabels: [requiredLabel] });
}

/** Waits for a queued Setup Jenkins build to finish, forwarding its build URL when known. */
export async function waitForSetupBuild(queueUrl, requestId, { onBuildUrl, onQueueMessage, timeoutMs = 3 * 60 * 60 * 1000 + 5 * 60 * 1000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let buildUrl = null;
  let lastMonitorError = null;
  while (Date.now() < deadline) {
    try {
      const execution = await getSetupExecution(queueUrl, buildUrl, requestId);
      lastMonitorError = null;
      if (execution.buildUrl && execution.buildUrl !== buildUrl) {
        buildUrl = execution.buildUrl;
        await onBuildUrl?.(execution);
      }
      if (execution.message) await onQueueMessage?.(execution.message);
      if (execution.state === 'success' || execution.state === 'failed') return execution;
    } catch (err) {
      // A brief controller/network interruption should not falsely fail a build.
      lastMonitorError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  if (lastMonitorError) throw new Error(`Timed out monitoring Setup Jenkins: ${lastMonitorError.message}`);
  throw new Error('Setup Jenkins build did not finish within three hours. Check the Jenkins console output.');
}

/** Returns cached or current status for a Delivery Jenkins job. */
export async function getStatus(jobName) {
  const hit = statusCache.get(jobName);
  if (hit && Date.now() - hit.at < STATUS_TTL_MS) return hit.value;
  const raw = isDeliveryMock ? mock.getBuild(jobName) : await liveGetBuild(jobName);
  const value = normalize(raw);
  statusCache.set(jobName, { at: Date.now(), value });
  return value;
}

/** Returns the latest console output from mock or live Delivery Jenkins. */
export async function getConsole(jobName) {
  return isDeliveryMock ? mock.getConsole(jobName) : liveGetConsole(jobName);
}

/** Starts a normal Delivery Jenkins build and invalidates the cached status. */
export async function triggerBuild(jobName, { by } = {}) {
  statusCache.delete(jobName);
  return isDeliveryMock ? mock.trigger(jobName, { by }) : liveTrigger(delivery, jobName);
}

/** Starts the parameterized Setup Jenkins onboarding job. */
export async function triggerSetup(jobName, params, { by } = {}) {
  if (isSetupMock) return mock.triggerWithParameters(jobName, params, { by });
  return liveTrigger(setup, jobName, params);
}
