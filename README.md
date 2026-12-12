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

Open **http://localhost:5173**. The UI, API, and PostgreSQL run in separate containers; PostgreSQL is initialized with the sample dataset. Jenkins integrations remain mocked until configured.

To start separate local Setup and Delivery Jenkins controllers as well:

```bash
docker compose --profile jenkins up --build
```

Complete each Jenkins controller's initial setup and install/configure its jobs and credentials first. Then set `SETUP_JENKINS_URL=http://setup-jenkins:8080` and `DELIVERY_JENKINS_URL=http://delivery-jenkins:8080` in the root `.env`, add each controller's credentials, and recreate the API container. The Jenkins web interfaces are bound to `127.0.0.1:8081` and `127.0.0.1:8082` for local administration.

---

## Configuration

All configuration lives in `server/.env` (copy the template and edit):

```bash
cp server/.env.example server/.env
```

| Variable         | Purpose                                                     | Blank / default behaviour                |
| ---------------- | ----------------------------------------------------------- | ---------------------------------------- |
| `PORT`           | API port                                                    | `4000`                                   |
| `CORS_ORIGIN`    | Comma-separated allowed origins (the Vite dev server)       | `http://localhost:5173`                  |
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
| `DATABASE_URL`   | PostgreSQL connection string                                | **blank → seeded in-memory store**       |

Set separate Setup and Delivery Jenkins URLs for separate controllers, or use `JENKINS_URL` while running one controller. Each missing integration remains mocked. Credentials stay on the server and are never sent to the browser. `/api/config` reports each integration's mode and endpoint only.

For live onboarding progress, set `DEPLOYHUB_CALLBACK_TOKEN` in DeployHub and Jenkins credentials. Setup Jenkins posts stage updates to `${DEPLOYHUB_PUBLIC_URL}/api/onboard/<request-id>/events` with the `X-DeployHub-Callback-Token` header. See [docs/integration-workflow.md](docs/integration-workflow.md) for the service and request contract.

> **Going live with PostgreSQL:** set `DATABASE_URL` (e.g. `postgresql://deployhub:deployhub@localhost:5432/deployhub`) then run `npm run seed` to create and populate the schema.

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
**Backend:** Node.js · Express 4 (ESM) · pg · cors · morgan · dotenv
**Integrations:** Jenkins REST · Bitbucket Server REST · PostgreSQL — each with a mock twin

---

## License

MIT
