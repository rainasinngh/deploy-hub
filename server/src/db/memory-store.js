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

  const clone = (v) => (v == null ? v : structuredClone(v));

  return {
    kind: 'memory',

    async listProjects() {
      return clone(projects);
    },

    async getProject(id) {
      return clone(projects.find((p) => p.id === id) || null);
    },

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

    async addProjectEnvironments(id, environments) {
      const project = projects.find((p) => p.id === id);
      if (!project) return null;
      for (const e of environments) {
        if (project.environments.some((existing) => existing.name === e.name)) continue;
        project.environments.push({ name: e.name, vmId: e.vmId, jobName: e.jobName });
      }
      return clone(project);
    },

    async setProjectDeployMeta(id, { by, at }) {
      const p = projects.find((x) => x.id === id);
      if (p) {
        p.lastDeployedBy = by;
        p.lastDeployedAt = at;
      }
      return clone(p || null);
    },

    async listVms() {
      return clone(vms);
    },

    async getVm(id) {
      return clone(vms.find((v) => v.id === id) || null);
    },

    async createVm(data) {
      const vm = { id: `vm-${randomUUID()}`, status: 'available', ...data };
      vms = [...vms, vm];
      return clone(vm);
    },

    async setVmStatus(id, status) {
      const v = vms.find((x) => x.id === id);
      if (v) v.status = status;
      return clone(v || null);
    },

    async recordDeployment(d) {
      const row = { id: randomUUID(), ...d };
      deployments = [row, ...deployments].slice(0, 500);
      return clone(row);
    },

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

    async createOnboarding(rec) {
      const row = { id: randomUUID(), createdAt: new Date().toISOString(), ...rec };
      onboardings.set(row.id, row);
      return clone(row);
    },

    async getOnboarding(id) {
      return clone(onboardings.get(id) || null);
    },

    async updateOnboarding(id, patch) {
      const row = onboardings.get(id);
      if (!row) return null;
      Object.assign(row, patch);
      return clone(row);
    },
  };
}
