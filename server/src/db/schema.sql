-- DeployHub PostgreSQL schema.
-- Applied by `npm run seed` (server/src/db/seed.js).

CREATE TABLE IF NOT EXISTS vms (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  host        TEXT NOT NULL,
  env_type    TEXT NOT NULL,
  agent_label TEXT,
  status      TEXT NOT NULL DEFAULT 'available'
);

ALTER TABLE vms ADD COLUMN IF NOT EXISTS agent_label TEXT;

CREATE TABLE IF NOT EXISTS projects (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name               TEXT NOT NULL,
  stack              TEXT NOT NULL,
  deploy_mode        TEXT NOT NULL DEFAULT 'dockerized',
  repo_url           TEXT NOT NULL,
  bitbucket_project  TEXT,
  bitbucket_repo     TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_deployed_by   TEXT,
  last_deployed_at   TIMESTAMPTZ
);

ALTER TABLE projects ADD COLUMN IF NOT EXISTS deploy_mode TEXT NOT NULL DEFAULT 'dockerized';

CREATE TABLE IF NOT EXISTS environments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  vm_id       TEXT REFERENCES vms(id),
  job_name    TEXT NOT NULL,
  UNIQUE (project_id, name)
);

CREATE TABLE IF NOT EXISTS deployments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    UUID REFERENCES projects(id) ON DELETE CASCADE,
  project_name  TEXT,
  environment   TEXT NOT NULL,
  build_number  INTEGER,
  status        TEXT NOT NULL,
  triggered_by  TEXT,
  started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  duration_ms   INTEGER
);

CREATE TABLE IF NOT EXISTS onboardings (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload     JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_deployments_started_at ON deployments (started_at DESC);
CREATE INDEX IF NOT EXISTS idx_environments_project ON environments (project_id);
