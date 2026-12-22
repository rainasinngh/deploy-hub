import { randomUUID } from 'node:crypto';
import { jobName } from '../utils/jobName.js';

// Deterministic-ish timestamps relative to "now" so the seeded
// dashboard always looks freshly active regardless of when it boots.
const minsAgo = (m) => new Date(Date.now() - m * 60 * 1000).toISOString();

/** Builds a timestamp a specified number of hours before the current time. */
const hrsAgo = (h) => new Date(Date.now() - h * 60 * 60 * 1000).toISOString();

/** Creates the sample VM records used by the mock data store. */
export function seedVms() {
  return [];
}

// Each environment references a VM and derives its Jenkins job name.
const env = (projectName, name, vmId) => ({
  name,
  vmId,
  jobName: jobName(projectName, name),
});

/** Creates sample project and environment data for local mock mode. */
export function seedProjects() {

  /** Creates the project fixture and its environment records for mock mode. */
  const p = (name, stack, bitbucketProject, bitbucketRepo, meta, envs) => ({
    id: randomUUID(),
    name,
    stack,
    repoUrl: `https://bitbucket.example.com/scm/${bitbucketProject.toLowerCase()}/${bitbucketRepo}.git`,
    bitbucketProject,
    bitbucketRepo,
    createdAt: hrsAgo(meta.createdHrs),
    lastDeployedBy: meta.by,
    lastDeployedAt: meta.at,
    environments: envs.map((environment) => env(name, environment, null)),
  });

  return [
    p('Checkout Service', 'nodejs', 'PAY', 'checkout-service',
      { createdHrs: 720, by: 'aisha.khan', at: minsAgo(42) },
      ['QA', 'UAT', 'PROD']),
    p('Billing API', 'java', 'FIN', 'billing-api',
      { createdHrs: 900, by: 'marco.rossi', at: hrsAgo(3) },
      ['QA', 'UAT', 'PROD']),
    p('Marketing Site', 'wordpress', 'MKT', 'marketing-site',
      { createdHrs: 400, by: 'lena.schmidt', at: hrsAgo(20) },
      ['QA', 'PROD']),
    p('Partner Portal', 'php-laravel', 'PART', 'partner-portal',
      { createdHrs: 210, by: 'sam.okafor', at: minsAgo(4) },
      ['QA', 'UAT', 'PROD']),
    p('Data Pipeline', 'docker', 'DATA', 'data-pipeline',
      { createdHrs: 150, by: 'yuki.tanaka', at: hrsAgo(1) },
      ['QA', 'QA-SAAS']),
  ];
}

// A handful of deployments dated "today" so the dashboard stats bar
// and history are populated on first load. Timestamps are spread across
// the elapsed part of the current *local* day, so the demo looks active
// no matter what time of day the server boots.
export function seedDeployments(projects) {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const elapsed = Math.max(Date.now() - midnight.getTime(), 6 * 60 * 1000);
  const specs = projects.map((p) => ({
    projectId: p.id,
    projectName: p.name,
    environment: p.environments[0].name,
    status: 'success',
    triggeredBy: p.lastDeployedBy,
  }));
  const billing = projects.find((p) => p.name === 'Billing API');
  if (billing) {
    specs.push({
      projectId: billing.id,
      projectName: billing.name,
      environment: 'UAT',
      status: 'failed',
      triggeredBy: billing.lastDeployedBy,
    });
  }
  const n = specs.length;
  let build = 300;
  return specs.map((s, i) => ({
    ...s,
    buildNumber: (build += 1),
    // Evenly spaced from earliest to most recent within today.
    startedAt: new Date(midnight.getTime() + Math.floor((elapsed * (i + 1)) / (n + 1))).toISOString(),
    durationMs: 38000 + i * 2500,
  }));
}

// Seeds the simulated Jenkins so dashboard badges show a realistic
// mix of green / red / yellow immediately on first load.
// outcome: SUCCESS | FAILURE | RUNNING | UNKNOWN
export function seedBuilds(projects) {
  const builds = {};
  const plan = {
    'Checkout Service': { QA: 'SUCCESS', UAT: 'SUCCESS', PROD: 'SUCCESS' },
    'Billing API': { QA: 'SUCCESS', UAT: 'FAILURE', PROD: 'SUCCESS' },
    'Marketing Site': { QA: 'SUCCESS', PROD: 'SUCCESS' },
    'Partner Portal': { QA: 'RUNNING', UAT: 'SUCCESS', PROD: 'UNKNOWN' },
    'Data Pipeline': { QA: 'SUCCESS', 'QA-SAAS': 'SUCCESS' },
  };

  let n = 100;
  for (const project of projects) {
    for (const e of project.environments) {
      const outcome = plan[project.name]?.[e.name] || 'SUCCESS';
      builds[e.jobName] = {
        project: project.name,
        env: e.name,
        number: (n += 1),
        outcome,
        by: project.lastDeployedBy,
      };
    }
  }
  return builds;
}
