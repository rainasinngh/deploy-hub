import dotenv from 'dotenv';

dotenv.config();

/** Trims and normalizes optional configuration values before the server uses them. */
const clean = (v) => (typeof v === 'string' ? v.trim() : v);

const jenkinsUser = clean(process.env.JENKINS_USER) || '';
const jenkinsToken = clean(process.env.JENKINS_TOKEN) || '';
const sharedJenkinsUrl = clean(process.env.JENKINS_URL) || '';
const setupJenkinsUrl = clean(process.env.SETUP_JENKINS_URL) || sharedJenkinsUrl;
const deliveryJenkinsUrl = clean(process.env.DELIVERY_JENKINS_URL) || sharedJenkinsUrl;

const jenkins = {
  // Setup Jenkins runs VM provisioning and configures jobs on Delivery Jenkins.
  setup: {
    url: setupJenkinsUrl,
    user: clean(process.env.SETUP_JENKINS_USER) || jenkinsUser,
    token: clean(process.env.SETUP_JENKINS_TOKEN) || jenkinsToken,
    job: clean(process.env.JENKINS_SETUP_JOB) || 'setup-trigger',
  },
  // Delivery Jenkins runs each application's environment pipeline.
  delivery: {
    url: deliveryJenkinsUrl,
    user: clean(process.env.DELIVERY_JENKINS_USER) || jenkinsUser,
    token: clean(process.env.DELIVERY_JENKINS_TOKEN) || jenkinsToken,
  },
  callbackToken: clean(process.env.DEPLOYHUB_CALLBACK_TOKEN) || '',
  deployHubUrl: clean(process.env.DEPLOYHUB_PUBLIC_URL) || '',
};

const bitbucket = {
  url: clean(process.env.BITBUCKET_URL) || '',
  user: clean(process.env.BITBUCKET_USER) || '',
  token: clean(process.env.BITBUCKET_TOKEN) || '',
  jenkinsCredentialId: clean(process.env.BITBUCKET_JENKINS_CREDENTIAL_ID) || '',
};
const databaseUrl = clean(process.env.DATABASE_URL) || '';
const trustProxyRaw = clean(process.env.TRUST_PROXY_HOPS) || '0';
const trustProxyHops = Number(trustProxyRaw);
if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0 || trustProxyHops > 5) {
  throw new Error('TRUST_PROXY_HOPS must be an integer from 0 to 5.');
}

// An integration runs "live" only when its base URL is configured.
// Otherwise DeployHub transparently falls back to a simulator so the
// whole product is demoable without any external infrastructure.
const config = {
  // A CLI arg (e.g. `node src/index.js 4000`) wins over PORT so dev tooling
  // that injects its own PORT (preview servers, etc.) can't hijack the API port.
  port: Number(process.argv[2]) || Number(process.env.PORT) || 4000,
  corsOrigin: (clean(process.env.CORS_ORIGIN) || 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  jenkins,
  bitbucket,
  databaseUrl,
  trustProxyHops,
  mock: {
    setupJenkins: !jenkins.setup.url,
    deliveryJenkins: !jenkins.delivery.url,
    bitbucket: !bitbucket.url,
    database: !databaseUrl,
  },
};

// Refuse production API startup when it would use mock integrations or lacks
// user authentication. Migration and seed commands can still use this config.
export function assertProductionConfig() {
  if (process.env.NODE_ENV !== 'production') return;
  const productionBlockers = [];
  if (config.mock.database) productionBlockers.push('DATABASE_URL must point to persistent PostgreSQL');
  if (config.mock.setupJenkins) productionBlockers.push('Setup Jenkins must use a live URL');
  if (config.mock.deliveryJenkins) productionBlockers.push('Delivery Jenkins must use a live URL');
  if (config.mock.bitbucket) productionBlockers.push('Bitbucket must use a live URL');
  if (!config.jenkins.setup.user || !config.jenkins.setup.token) productionBlockers.push('Setup Jenkins credentials are required');
  if (!config.jenkins.delivery.user || !config.jenkins.delivery.token) productionBlockers.push('Delivery Jenkins credentials are required');
  if (!config.bitbucket.user || !config.bitbucket.token || !config.bitbucket.jenkinsCredentialId) {
    productionBlockers.push('Bitbucket API credentials and BITBUCKET_JENKINS_CREDENTIAL_ID are required');
  }
  if (!config.jenkins.deployHubUrl || config.jenkins.callbackToken.length < 32) {
    productionBlockers.push('DeployHub callback URL and a callback token of at least 32 characters are required');
  }
  if (process.env.SEED_SAMPLE_DATA === 'true') productionBlockers.push('SEED_SAMPLE_DATA must be false');
  productionBlockers.push('user authentication and role-based authorization are not implemented yet');
  throw new Error(`Production startup blocked: ${productionBlockers.join('; ')}.`);
}

export default config;
