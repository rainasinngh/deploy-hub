import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import pg from 'pg';
import config from '../config.js';
import { seedProjects, seedVms } from './seed-data.js';

// Applies schema.sql and loads the sample dataset into PostgreSQL.
// No-op-friendly: safe to re-run (schema uses IF NOT EXISTS; data is
// only inserted when the tables are empty).
async function main() {
  if (config.mock.database) {
    console.log('DATABASE_URL is not set — DeployHub uses the in-memory store, no seeding needed.');
    return;
  }

  const __dirname = dirname(fileURLToPath(import.meta.url));
  const schema = await readFile(join(__dirname, 'schema.sql'), 'utf8');
  const pool = new pg.Pool({ connectionString: config.databaseUrl });

  try {
    console.log('Applying schema…');
    await pool.query(schema);

    if (process.env.SEED_SAMPLE_DATA !== 'true') {
      console.log('Schema applied. Sample data seeding is disabled.');
      return;
    }

    const { rows: existing } = await pool.query('SELECT COUNT(*)::int AS n FROM projects');
    if (existing[0].n > 0) {
      console.log(`Projects table already has ${existing[0].n} rows — skipping data seed.`);
      return;
    }

    console.log('Seeding VM inventory…');
    for (const vm of seedVms()) {
      await pool.query(
        `INSERT INTO vms (id, name, host, env_type, agent_label, status) VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (id) DO UPDATE SET agent_label = EXCLUDED.agent_label`,
        [vm.id, vm.name, vm.host, vm.envType, vm.agentLabel, vm.status],
      );
    }

    console.log('Seeding projects + environments…');
    for (const p of seedProjects()) {
      const { rows } = await pool.query(
        `INSERT INTO projects (name, stack, repo_url, bitbucket_project, bitbucket_repo, last_deployed_by, last_deployed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [p.name, p.stack, p.repoUrl, p.bitbucketProject, p.bitbucketRepo, p.lastDeployedBy, p.lastDeployedAt],
      );
      const projectId = rows[0].id;
      for (const e of p.environments) {
        await pool.query(
          `INSERT INTO environments (project_id, name, vm_id, job_name) VALUES ($1,$2,$3,$4)`,
          [projectId, e.name, e.vmId, e.jobName],
        );
      }
    }

    console.log('Done. Seeded PostgreSQL successfully.');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
