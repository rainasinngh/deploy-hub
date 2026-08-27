export function relativeTime(iso) {
  if (!iso) return '—';
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  const s = Math.round(diff / 1000);
  if (s < 0) return 'just now';
  if (s <= 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function formatDuration(ms) {
  if (ms == null) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}m ${r}s` : `${m}m`;
}

export function absoluteTime(iso) {
  return iso ? new Date(iso).toLocaleString() : '—';
}

export function statusLabel(s) {
  return { success: 'Success', failed: 'Failed', running: 'Running', unknown: 'Not built' }[s] || s;
}

export const STACK_LABELS = {
  'php-laravel': 'PHP / Laravel',
  nodejs: 'Node.js',
  java: 'Java',
  wordpress: 'WordPress',
  docker: 'Docker',
};

export function stackLabel(s) {
  return STACK_LABELS[s] || s;
}
