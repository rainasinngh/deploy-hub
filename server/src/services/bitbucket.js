import config from '../config.js';
import * as mock from './mockBitbucket.js';

const USE_MOCK = config.mock.bitbucket;
const BASE = config.bitbucket.url.replace(/\/+$/, '');

function authHeader() {
  const { user, token } = config.bitbucket;
  if (user) {
    return `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`;
  }
  // HTTP access token without a username → Bearer.
  return `Bearer ${token}`;
}

// Accepts the common Bitbucket Server URL shapes:
//   https://host/scm/PROJ/repo.git
//   https://host/projects/PROJ/repos/repo/browse
//   https://host/projects/PROJ/repos/repo
export function parseRepoUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const clean = url.trim();

  let m = clean.match(/\/scm\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i);
  if (m) return { project: m[1].toUpperCase(), repo: m[2] };

  m = clean.match(/\/projects\/([^/]+)\/repos\/([^/]+)/i);
  if (m) return { project: m[1].toUpperCase(), repo: m[2] };

  return null;
}

// ── Live Bitbucket REST 1.0 calls ────────────────────────────────
async function liveValidateRepo(project, repo) {
  const res = await fetch(`${BASE}/rest/api/1.0/projects/${project}/repos/${repo}`, {
    headers: { Authorization: authHeader() },
  });
  if (res.status === 404) return { valid: false, status: 404, message: 'Repository not found' };
  if (!res.ok) throw new Error(`Bitbucket ${res.status} validating ${project}/${repo}`);
  const data = await res.json();
  return {
    valid: true,
    project,
    repo,
    name: data.name || repo,
    slug: data.slug || repo,
    scmId: data.scmId || 'git',
    defaultBranch: data.defaultBranch || 'main',
  };
}

async function liveListFiles(project, repo) {
  const res = await fetch(`${BASE}/rest/api/1.0/projects/${project}/repos/${repo}/files?limit=1000`, {
    headers: { Authorization: authHeader() },
  });
  if (!res.ok) throw new Error(`Bitbucket ${res.status} listing files for ${project}/${repo}`);
  const data = await res.json();
  return data.values || [];
}

async function liveCommitFile(project, repo, path, content, message, branch = 'main') {
  const form = new FormData();
  form.append('content', content);
  form.append('message', message);
  form.append('branch', branch);
  const res = await fetch(
    `${BASE}/rest/api/1.0/projects/${project}/repos/${repo}/browse/${path}`,
    { method: 'PUT', headers: { Authorization: authHeader() }, body: form },
  );
  if (!res.ok) throw new Error(`Bitbucket ${res.status} committing ${path}`);
  const data = await res.json().catch(() => ({}));
  return { committed: true, path, commitId: data.id || null };
}

// ── Public interface (mock or live) ──────────────────────────────
export async function validateRepo(project, repo) {
  return USE_MOCK ? mock.validateRepo(project, repo) : liveValidateRepo(project, repo);
}

export async function listFiles(project, repo) {
  return USE_MOCK ? mock.listFiles(project, repo) : liveListFiles(project, repo);
}

export async function commitFile(project, repo, path, content, message, branch = 'main') {
  return USE_MOCK
    ? mock.commitFile(project, repo, path, content, message)
    : liveCommitFile(project, repo, path, content, message, branch);
}

export const isMock = USE_MOCK;
