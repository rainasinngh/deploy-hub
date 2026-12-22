// ── Simulated Bitbucket ──────────────────────────────────────────
// Returns plausible repo metadata + file listings so onboarding's
// repo-validation and stack auto-detection work without a real
// Bitbucket. File lists are derived from the repo name so detection
// feels realistic. Used whenever BITBUCKET_URL is unset.

function fileSetFor(repo) {
  const r = repo.toLowerCase();
  if (/(wp|wordpress|site|marketing)/.test(r)) {
    return ['wp-config.php', 'index.php', 'wp-load.php', 'wp-content/themes/custom/style.css'];
  }
  if (/(laravel|php|portal)/.test(r)) {
    return ['composer.json', 'artisan', 'package.json', 'routes/web.php', 'app/Http/Kernel.php'];
  }
  if (/(api|java|billing|service-jvm)/.test(r)) {
    return ['pom.xml', 'src/main/java/com/example/App.java', 'src/main/resources/application.yml'];
  }
  if (/(docker|pipeline|infra)/.test(r)) {
    return ['Dockerfile', 'docker-compose.yml', 'scripts/entrypoint.sh'];
  }
  return ['package.json', 'package-lock.json', 'src/index.js', 'README.md'];
}

/** Validates the repository using the configured mock Bitbucket fixtures. */
export function validateRepo(project, repo) {
  // Let a couple of obvious names demonstrate the "not found" path.
  if (/(notfound|missing|does-not-exist)/i.test(repo)) {
    return { valid: false, status: 404, message: 'Repository not found' };
  }
  return {
    valid: true,
    project,
    repo,
    name: repo,
    slug: repo.toLowerCase(),
    scmId: 'git',
    defaultBranch: 'main',
  };
}

/** Lists repository files through mock data or the configured Bitbucket API. */
export function listFiles(project, repo) {
  return fileSetFor(repo);
}

/** Commits generated configuration through mock data or the configured Bitbucket API. */
export function commitFile(project, repo, path, _content, message) {
  return {
    committed: true,
    path,
    message,
    // Fake but well-formed commit id.
    commitId: 'c' + Buffer.from(`${project}/${repo}/${path}`).toString('hex').slice(0, 11),
  };
}
