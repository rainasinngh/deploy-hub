# DeployHub

> A self-service deployment console that wires **Bitbucket** repositories into **Jenkins** pipelines — onboard an app in five guided steps, then deploy to any environment and watch the build stream live.

---


## Architecture

```
┌──────────────────────────┐        /api (Vite proxy)        ┌──────────────────────────┐
│  client/  (React + Vite) │  ───────────────────────────▶  │  server/  (Express, ESM)  │
│                          │                                 │                           │
│  Dashboard · Onboard     │                                 │  routes → services → store│
│  Logs · Settings         │                                 │                           │
│  plain-CSS design system │                                 │ Setup Jenkins ┐          │
│  polling hooks (5–10s)   │                                 │ Delivery Jenkins├ live/mock│
└──────────────────────────┘                                 │ Bitbucket · Postgres ┘    │
                                                              └──────────────────────────┘
```

- **Monorepo** orchestrated from the root via `concurrently`.
- **Frontend:** Vite 6 + React 18, React Router v6, a single plain-CSS design system (`client/src/index.css`), inline SVG icons. Polling hooks refresh the dashboard (10s), logs (5s while building) and onboarding progress (1.2s).
- **Backend:** Express (ESM) with a thin `routes → services → store` layering. Each external service has a real client and a mock twin behind an identical interface; the store is either PostgreSQL or a seeded in-memory implementation.
- **Graceful fallback:** an integration runs *live* only when its base URL is configured — otherwise DeployHub transparently uses the simulator.

---

## Quick start

**Prerequisites:** Node.js 20+ and npm 9+.

```bash
# 1. Install root, server and client dependencies
npm run install:all

# 2. Start the API (:4000) and the Vite dev server (:5173) together
npm run dev
```

Then open **http://localhost:5173**.

That's it — no database, no Jenkins, no Bitbucket required. DeployHub boots in mock mode with a seeded set of sample projects and a VM inventory, and the API prints a banner showing which integrations are live vs simulated.

### Run the services in containers

```bash
cp .env.compose.example .env
docker compose up --build
```

Open **http://localhost:5173**. The UI, API, and PostgreSQL run in separate containers. The example enables sample records for local demos; set `SEED_SAMPLE_DATA=false` for real data. Jenkins integrations remain mocked until configured.

To start separate local Setup and Delivery Jenkins controllers as well:

```bash
docker compose --profile jenkins up --build
```

Complete each Jenkins controller's initial setup and install/configure its jobs and credentials first. Then set `SETUP_JENKINS_URL=http://setup-jenkins:8080` and `DELIVERY_JENKINS_URL=http://delivery-jenkins:8080` in the root `.env`, add each controller's credentials, and recreate the API container. The Jenkins web interfaces are bound to `127.0.0.1:8081` and `127.0.0.1:8082` for local administration.

---

## Configuration

Docker Compose reads configuration from the repository root `.env`. Start with
the local example, then replace every example secret before using real services:

```bash
cp .env.compose.example .env
chmod 600 .env
```

When running the API directly with `npm run dev:server`, copy
`server/.env.example` to `server/.env` instead. Do not commit either file.

| Variable         | Purpose                                                     | Blank / default behaviour                |
| ---------------- | ----------------------------------------------------------- | ---------------------------------------- |
| `PORT`           | API port                                                    | `4000`                                   |
| `CORS_ORIGIN`    | Comma-separated allowed origins                            | `http://localhost:5173`                  |
| `NODE_ENV`       | Runtime mode                                                | local example uses `development`; Compose defaults to `production` |
| `JENKINS_URL`    | Jenkins base URL                                            | **blank → simulated Jenkins**            |
| `JENKINS_USER`   | Jenkins user                                                | —                                        |
| `JENKINS_TOKEN`  | Jenkins API token                                           | —                                        |
| `SETUP_JENKINS_URL` | Setup controller (Ansible + job configuration)           | falls back to `JENKINS_URL`              |
| `DELIVERY_JENKINS_URL` | Delivery controller (app pipelines)                    | falls back to `JENKINS_URL`              |
| `SETUP_JENKINS_USER` / `SETUP_JENKINS_TOKEN` | Optional setup credentials | fall back to shared Jenkins credentials |
| `DELIVERY_JENKINS_USER` / `DELIVERY_JENKINS_TOKEN` | Optional delivery credentials | fall back to shared Jenkins credentials |
| `JENKINS_SETUP_JOB` | Setup-trigger job name                                      | `setup-trigger`                          |
| `DEPLOYHUB_PUBLIC_URL` | DeployHub API URL reachable from setup Jenkins            | —                                        |
| `DEPLOYHUB_CALLBACK_TOKEN` | Shared secret used to authenticate Jenkins callbacks     | blank disables callbacks                 |
| `BITBUCKET_URL`  | Bitbucket Server / Data Center base URL                     | **blank → simulated Bitbucket**          |
| `BITBUCKET_USER` | Bitbucket user                                              | —                                        |
| `BITBUCKET_TOKEN`| Bitbucket token                                             | —                                        |
| `BITBUCKET_JENKINS_CREDENTIAL_ID` | Jenkins credential ID used by setup-trigger for app repo checkout/push | — |
| `POSTGRES_PASSWORD` | Password for the Compose PostgreSQL role                 | required; use a random hex value         |
| `SEED_SAMPLE_DATA` | Insert demonstration projects and builds                    | `false`; set `true` only for local demos |
| `TRUST_PROXY_HOPS` | Trusted proxy count for client IP rate limiting             | `0`; set to your verified proxy topology |

Set separate Setup and Delivery Jenkins URLs for separate controllers, or use `JENKINS_URL` while running one controller. Missing integration URLs enable mock mode in development. Production must use live services and must not seed demonstration records. Credentials stay on the server and are never sent to the browser. `/api/config` reports each integration's mode and endpoint only.

For live onboarding progress, set `DEPLOYHUB_CALLBACK_TOKEN` in DeployHub and Jenkins credentials. Setup Jenkins posts stage updates to `${DEPLOYHUB_PUBLIC_URL}/api/onboard/<request-id>/events` with the `X-DeployHub-Callback-Token` header. See [docs/integration-workflow.md](docs/integration-workflow.md) for the service and request contract.

> **Direct API development with PostgreSQL:** set `DATABASE_URL` in `server/.env` (for example `postgresql://deployhub:password@localhost:5432/deployhub`) and run `npm run seed` to apply the schema. Add `SEED_SAMPLE_DATA=true` only when you also want local demonstration records. Compose wires its PostgreSQL connection automatically from the root `.env`.

> **Production access control:** the current application has no user login or
> role-based access control. Do not expose it to the public internet until an
> SSO/authentication provider and authorization policy are selected and wired
> into the UI and API. TLS must terminate at a trusted HTTPS proxy, with the
> application port restricted to that proxy.

---




## Scripts

Run from the repository root:

| Command               | What it does                                                        |
| --------------------- | ------------------------------------------------------------------- |
| `npm run install:all` | Install root, server and client dependencies                        |
| `npm run dev`         | Run the API and Vite dev server together (hot-reload both)          |
| `npm start`           | Start the API in production mode                                     |
| `npm run build`       | Build the client for production                                     |
| `npm run seed`        | Create/seed the PostgreSQL schema (requires `DATABASE_URL`)         |

---

## Tech stack

**Frontend:** React 18 · Vite 6 · React Router 6 · plain CSS
**Backend:** Node.js · Express 4 (ESM) · pg · cors · Helmet · dotenv
**Integrations:** Jenkins REST · Bitbucket Server REST · PostgreSQL — each with a mock twin

---

## License

MIT
