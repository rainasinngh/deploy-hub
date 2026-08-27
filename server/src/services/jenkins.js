import config from '../config.js';
import * as mock from './mockJenkins.js';

const USE_MOCK = config.mock.jenkins;
const BASE = config.jenkins.url.replace(/\/+$/, '');

function authHeader() {
  const token = Buffer.from(`${config.jenkins.user}:${config.jenkins.token}`).toString('base64');
  return `Basic ${token}`;
}

// Jenkins CSRF crumb (needed for POST on many installs). Best-effort:
// if the crumb issuer is disabled we simply proceed without it.
async function crumb() {
  try {
    const res = await fetch(`${BASE}/crumbIssuer/api/json`, {
      headers: { Authorization: authHeader() },
    });
    if (!res.ok) return {};
    const data = await res.json();
    return { [data.crumbRequestField]: data.crumb };
  } catch {
    return {};
  }
}

function jobPath(jobName) {
  return encodeURIComponent(jobName);
}

// ── Live Jenkins REST calls ──────────────────────────────────────
async function liveGetBuild(jobName) {
  const res = await fetch(`${BASE}/job/${jobPath(jobName)}/lastBuild/api/json`, {
    headers: { Authorization: authHeader() },
  });
  if (res.status === 404) return null; // never built
  if (!res.ok) throw new Error(`Jenkins ${res.status} fetching build for ${jobName}`);
  return res.json();
}

async function liveGetConsole(jobName) {
  const res = await fetch(`${BASE}/job/${jobPath(jobName)}/lastBuild/consoleText`, {
    headers: { Authorization: authHeader() },
  });
  if (res.status === 404) return '';
  if (!res.ok) throw new Error(`Jenkins ${res.status} fetching console for ${jobName}`);
  return res.text();
}

async function liveTrigger(jobName) {
  const res = await fetch(`${BASE}/job/${jobPath(jobName)}/build`, {
    method: 'POST',
    headers: { Authorization: authHeader(), ...(await crumb()) },
  });
  if (!res.ok && res.status !== 201) throw new Error(`Jenkins ${res.status} triggering ${jobName}`);
  return { queued: true };
}

async function liveTriggerWithParameters(jobName, params) {
  const body = new URLSearchParams(params).toString();
  const res = await fetch(`${BASE}/job/${jobPath(jobName)}/buildWithParameters`, {
    method: 'POST',
    headers: {
      Authorization: authHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(await crumb()),
    },
    body,
  });
  if (!res.ok && res.status !== 201) throw new Error(`Jenkins ${res.status} triggering ${jobName}`);
  return { queued: true };
}

// ── Normalization ────────────────────────────────────────────────
// Turns a raw Jenkins build object into the compact shape the UI uses.
function normalize(raw) {
  if (!raw) return { status: 'unknown', buildNumber: null, durationMs: 0, timestamp: null, triggeredBy: null, building: false };
  const building = Boolean(raw.building);
  let status = 'unknown';
  if (building) status = 'running';
  else if (raw.result === 'SUCCESS') status = 'success';
  else if (raw.result === 'FAILURE' || raw.result === 'UNSTABLE') status = 'failed';
  else if (raw.result === 'ABORTED') status = 'unknown';

  const cause = raw.actions?.find((a) => a?.causes)?.causes?.[0];
  const triggeredBy = cause?.userName || null;
  const durationMs = building ? Math.max(0, Date.now() - raw.timestamp) : raw.duration || 0;

  return { status, buildNumber: raw.number ?? null, durationMs, timestamp: raw.timestamp ?? null, triggeredBy, building };
}

// ── Tiny TTL cache for status ────────────────────────────────────
// The dashboard polls every 10s across many environments; this keeps
// bursts from turning into a storm of identical Jenkins requests.
const statusCache = new Map();
const STATUS_TTL_MS = 2500;

async function rawBuild(jobName) {
  return USE_MOCK ? mock.getBuild(jobName) : liveGetBuild(jobName);
}

export async function getStatus(jobName) {
  const hit = statusCache.get(jobName);
  if (hit && Date.now() - hit.at < STATUS_TTL_MS) return hit.value;
  const value = normalize(await rawBuild(jobName));
  statusCache.set(jobName, { at: Date.now(), value });
  return value;
}

export async function getConsole(jobName) {
  return USE_MOCK ? mock.getConsole(jobName) : liveGetConsole(jobName);
}

export async function triggerBuild(jobName, { by } = {}) {
  statusCache.delete(jobName);
  return USE_MOCK ? mock.trigger(jobName, { by }) : liveTrigger(jobName);
}

export async function triggerSetup(jobName, params, { by } = {}) {
  return USE_MOCK ? mock.triggerWithParameters(jobName, params, { by }) : liveTriggerWithParameters(jobName, params);
}

export const isMock = USE_MOCK;
