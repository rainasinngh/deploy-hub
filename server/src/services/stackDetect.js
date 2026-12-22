// Maps repository file listings to a stack, mirroring the spec's
// detection rules. Order matters: the most specific signal wins.
const SIGNALS = [
  { file: 'wp-config.php', stack: 'wordpress' },
  { file: 'composer.json', stack: 'php-laravel' },
  { file: 'pom.xml', stack: 'java' },
  { file: 'build.gradle', stack: 'java' },
  { file: 'package.json', stack: 'nodejs' },
  { file: 'Dockerfile', stack: 'docker' },
];
export const STACK_OPTIONS = ['php-laravel', 'nodejs', 'java', 'wordpress', 'docker'];

/** Defines shared stack-detection defaults used when repository files are incomplete. */
const base = (p) => String(p).split('/').pop();

/** Infers the application stack from the repository’s detected files. */
export function detectStack(files) {
  const names = new Set((files || []).map(base));
  const detectedFiles = [];
  let stack = null;
  for (const sig of SIGNALS) {
    if (names.has(sig.file)) {
      detectedFiles.push(sig.file);
      if (!stack) stack = sig.stack;
    }
  }
  return { stack: stack || 'nodejs', detectedFiles, confident: Boolean(stack) };
}
