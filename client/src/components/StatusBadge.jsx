import { statusLabel } from '../lib/format.js';

// A clickable environment pill coloured by its live Jenkins status.
export default function StatusBadge({ env, status, building, onClick, title }) {
  return (
    <button
      type="button"
      className={`env-badge is-${status}`}
      onClick={onClick}
      disabled={!onClick}
      title={title || `${env}: ${statusLabel(status)}`}
      aria-label={`${env}: ${statusLabel(status)}${onClick ? ', view logs' : ''}`}
    >
      <span className={`dot ${building ? 'pulse' : ''}`} />
      <span>{env}</span><span className="env-status-label">{statusLabel(status)}</span>
    </button>
  );
}
