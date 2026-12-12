import { randomUUID } from 'node:crypto';
import { jobName } from '../utils/jobName.js';

// Deterministic-ish timestamps relative to "now" so the seeded
// dashboard always looks freshly active regardless of when it boots.
const minsAgo = (m) => new Date(Date.now() - m * 60 * 1000).toISOString();
const hrsAgo = (h) => new Date(Date.now() - h * 60 * 60 * 1000).toISOString();

export function seedVms() {
  return [
    { id: 'vm-qa-01', name: 'qa-runner-01', host: '10.20.1.11', envType: 'QA', agentLabel: 'qa-runner-01', status: 'in-use' },
    { id: 'vm-qa-02', name: 'qa-runner-02', host: '10.20.1.12', envType: 'QA', agentLabel: 'qa-runner-02', status: 'available' },
    { id: 'vm-uat-01', name: 'uat-runner-01', host: '10.20.2.11', envType: 'UAT', agentLabel: 'uat-runner-01', status: 'in-use' },
    { id: 'vm-prod-01', name: 'prod-runner-01', host: '10.20.3.11', envType: 'PROD', agentLabel: 'prod-runner-01', status: 'in-use' },
    { id: 'vm-prod-02', name: 'prod-runner-02', host: '10.20.3.12', envType: 'PROD', agentLabel: 'prod-runner-02', status: 'available' },
    { id: 'vm-saas-01', name: 'saas-runner-01', host: '10.20.4.11', envType: 'QA-SAAS', agentLabel: 'saas-runner-01', status: 'available' },
  ];
}

// Each environment references a VM and derives its Jenkins job name.
const env = (projectName, name, vmId) => ({
  name,
  vmId,
  jobName: jobName(projectName, name),
});

export function seedProjects() {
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
    environments: envs.map((e) => env(name, e[0], e[1])),
  });

  return [
    p('Checkout Service', 'nodejs', 'PAY', 'checkout-service',
      { createdHrs: 720, by: 'aisha.khan', at: minsAgo(42) },
      [['QA', 'vm-qa-01'], ['UAT', 'vm-uat-01'], ['PROD', 'vm-prod-01']]),
    p('Billing API', 'java', 'FIN', 'billing-api',
      { createdHrs: 900, by: 'marco.rossi', at: hrsAgo(3) },
      [['QA', 'vm-qa-01'], ['UAT', 'vm-uat-01'], ['PROD', 'vm-prod-01']]),
    p('Marketing Site', 'wordpress', 'MKT', 'marketing-site',
      { createdHrs: 400, by: 'lena.schmidt', at: hrsAgo(20) },
      [['QA', 'vm-qa-02'], ['PROD', 'vm-prod-02']]),
    p('Partner Portal', 'php-laravel', 'PART', 'partner-portal',
      { createdHrs: 210, by: 'sam.okafor', at: minsAgo(4) },
      [['QA', 'vm-qa-01'], ['UAT', 'vm-uat-01'], ['PROD', 'vm-prod-01']]),
    p('Data Pipeline', 'docker', 'DATA', 'data-pipeline',
      { createdHrs: 150, by: 'yuki.tanaka', at: hrsAgo(1) },
      [['QA', 'vm-qa-02'], ['QA-SAAS', 'vm-saas-01']]),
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
