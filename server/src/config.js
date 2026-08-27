import dotenv from 'dotenv';

dotenv.config();

const clean = (v) => (typeof v === 'string' ? v.trim() : v);

const jenkins = {
  url: clean(process.env.JENKINS_URL) || '',
  user: clean(process.env.JENKINS_USER) || '',
  token: clean(process.env.JENKINS_TOKEN) || '',
};

const bitbucket = {
  url: clean(process.env.BITBUCKET_URL) || '',
  user: clean(process.env.BITBUCKET_USER) || '',
  token: clean(process.env.BITBUCKET_TOKEN) || '',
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
    jenkins: !jenkins.url,
    bitbucket: !bitbucket.url,
    database: !databaseUrl,
  },
};

export default config;
