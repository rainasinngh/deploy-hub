import { statusLabel } from '../lib/format.js';

// A clickable environment pill coloured by its live Jenkins status.
export default function StatusBadge({ env, status, building, onClick, title }) {
  return (
    <span
      className={`env-badge is-${status}`}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      title={title || `${env}: ${statusLabel(status)}`}
    >
      <span className={`dot ${building ? 'pulse' : ''}`} />
      {env}
    </span>
  );
}
