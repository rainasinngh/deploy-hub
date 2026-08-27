# DeployHub

> A self-service deployment console that wires **Bitbucket** repositories into **Jenkins** pipelines — onboard an app in five guided steps, then deploy to any environment and watch the build stream live.

DeployHub gives teams a single dark-themed dashboard for the "last mile" of CI/CD: which projects exist, what's deployed where, whether each environment is green, and one-click (re)deploys with live console logs. It ships with a **fully simulated backend**, so the entire product runs end-to-end on a laptop with **zero external infrastructure** — then flips to real Jenkins, Bitbucket, and PostgreSQL the moment you supply credentials.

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
