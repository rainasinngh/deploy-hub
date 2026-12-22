# Production readiness

## Work completed in the application

- API and web containers run as non-root users and use read-only filesystems.
- API responses use generic messages for internal errors in production; detailed
  errors and stacks remain in server logs with a request ID.
- API requests are logged as structured JSON without query strings or request
  bodies. Docker JSON logs rotate at 10 MB with five retained files per service.
- Responses disable browser caching for API data. In-process rate limits protect
  API writes; a multi-replica deployment will need a shared rate-limit store.
- Helmet security headers, a restrictive frontend Content Security Policy,
  request body limits, JSON validation, and API write rate limits are enabled.
- API and database readiness are checked before the web container starts.
- PostgreSQL sample records require `SEED_SAMPLE_DATA=true`; keep it false in
  production. Existing sample rows are not automatically deleted.
- Compose defaults to production mode when `NODE_ENV` is absent. Production
  startup is blocked until persistent live integrations and authentication are
  configured.
- Root and server `.env` files are ignored by Git. Local copies should have
  owner-only permissions (`chmod 600`).
- `ops/backup-postgres.sh` creates a permission-restricted custom-format backup.

## Release blockers

DeployHub currently has no user authentication or authorization. Project data,
VM inventory, deployment triggers, logs, and onboarding APIs must not be
reachable by unauthenticated users. Choose an identity provider and the groups
allowed to view projects, manage VM inventory, and trigger production deploys;
then implement and verify those controls before public exposure.

TLS also needs a production ingress configuration. Terminate HTTPS at a trusted
proxy, route only to the web service, and keep the API and PostgreSQL ports off
the public network. Configure `TRUST_PROXY_HOPS` to match the actual proxy chain.

## Inputs needed to complete deployment wiring

- Hosting target: Linux VM, cloud service, or Kubernetes; public domain and DNS
  ownership; TLS termination location.
- Sign-in provider and user/group role policy.
- Bitbucket Cloud or Data Center details, plus the Jenkins credential IDs and
  scopes for source checkout and application repository writes.
- Jenkins controller layout and externally reachable Setup/Delivery URLs.
- Setup Jenkins plugins, seed jobs, agent label, and least-privilege credential
  permissions for callback, VM SSH, environment-file creation/deletion, and
  Delivery Jenkins access.
- VM inventory (addresses, environment, agent labels), SSH access, and whether
  each target already exists as a Jenkins agent. New-agent registration remains
  a manual step in the current workflow.
- Backup destination, retention period, restore owner, and alert destination.

## Backups

Run `ops/backup-postgres.sh` from the repository root after PostgreSQL is
healthy. Schedule it with the production host's scheduler, move copies to an
off-host encrypted backup location, and define a retention policy. Periodically
restore a copy into an isolated database and verify that DeployHub can read it.

The script protects the local backup file with mode `0600`; it does not encrypt
or upload backups and does not schedule itself.
