import dotenv from 'dotenv';

dotenv.config();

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
  mock: {
    setupJenkins: !jenkins.setup.url,
    deliveryJenkins: !jenkins.delivery.url,
    bitbucket: !bitbucket.url,
    database: !databaseUrl,
  },
};

export default config;
