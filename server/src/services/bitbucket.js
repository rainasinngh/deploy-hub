import config from '../config.js';
import * as mock from './mockBitbucket.js';

const USE_MOCK = config.mock.bitbucket;
const BASE = config.bitbucket.url.replace(/\/+$/, '');

// Bitbucket Cloud (bitbucket.org) and Bitbucket Server/Data Center are
// different products with different APIs and different URL shapes
// (workspace/repo vs project/repo). Detect which one BITBUCKET_URL points
// at so we call the right API — the API host is always api.bitbucket.org
// for Cloud, regardless of what BITBUCKET_URL itself is set to.
export const isCloud = /bitbucket\.org/i.test(BASE);
const CLOUD_API = 'https://api.bitbucket.org/2.0';

/** Builds the Basic Authorization header for the configured integration account. */
function authHeader() {
  const { user, token } = config.bitbucket;
  if (user) {
    return `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`;
  }
  // HTTP access token without a username → Bearer.
  return `Bearer ${token}`;
}

// Accepts both Bitbucket Cloud and Server/Data Center repo URL shapes:
//   Cloud:  https://bitbucket.org/workspace/repo.git
//           git@bitbucket.org:workspace/repo.git
//   Server: https://host/scm/PROJ/repo.git
//           https://host/projects/PROJ/repos/repo
export function parseRepoUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const clean = url.trim();

  if (isCloud) {
    // SSH: git@bitbucket.org:workspace/repo.git
    let m = clean.match(/^git@bitbucket\.org:([^/]+)\/([^/]+?)(?:\.git)?\/?$/i);
    if (m) return { project: m[1], repo: m[2] };

    // HTTPS: https://[user@]bitbucket.org/workspace/repo[.git][/anything]
    m = clean.match(/bitbucket\.org\/(?:[^/@]+@)?([^/]+)\/([^/]+?)(?:\.git)?(?:\/.*)?$/i);
    if (m) return { project: m[1], repo: m[2] };

    return null;
  }

  let m = clean.match(/\/scm\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i);
  if (m) return { project: m[1].toUpperCase(), repo: m[2] };

  m = clean.match(/\/projects\/([^/]+)\/repos\/([^/]+)/i);
  if (m) return { project: m[1].toUpperCase(), repo: m[2] };

  return null;
}

// ── Live Bitbucket Cloud REST 2.0 calls ──────────────────────────
async function cloudGetRepo(workspace, repoSlug) {
  const res = await fetch(`${CLOUD_API}/repositories/${workspace}/${repoSlug}`, {
    headers: { Authorization: authHeader() },
  });
  return res;
}

/** Validates a Bitbucket Cloud repository and returns its default branch details. */
async function cloudValidateRepo(workspace, repoSlug) {
  const res = await cloudGetRepo(workspace, repoSlug);
  if (res.status === 404) return { valid: false, status: 404, message: 'Repository not found' };
  if (res.status === 401 || res.status === 403) {
    return { valid: false, status: res.status, message: 'Bitbucket rejected the credentials (check BITBUCKET_USER/BITBUCKET_TOKEN).' };
  }
  if (!res.ok) throw new Error(`Bitbucket ${res.status} validating ${workspace}/${repoSlug}`);
  const data = await res.json();
  return {
    valid: true,
    project: workspace,
    repo: repoSlug,
    name: data.name || repoSlug,
    slug: data.slug || repoSlug,
    scmId: data.scm || 'git',
    defaultBranch: data.mainbranch?.name || 'main',
  };
}

/** Lists Bitbucket Cloud files recursively for a branch, following pagination. */
async function cloudListFiles(workspace, repoSlug, requestedBranch) {
  const repoRes = await cloudGetRepo(workspace, repoSlug);
  if (!repoRes.ok) throw new Error(`Bitbucket ${repoRes.status} fetching ${workspace}/${repoSlug}`);
  const repoData = await repoRes.json();
  const branch = requestedBranch || repoData.mainbranch?.name || 'main';
  const ref = encodeURIComponent(branch);
  let nextUrl = `${CLOUD_API}/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(repoSlug)}/src/${ref}/?pagelen=100&max_depth=3`;
  const paths = [];
  while (nextUrl) {
    const res = await fetch(nextUrl, { headers: { Authorization: authHeader() } });
    if (!res.ok) throw new Error(`Bitbucket ${res.status} listing files for ${workspace}/${repoSlug} at ${branch}`);
    const data = await res.json();
    paths.push(...(data.values || []).map((entry) => entry.path));
    if (data.next) {
      const next = new URL(data.next);
      if (next.origin !== CLOUD_API) throw new Error('Bitbucket returned an unexpected pagination host');
      nextUrl = next.toString();
    } else nextUrl = null;
  }
  return paths;
}

/** Commits one generated file to the requested Bitbucket Cloud branch. */
async function cloudCommitFile(workspace, repoSlug, path, content, message, branch = 'main') {
  const form = new FormData();
  form.append(path, content);
  form.append('message', message);
  form.append('branch', branch);
  const res = await fetch(`${CLOUD_API}/repositories/${workspace}/${repoSlug}/src`, {
    method: 'POST',
    headers: { Authorization: authHeader() },
    body: form,
  });
  if (!res.ok) throw new Error(`Bitbucket ${res.status} committing ${path}`);
  return { committed: true, path, commitId: null };
}

// ── Live Bitbucket Server/Data Center REST 1.0 calls ─────────────
async function serverValidateRepo(project, repo) {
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

/** Lists Bitbucket Server files for a branch. */
async function serverListFiles(project, repo, branch) {
  const params = new URLSearchParams({ limit: '1000' });
  if (branch) params.set('at', `refs/heads/${branch}`);
  const res = await fetch(`${BASE}/rest/api/1.0/projects/${project}/repos/${repo}/files?${params}`, {
    headers: { Authorization: authHeader() },
  });
  if (!res.ok) throw new Error(`Bitbucket ${res.status} listing files for ${project}/${repo}${branch ? ` at ${branch}` : ''}`);
  const data = await res.json();
  return data.values || [];
}

/** Commits one generated file to a Bitbucket Server repository branch. */
async function serverCommitFile(project, repo, path, content, message, branch = 'main') {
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

/** Selects the live repository validation path for Cloud or Server Bitbucket. */
async function liveValidateRepo(project, repo) {
  return isCloud ? cloudValidateRepo(project, repo) : serverValidateRepo(project, repo);
}

/** Selects the live recursive file listing path for Cloud or Server Bitbucket. */
async function liveListFiles(project, repo, branch) {
  return isCloud ? cloudListFiles(project, repo, branch) : serverListFiles(project, repo, branch);
}

/** Selects the live file commit path for Cloud or Server Bitbucket. */
async function liveCommitFile(project, repo, path, content, message, branch) {
  return isCloud
    ? cloudCommitFile(project, repo, path, content, message, branch)
    : serverCommitFile(project, repo, path, content, message, branch);
}

// ── Public interface (mock or live) ──────────────────────────────
export async function validateRepo(project, repo) {
  return USE_MOCK ? mock.validateRepo(project, repo) : liveValidateRepo(project, repo);
}

/** Lists repository files through mock data or the configured Bitbucket API. */
export async function listFiles(project, repo, branch) {
  return USE_MOCK ? mock.listFiles(project, repo) : liveListFiles(project, repo, branch);
}

/** Commits generated configuration through mock data or the configured Bitbucket API. */
export async function commitFile(project, repo, path, content, message, branch = 'main') {
  return USE_MOCK
    ? mock.commitFile(project, repo, path, content, message)
    : liveCommitFile(project, repo, path, content, message, branch);
}

export const isMock = USE_MOCK;
