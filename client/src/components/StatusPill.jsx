import { statusLabel } from '../lib/format.js';

/** Renders the status pill React component. */
export default function StatusPill({ status = 'unknown', children }) {
  return <span className={`status-pill status-${status}`}><i />{children || statusLabel(status)}</span>;
}
