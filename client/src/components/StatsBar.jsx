// The four-metric stats bar at the top of the dashboard.
export default function StatsBar({ stats }) {
  const s = stats || {};
  const items = [
    { label: 'Total projects', value: s.totalProjects, dot: 'var(--accent)' },
    { label: 'Deployments today', value: s.deploymentsToday, dot: 'var(--accent)' },
    { label: 'Successful', value: s.successful, dot: 'var(--green)' },
    { label: 'Failed', value: s.failed, dot: 'var(--red)' },
  ];
  return (
    <div className="stats">
      {items.map((it) => (
        <div className="stat" key={it.label}>
          <div className="stat-label">
            <span className="stat-dot" style={{ background: it.dot }} />
            {it.label}
          </div>
          <div className="stat-value">{it.value ?? '—'}</div>
        </div>
      ))}
    </div>
  );
}
