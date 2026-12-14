import { statusLabel } from '../lib/format.js';

export default function StatusPill({ status = 'unknown', children }) {
  return <span className={`status-pill status-${status}`}><i />{children || statusLabel(status)}</span>;
}
