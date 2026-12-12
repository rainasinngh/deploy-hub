// The four-metric stats bar at the top of the dashboard.
export default function StatsBar({ stats }) {
  const s = stats || {};
  const items = [
    { label: 'Projects', value: s.totalProjects, tone: 'neutral' },
    { label: 'Deployments today', value: s.deploymentsToday, tone: 'accent' },
    { label: 'Succeeded', value: s.successful, tone: 'success' },
    { label: 'Failed', value: s.failed, tone: 'danger' },
  ];
  return (
    <div className="stats">
      {items.map((it) => (
        <div className={`stat stat-${it.tone}`} key={it.label}>
          <div className="stat-label">
            <span className="stat-dot" />
            {it.label}
          </div>
          <div className="stat-value">{it.value ?? '—'}</div>
        </div>
      ))}
    </div>
  );
}
