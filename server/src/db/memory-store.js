import { randomUUID } from 'node:crypto';
import { seedProjects, seedVms, seedDeployments } from './seed-data.js';

// In-memory implementation of the DeployHub data store. This is the
// default backend when DATABASE_URL is not set. It mirrors the async
// interface of the Postgres store so routes never care which is active.
export function createMemoryStore() {
  let projects = seedProjects();
  let vms = seedVms();
  let deployments = seedDeployments(projects).map((d) => ({ id: randomUUID(), ...d }));
  const onboardings = new Map();

  /** Returns a deep copy so callers cannot mutate the in-memory store directly. */
  const clone = (v) => (v == null ? v : structuredClone(v));

  return {
    kind: 'memory',

    /** Reports that the in-memory store is available. */
    async health() {
      return true;
    },

    /** Returns all stored projects with their environments. */
    async listProjects() {
      return clone(projects);
    },

    /** Returns one project and its environments, or null when absent. */
    async getProject(id) {
      return clone(projects.find((p) => p.id === id) || null);
    },

    /** Creates a project record and its initial environment records. */
    async createProject(data) {
      const project = {
        id: randomUUID(),
        name: data.name,
        stack: data.stack,
        deployMode: data.deployMode || 'dockerized',
        repoUrl: data.repoUrl,
        bitbucketProject: data.bitbucketProject || null,
        bitbucketRepo: data.bitbucketRepo || null,
        createdAt: new Date().toISOString(),
        lastDeployedBy: null,
        lastDeployedAt: null,
        environments: data.environments.map((e) => ({
          name: e.name,
          vmId: e.vmId,
          jobName: e.jobName,
        })),
      };
      projects = [project, ...projects];
      return clone(project);
    },

    /** Adds environments to an existing project. */
    async addProjectEnvironments(id, environments) {
      const project = projects.find((p) => p.id === id);
      if (!project) return null;
      for (const e of environments) {
        if (project.environments.some((existing) => existing.name === e.name)) continue;
        project.environments.push({ name: e.name, vmId: e.vmId, jobName: e.jobName });
      }
      return clone(project);
    },

    /** Updates a project’s last-deployment metadata. */
    async setProjectDeployMeta(id, { by, at }) {
      const p = projects.find((x) => x.id === id);
      if (p) {
        p.lastDeployedBy = by;
        p.lastDeployedAt = at;
      }
      return clone(p || null);
    },

    /** Returns the configured VM inventory. */
    async listVms() {
      return clone(vms);
    },

    /** Returns a VM by ID, or null when absent. */
    async getVm(id) {
      return clone(vms.find((v) => v.id === id) || null);
    },

    /** Adds a VM to the configured inventory. */
    async createVm(data) {
      const vm = { id: `vm-${randomUUID()}`, status: 'available', ...data };
      vms = [...vms, vm];
      return clone(vm);
    },

    /** Updates a VM’s availability status. */
    async setVmStatus(id, status) {
      const v = vms.find((x) => x.id === id);
      if (v) v.status = status;
      return clone(v || null);
    },

    /** Stores a deployment result for later history and analytics. */
    async recordDeployment(d) {
      const row = { id: randomUUID(), ...d };
      deployments = [row, ...deployments].slice(0, 500);
      return clone(row);
    },

    /** Returns deployment records, optionally filtered by project or date. */
    async listDeployments({ projectId, todayOnly } = {}) {
      let rows = deployments;
      if (projectId) rows = rows.filter((d) => d.projectId === projectId);
      if (todayOnly) {
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        rows = rows.filter((d) => new Date(d.startedAt) >= start);
      }
      return clone(rows);
    },

    /** Stores an onboarding request with its current progress state. */
    async createOnboarding(rec) {
      const row = { id: randomUUID(), createdAt: new Date().toISOString(), ...rec };
      onboardings.set(row.id, row);
      return clone(row);
    },

    /** Returns a stored onboarding request by ID. */
    async getOnboarding(id) {
      return clone(onboardings.get(id) || null);
    },

    /** Finds the newest active or retryable failed onboarding after a lost tracker tab. */
    async getLatestResumableOnboarding() {
      const latest = [...onboardings.values()]
        .filter((row) => ['running', 'failed'].includes(row.status)
          && !row.dismissed
          && Date.now() - new Date(row.createdAt).getTime() < 48 * 60 * 60 * 1000)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
      return clone(latest || null);
    },

    /** Applies a partial update to an onboarding request. */
    async updateOnboarding(id, patch) {
      const row = onboardings.get(id);
      if (!row) return null;
      Object.assign(row, patch);
      return clone(row);
    },
  };
}
