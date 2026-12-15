import config from '../config.js';
import * as mock from './mockJenkins.js';

const setup = config.jenkins.setup;
const delivery = config.jenkins.delivery;
export const isSetupMock = config.mock.setupJenkins;
export const isDeliveryMock = config.mock.deliveryJenkins;
// Kept as the dashboard's integration mode until the UI exposes both controllers.
export const isMock = isDeliveryMock;

function authHeader(target) {
  return `Basic ${Buffer.from(`${target.user}:${target.token}`).toString('base64')}`;
}

function jobUrl(target, jobName, suffix = '') {
  const jobPath = jobName.split('/').filter(Boolean).map((part) => `/job/${encodeURIComponent(part)}`).join('');
  return `${target.url.replace(/\/+$/, '')}${jobPath}${suffix}`;
}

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

export async function createSetupSecretFile(id, fileName, contents, description) {
  if (isSetupMock) return { id };
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(id)) throw new Error('Invalid generated Jenkins credential id');
  if (!['.env', '.docker.env'].includes(fileName)) throw new Error('Unsupported environment credential file name');
  const secretBytes = Buffer.from(String(contents), 'utf8').toString('base64');
  const escapeXml = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const xml = `<org.jenkinsci.plugins.plaincredentials.impl.FileCredentialsImpl plugin="plain-credentials"><scope>GLOBAL</scope><id>${escapeXml(id)}</id><description>${escapeXml(description)}</description><fileName>${escapeXml(fileName)}</fileName><secretBytes>{${secretBytes}}</secretBytes></org.jenkinsci.plugins.plaincredentials.impl.FileCredentialsImpl>`;
  const headers = { Authorization: authHeader(setup), 'Content-Type': 'application/xml', ...(await crumb(setup)) };
  const response = await fetch(`${setup.url.replace(/\/+$/, '')}/credentials/store/system/domain/_/createCredentials`, {
    method: 'POST', headers, body: xml,
  });
  if (!response.ok || response.redirected) throw new Error(`Setup Jenkins ${response.status} creating a temporary ${fileName} credential`);
  return { id };
}

export async function deleteSetupCredential(id) {
  if (isSetupMock || !/^[A-Za-z0-9_.-]{1,128}$/.test(id)) return;
  const headers = { Authorization: authHeader(setup), ...(await crumb(setup)) };
  const response = await fetch(`${setup.url.replace(/\/+$/, '')}/credentials/store/system/domain/_/credential/${encodeURIComponent(id)}/doDelete`, {
    method: 'POST', headers,
  });
  if ((!response.ok && response.status !== 404) || response.redirected) throw new Error(`Setup Jenkins ${response.status} deleting a temporary credential`);
}

async function liveGetBuild(jobName) {
  const res = await fetch(jobUrl(delivery, jobName, '/lastBuild/api/json'), {
    headers: { Authorization: authHeader(delivery) },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Delivery Jenkins ${res.status} fetching build for ${jobName}`);
  return res.json();
}

async function liveGetConsole(jobName) {
  const res = await fetch(jobUrl(delivery, jobName, '/lastBuild/consoleText'), {
    headers: { Authorization: authHeader(delivery) },
  });
  if (res.status === 404) return '';
  if (!res.ok) throw new Error(`Delivery Jenkins ${res.status} fetching console for ${jobName}`);
  return res.text();
}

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

export async function getStatus(jobName) {
  const hit = statusCache.get(jobName);
  if (hit && Date.now() - hit.at < STATUS_TTL_MS) return hit.value;
  const raw = isDeliveryMock ? mock.getBuild(jobName) : await liveGetBuild(jobName);
  const value = normalize(raw);
  statusCache.set(jobName, { at: Date.now(), value });
  return value;
}

export async function getConsole(jobName) {
  return isDeliveryMock ? mock.getConsole(jobName) : liveGetConsole(jobName);
}

export async function triggerBuild(jobName, { by } = {}) {
  statusCache.delete(jobName);
  return isDeliveryMock ? mock.trigger(jobName, { by }) : liveTrigger(delivery, jobName);
}

export async function triggerSetup(jobName, params, { by } = {}) {
  if (isSetupMock) return mock.triggerWithParameters(jobName, params, { by });
  return liveTrigger(setup, jobName, params);
}
