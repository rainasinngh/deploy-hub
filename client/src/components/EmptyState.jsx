/** Renders the empty state React component. */
export default function EmptyState({ icon: Icon, title, children }) {
  return (
    <div className="center-state">
      {Icon && <Icon size={28} />}
      <div className="fw-600" style={{ color: 'var(--text-2)' }}>{title}</div>
      {children && <div className="text-sm">{children}</div>}
    </div>
  );
}
