// Naming helpers shared across the store, services and routes so a
// project always maps to the same Jenkins job names everywhere.

export function slugify(name) {
  return String(name)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

// A deploy job per environment under the project's Jenkins folder.
// e.g. "checkout-service/checkout-service-QA".
export function jobName(projectName, env) {
  const slug = slugify(projectName);
  return `${slug}/${slug}-${env}`;
}

// The one-off pipeline that scaffolds a brand new project.
export function setupJobName(projectName) {
  return `${slugify(projectName)}-setup`;
}
