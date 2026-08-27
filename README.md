# DeployHub

> A self-service deployment console that wires **Bitbucket** repositories into **Jenkins** pipelines — onboard an app in five guided steps, then deploy to any environment and watch the build stream live.

DeployHub gives teams a single dark-themed dashboard for the "last mile" of CI/CD: which projects exist, what's deployed where, whether each environment is green, and one-click (re)deploys with live console logs. It ships with a **fully simulated backend**, so the entire product runs end-to-end on a laptop with **zero external infrastructure** — then flips to real Jenkins, Bitbucket, and PostgreSQL the moment you supply credentials.

---

## Highlights

- **Dashboard** — every project with its stack tag, per-environment status badges (QA / UAT / PROD / QA-SAAS) driven by live Jenkins build state, who deployed last and when, plus one-click **Deploy** and **View logs**.
- **5-step Onboard wizard** — validate a Bitbucket repo → auto-detect the stack → pick environments and target VMs → preview the generated `Jenkinsfile` + `.jenkins/project.yml` → confirm and follow a live provisioning tracker.
- **Deploy logs** — Jenkins console output with build number, status, duration and trigger attribution; auto-refreshes every 5s while a build is running, with a re-trigger button.
- **Mock mode by default** — each integration (Jenkins, Bitbucket, database) simulates itself when its URL/credentials are absent, so the app is demoable out of the box and degrades gracefully.
- **Modern dark UI** — a single hand-built CSS design system: layered surfaces, an indigo→blue accent with soft glows, smooth motion, and a `prefers-reduced-motion` fallback. No UI framework, no icon library.

---

## Architecture

```
┌──────────────────────────┐        /api (Vite proxy)        ┌──────────────────────────┐
│  client/  (React + Vite) │  ───────────────────────────▶  │  server/  (Express, ESM)  │
│                          │                                 │                           │
│  Dashboard · Onboard     │                                 │  routes → services → store│
│  Logs · Settings         │                                 │                           │
│  plain-CSS design system │                                 │   Jenkins  ┐              │
│  polling hooks (5–10s)   │                                 │   Bitbucket├─ live OR mock│
└──────────────────────────┘                                 │   Postgres ┘  (auto)      │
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
| `BITBUCKET_URL`  | Bitbucket Server / Data Center base URL                     | **blank → simulated Bitbucket**          |
| `BITBUCKET_USER` | Bitbucket user                                              | —                                        |
| `BITBUCKET_TOKEN`| Bitbucket token                                             | —                                        |
| `DATABASE_URL`   | PostgreSQL connection string                                | **blank → seeded in-memory store**       |

Set any one section to switch just that integration to live; the others stay mocked. Credentials are read only on the server and are **never** sent to the browser — the `/api/config` route reports connectivity mode and endpoint only.

> **Going live with PostgreSQL:** set `DATABASE_URL` (e.g. `postgresql://deployhub:deployhub@localhost:5432/deployhub`) then run `npm run seed` to create and populate the schema.

---

## Project structure

```
deployhub/
├─ package.json               # root scripts: install:all, dev, start, build, seed
├─ client/
│  └─ src/
│     ├─ pages/               # Dashboard, Onboard, Logs, Settings
│     ├─ components/          # Sidebar, Topbar, StatusBadge, WizardSteps, Tracker, …
│     ├─ hooks/usePolling.js  # interval-based refetch hook
│     ├─ api/client.js        # typed fetch wrapper over /api
│     ├─ context/             # toast notifications
│     ├─ lib/                 # icons (inline SVG), formatting helpers
│     └─ index.css            # the entire dark design system
└─ server/
   └─ src/
      ├─ index.js             # Express app + startup banner
      ├─ config.js            # env parsing + mock-mode flags
      ├─ routes/              # health, projects, vms, deployments, onboarding
      ├─ services/            # jenkins, bitbucket, stackDetect, templates (+ mock twins)
      └─ db/                  # store facade → pg-store | memory-store, seed
```

---

## API reference

All endpoints are served under `/api`.

| Method | Endpoint                                        | Description                                        |
| ------ | ----------------------------------------------- | -------------------------------------------------- |
| `GET`  | `/health`                                       | Liveness probe                                     |
| `GET`  | `/config`                                       | Integration modes (live/mock) and endpoints        |
| `GET`  | `/projects`                                     | All projects with live per-environment status      |
| `GET`  | `/projects/:id`                                 | A single enriched project                          |
| `GET`  | `/stats`                                         | Dashboard totals (projects, deploys today, …)      |
| `POST` | `/projects/:id/deploy`                          | Trigger a build — `{ environment, triggeredBy? }`  |
| `GET`  | `/projects/:id/environments/:env/status`        | Live build status for one environment              |
| `GET`  | `/projects/:id/environments/:env/logs`          | Status + Jenkins console text                       |
| `GET`  | `/projects/:id/deployments`                     | Deployment history for a project                   |
| `GET`  | `/deployments?today=1`                          | Global deployment history                          |
| `GET`  | `/vms`                                          | VM inventory for the onboarding step               |
| `POST` | `/onboard/validate-repo`                        | Validate a Bitbucket repo — `{ repoUrl }`          |
| `POST` | `/onboard/detect-stack`                         | Auto-detect stack from repo files — `{ repoUrl }`  |
| `POST` | `/onboard/preview`                              | Render the `Jenkinsfile` + `project.yml`           |
| `POST` | `/onboard/confirm`                              | Kick off provisioning; returns an id to poll       |
| `GET`  | `/onboard/:id/progress`                         | Poll the provisioning tracker                      |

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
