import { IconCheck } from '../lib/icons.jsx';

// Horizontal step indicator for the onboarding wizard.
export default function WizardSteps({ steps, current }) {
  return (
    <div className="wizard-steps">
      {steps.map((label, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <div key={label} className={`wizard-step ${active ? 'active' : ''} ${done ? 'done' : ''}`}>
            <span className="wizard-num">{done ? <IconCheck size={14} /> : i + 1}</span>
            <span className="wizard-label">{label}</span>
            {i < steps.length - 1 && <span className={`wizard-line ${done ? 'filled' : ''}`} />}
          </div>
        );
      })}
    </div>
  );
}
