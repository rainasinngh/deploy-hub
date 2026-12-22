import { IconCheck, IconX } from '../lib/icons.jsx';
import Spinner from './Spinner.jsx';

/** Chooses the progress label displayed for the current onboarding state. */
const stateText = (status) =>
  ({ pending: 'Waiting', manual: 'Approval required', running: 'In progress', done: 'Done', failed: 'Failed' }[status] || status);

// Vertical progress tracker shown after onboarding confirm.
export default function Tracker({ steps }) {
  return (
    <div className="tracker">
      {steps.map((s, i) => (
        <div key={s.key} className={`tracker-step ${s.status}`}>
          <span className="tracker-icon">
            {s.status === 'done' ? (
              <IconCheck size={15} />
            ) : s.status === 'failed' ? (
              <IconX size={15} />
            ) : s.status === 'running' ? (
              <Spinner />
            ) : (
              <span className="text-sm fw-600">{i + 1}</span>
            )}
          </span>
          <div style={{ flex: 1 }}>
            <div className="tracker-title">{s.label}</div>
            <div className="tracker-state">
              {stateText(s.status)}
              {s.error || s.message ? ` — ${s.error || s.message}` : ''}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
