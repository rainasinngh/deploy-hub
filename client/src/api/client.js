// Thin API client. In dev, Vite proxies /api to the Express server.
// For production, set VITE_API_BASE to the API origin.
const BASE = import.meta.env.VITE_API_BASE || '';

/** Sends an API request and converts non-success responses into actionable errors. */
async function request(path, options = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    err.requestId = data?.requestId || res.headers.get('x-request-id') || null;
    throw err;
  }
  return data;
}

/** Serializes a request body and sends it with the shared API client. */
const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body || {}) });
export const api = {
  health: () => request('/health'),
  config: () => request('/config'),

  stats: () => request('/stats'),
  projects: () => request('/projects'),
  project: (id) => request(`/projects/${id}`),
  deploy: (id, environment) => post(`/projects/${id}/deploy`, { environment }),
  logs: (id, env) => request(`/projects/${id}/environments/${encodeURIComponent(env)}/logs`),

  vms: () => request('/vms'),
  createVm: (vm) => post('/vms', vm),
  deployments: (todayOnly) => request(`/deployments${todayOnly ? '?today=1' : ''}`),

  onboard: {
    validateRepo: (repoUrl) => post('/onboard/validate-repo', { repoUrl }),
    detectStack: (repoUrl) => post('/onboard/detect-stack', { repoUrl }),
    preview: (cfg) => post('/onboard/preview', cfg),
    confirm: (cfg) => post('/onboard/confirm', cfg),
    retry: (id, cfg) => post(`/onboard/${id}/retry`, cfg),
    dismiss: (id) => post(`/onboard/${id}/dismiss`),
    progress: (id) => request(`/onboard/${id}/progress`),
    resume: () => request('/onboard/resume'),
  },
};
