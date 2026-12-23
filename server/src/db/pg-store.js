import pg from 'pg';
import { randomUUID } from 'node:crypto';
import config from '../config.js';

// PostgreSQL-backed store. Selected automatically when DATABASE_URL is
// set. Exposes the exact same async interface as the memory store.
export function createPgStore() {
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: Number(process.env.PG_POOL_MAX) || 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'deployhub-api',
  });

  /** Maps a database project row and its related environments into the API model. */
  const mapProject = (row, environments) => ({
    id: row.id,
    name: row.name,
    stack: row.stack,
    deployMode: row.deploy_mode || 'dockerized',
    repoUrl: row.repo_url,
    bitbucketProject: row.bitbucket_project,
    bitbucketRepo: row.bitbucket_repo,
    createdAt: row.created_at,
    lastDeployedBy: row.last_deployed_by,
    lastDeployedAt: row.last_deployed_at,
    environments,
  });

  /** Maps a database environment row into the API model. */
  const mapEnv = (r) => ({ name: r.name, vmId: r.vm_id, jobName: r.job_name });

  /** Maps a database VM row into the API model. */
  const mapVm = (r) => ({ id: r.id, name: r.name, host: r.host, envType: r.env_type, agentLabel: r.agent_label || r.name, status: r.status });

  /** Maps a database deployment row into the API model. */
  const mapDeploy = (r) => ({
    id: r.id,
    projectId: r.project_id,
    projectName: r.project_name,
    environment: r.environment,
    buildNumber: r.build_number,
    status: r.status,
    triggeredBy: r.triggered_by,
    startedAt: r.started_at,
    durationMs: r.duration_ms,
  });

  /** Loads environment rows for the requested project IDs. */
  async function environmentsFor(projectIds) {
    if (projectIds.length === 0) return new Map();
    const { rows } = await pool.query(
      'SELECT * FROM environments WHERE project_id = ANY($1) ORDER BY name',
      [projectIds],
    );
    const byProject = new Map();
    for (const r of rows) {
      if (!byProject.has(r.project_id)) byProject.set(r.project_id, []);
      byProject.get(r.project_id).push(mapEnv(r));
    }
    return byProject;
  }

  return {
    kind: 'postgres',

    /** Checks database connectivity for the readiness endpoint. */
    async health() {
      await pool.query('SELECT 1');
      return true;
    },

    /** Closes PostgreSQL connections cleanly during API shutdown. */
    async close() {
      await pool.end();
    },

    /** Returns all stored projects with their environments. */
    async listProjects() {
      const { rows } = await pool.query('SELECT * FROM projects ORDER BY created_at DESC');
      const envs = await environmentsFor(rows.map((r) => r.id));
      return rows.map((r) => mapProject(r, envs.get(r.id) || []));
    },

    /** Returns one project and its environments, or null when absent. */
    async getProject(id) {
      const { rows } = await pool.query('SELECT * FROM projects WHERE id = $1', [id]);
      if (rows.length === 0) return null;
      const envs = await environmentsFor([id]);
      return mapProject(rows[0], envs.get(id) || []);
    },

    /** Creates a project record and its initial environment records. */
    async createProject(data) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query(
          `INSERT INTO projects (name, stack, deploy_mode, repo_url, bitbucket_project, bitbucket_repo)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
          [data.name, data.stack, data.deployMode || 'dockerized', data.repoUrl, data.bitbucketProject || null, data.bitbucketRepo || null],
        );
        const project = rows[0];
        for (const e of data.environments) {
          await client.query(
            `INSERT INTO environments (project_id, name, vm_id, job_name) VALUES ($1,$2,$3,$4)`,
            [project.id, e.name, e.vmId || null, e.jobName],
          );
        }
        await client.query('COMMIT');
        return this.getProject(project.id);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    /** Adds environments to an existing project. */
    async addProjectEnvironments(id, environments) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const e of environments) {
          await client.query(
            `INSERT INTO environments (project_id, name, vm_id, job_name)
             VALUES ($1,$2,$3,$4) ON CONFLICT (project_id, name) DO NOTHING`,
            [id, e.name, e.vmId || null, e.jobName],
          );
        }
        await client.query('COMMIT');
        return this.getProject(id);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    /** Updates a project’s last-deployment metadata. */
    async setProjectDeployMeta(id, { by, at }) {
      await pool.query(
        'UPDATE projects SET last_deployed_by = $2, last_deployed_at = $3 WHERE id = $1',
        [id, by, at],
      );
      return this.getProject(id);
    },

    /** Returns the configured VM inventory. */
    async listVms() {
      const { rows } = await pool.query('SELECT * FROM vms ORDER BY env_type, name');
      return rows.map(mapVm);
    },

    /** Returns a VM by ID, or null when absent. */
    async getVm(id) {
      const { rows } = await pool.query('SELECT * FROM vms WHERE id = $1', [id]);
      return rows[0] ? mapVm(rows[0]) : null;
    },

    /** Adds a VM to the configured inventory. */
    async createVm(data) {
      const id = `vm-${randomUUID()}`;
      const { rows } = await pool.query(
        `INSERT INTO vms (id, name, host, env_type, agent_label, status)
         VALUES ($1,$2,$3,$4,$5,'available') RETURNING *`,
        [id, data.name, data.host, data.envType, data.agentLabel],
      );
      return mapVm(rows[0]);
    },

    /** Updates a VM’s availability status. */
    async setVmStatus(id, status) {
      const { rows } = await pool.query(
        'UPDATE vms SET status = $2 WHERE id = $1 RETURNING *',
        [id, status],
      );
      return rows[0] ? mapVm(rows[0]) : null;
    },

    /** Stores a deployment result for later history and analytics. */
    async recordDeployment(d) {
      const { rows } = await pool.query(
        `INSERT INTO deployments (project_id, project_name, environment, build_number, status, triggered_by, started_at, duration_ms)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [d.projectId, d.projectName, d.environment, d.buildNumber, d.status, d.triggeredBy, d.startedAt, d.durationMs],
      );
      return mapDeploy(rows[0]);
    },

    /** Returns deployment records, optionally filtered by project or date. */
    async listDeployments({ projectId, todayOnly } = {}) {
      const where = [];
      const params = [];
      if (projectId) {
        params.push(projectId);
        where.push(`project_id = $${params.length}`);
      }
      if (todayOnly) where.push(`started_at >= date_trunc('day', now())`);
      const sql = `SELECT * FROM deployments ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY started_at DESC`;
      const { rows } = await pool.query(sql, params);
      return rows.map(mapDeploy);
    },

    /** Stores an onboarding request with its current progress state. */
    async createOnboarding(rec) {
      const { rows } = await pool.query(
        'INSERT INTO onboardings (payload) VALUES ($1) RETURNING id, created_at, payload',
        [rec],
      );
      const r = rows[0];
      return { id: r.id, createdAt: r.created_at, ...r.payload };
    },

    /** Returns a stored onboarding request by ID. */
    async getOnboarding(id) {
      const { rows } = await pool.query('SELECT id, created_at, payload FROM onboardings WHERE id = $1', [id]);
      if (rows.length === 0) return null;
      const r = rows[0];
      return { id: r.id, createdAt: r.created_at, ...r.payload };
    },

    /** Finds a recent active or retryable failed onboarding after a lost tracker tab. */
    async getLatestResumableOnboarding() {
      const { rows } = await pool.query(
        `SELECT id, created_at, payload FROM onboardings
         WHERE payload->>'status' IN ('running', 'failed')
           AND payload->>'dismissed' IS DISTINCT FROM 'true'
           AND created_at > now() - interval '48 hours'
         ORDER BY created_at DESC LIMIT 1`,
      );
      if (!rows[0]) return null;
      return { id: rows[0].id, createdAt: rows[0].created_at, ...rows[0].payload };
    },

    /** Applies a partial update to an onboarding request. */
    async updateOnboarding(id, patch) {
      const current = await this.getOnboarding(id);
      if (!current) return null;
      const { id: _i, createdAt: _c, ...payload } = { ...current, ...patch };
      const { rows } = await pool.query(
        'UPDATE onboardings SET payload = $2 WHERE id = $1 RETURNING id, created_at, payload',
        [id, payload],
      );
      const r = rows[0];
      return { id: r.id, createdAt: r.created_at, ...r.payload };
    },
  };
}
