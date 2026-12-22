import { seedBuilds, seedProjects } from '../db/seed-data.js';

// ── Simulated Jenkins ────────────────────────────────────────────
// Keeps an in-memory map of builds keyed by job name and computes
// `building` / `result` from elapsed wall-clock time, so a freshly
// triggered build genuinely transitions running → success/failed and
// its console log grows on each poll. Used whenever JENKINS_URL is
// unset.

const builds = new Map(); // jobName -> build record
let counter = 200;

// A build record: { number, startedAt(ms), durationMs, outcome, by, node, params }
function seed() {
  const projects = seedProjects();
  const planned = seedBuilds(projects);
  for (const [job, b] of Object.entries(planned)) {
    if (b.outcome === 'RUNNING') {
      // Started 12s ago, takes ~90s — stays yellow on the dashboard
      // for a while, then settles to SUCCESS.
      builds.set(job, mkBuild(b.number, Date.now() - 12_000, 90_000, 'SUCCESS', b.by, job, b.env));
    } else if (b.outcome === 'UNKNOWN') {
      // Never built yet — represented by no record (badge shows grey).
    } else {
      // Finished long ago with the planned result.
      builds.set(job, mkBuild(b.number, Date.now() - 3_600_000, 45_000, b.outcome, b.by, job, b.env));
    }
  }
}

/** Creates a mock build record and schedules its simulated completion. */
function mkBuild(number, startedAt, durationMs, outcome, by, job, env) {
  return { number, startedAt, durationMs, outcome, by, node: nodeFor(env), params: null };
}

/** Returns the mock build history for the requested Jenkins job. */
function nodeFor(env) {
  if (!env) return 'built-in';
  if (env.includes('PROD')) return 'prod-runner-01';
  if (env.includes('UAT')) return 'uat-runner-01';
  if (env.includes('SAAS')) return 'saas-runner-01';
  return 'qa-runner-01';
}

seed();

/** Extracts the project and environment names encoded in a Jenkins job path. */
function envFromJob(job) {
  const m = job.match(/-(QA-SAAS|QA|UAT|PROD)$/);
  return m ? m[1] : '';
}

/** Checks whether building satisfies the helper’s condition. */
function isBuilding(b, now = Date.now()) {
  return now - b.startedAt < b.durationMs;
}

// Jenkins-style JSON, mirroring GET /job/{job}/lastBuild/api/json
export function getBuild(jobName) {
  const b = builds.get(jobName);
  if (!b) return null;
  const now = Date.now();
  const building = isBuilding(b, now);
  return {
    number: b.number,
    building,
    result: building ? null : b.outcome,
    timestamp: b.startedAt,
    duration: building ? 0 : b.durationMs,
    estimatedDuration: b.durationMs,
    displayName: `#${b.number}`,
    actions: [{ causes: [{ userName: b.by, shortDescription: `Started by user ${b.by}` }] }],
  };
}
const STAGES = [
  { at: 0.0, lines: (env, by) => [`Started by user ${by}`, `Running on ${'agent'} in /home/jenkins/workspace`] },
  { at: 0.08, lines: () => ['[Pipeline] stage', '[Pipeline] { (Checkout)', ' > git rev-parse --resolve-git-dir', ' > git fetch --tags --force --progress', 'Checking out Revision a1b2c3d (origin/main)'] },
  { at: 0.28, lines: () => ['[Pipeline] stage', '[Pipeline] { (Install dependencies)', '+ installing packages…', 'Resolved 214 dependencies'] },
  { at: 0.5, lines: () => ['[Pipeline] stage', '[Pipeline] { (Build)', '+ building artifact', 'Build artifact produced: app.tar.gz'] },
  { at: 0.68, lines: () => ['[Pipeline] stage', '[Pipeline] { (Test)', '+ running test suite', 'Tests: 128 passed, 0 failed'] },
  { at: 0.86, lines: (env) => ['[Pipeline] stage', `[Pipeline] { (Deploy to ${env})`, `+ rsync artifact to ${nodeFor(env)}`, '+ restarting service', 'Health check: OK'] },
];

// Mirrors GET /job/{job}/lastBuild/consoleText — grows over time.
export function getConsole(jobName) {
  const b = builds.get(jobName);
  if (!b) return '';
  const now = Date.now();
  const elapsed = now - b.startedAt;
  const frac = Math.min(1, elapsed / b.durationMs);
  const env = envFromJob(jobName);
  const out = [];
  for (const stage of STAGES) {
    if (frac >= stage.at) out.push(...stage.lines(env, b.by));
  }
  const building = isBuilding(b, now);
  if (!building) {
    if (b.outcome === 'FAILURE') {
      // Replace the happy deploy tail with a failure.
      out.push('+ deploy step returned non-zero exit code', 'ERROR: Deployment failed on target host');
      out.push('Finished: FAILURE');
    } else {
      out.push(`Finished: ${b.outcome}`);
    }
  } else {
    out.push('…');
  }
  return out.join('\n') + '\n';
}

/** Selects the next configured mock build result for deterministic workflow testing. */
function nextOutcome(number) {
  // Deterministic variety: roughly one in five triggered builds fails,
  // so the dashboard shows the occasional red after a live deploy.
  return number % 5 === 0 ? 'FAILURE' : 'SUCCESS';
}

// Mirrors POST /job/{job}/build
export function trigger(jobName, { by = 'deployhub' } = {}) {
  counter += 1;
  const env = envFromJob(jobName);
  const durationMs = 25_000 + (counter % 5) * 6_000; // 25–49s
  builds.set(jobName, mkBuild(counter, Date.now(), durationMs, nextOutcome(counter), by, jobName, env));
  return { number: counter, queued: true };
}

// Mirrors POST /job/{job}/buildWithParameters
export function triggerWithParameters(jobName, params, { by = 'deployhub' } = {}) {
  const res = trigger(jobName, { by });
  const b = builds.get(jobName);
  if (b) b.params = params;
  return res;
}

// Lets the setup pipeline pre-register per-environment jobs as "not
// built yet" so they appear on the dashboard immediately after onboarding.
export function registerJob(jobName) {
  if (!builds.has(jobName)) {
    // no build record => status "unknown" (grey badge)
  }
}
