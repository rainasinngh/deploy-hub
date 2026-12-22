import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

/** Converts an ISO date into the short category label used on the trend axis. */
function dayKey(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Groups deployment records by date and counts successful and failed runs. */
function buildTrend(deployments) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    return { key: dayKey(d), day: d.toLocaleDateString(undefined, { weekday: 'short' }), succeeded: 0, failed: 0, running: 0, other: 0 };
  });
  const byDay = new Map(days.map((d) => [d.key, d]));
  deployments.forEach((deployment) => {
    const d = byDay.get(dayKey(deployment.startedAt));
    if (!d) return;
    if (deployment.status === 'success') d.succeeded += 1;
    else if (deployment.status === 'failed') d.failed += 1;
    else if (deployment.status === 'running') d.running += 1;
    else d.other += 1;
  });
  return days;
}

/** Renders the deployment trend React component. */
export default function DeploymentTrend({ deployments }) {
  const trend = buildTrend(deployments);
  return <div className="chart-wrap"><ResponsiveContainer width="100%" height="100%">
    <AreaChart data={trend} margin={{ top: 10, right: 12, left: -22, bottom: 0 }}>
      <defs>
        <linearGradient id="successFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--accent)" stopOpacity={0.3} /><stop offset="100%" stopColor="var(--accent)" stopOpacity={0} /></linearGradient>
        <linearGradient id="failureFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--red)" stopOpacity={0.22} /><stop offset="100%" stopColor="var(--red)" stopOpacity={0} /></linearGradient>
      </defs>
      <CartesianGrid stroke="var(--line)" strokeDasharray="3 5" vertical={false} />
      <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: 'var(--text-muted)', fontSize: 11 }} />
      <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: 'var(--text-muted)', fontSize: 11 }} />
      <Tooltip contentStyle={{ background: 'var(--panel-raised)', border: '1px solid var(--line)', borderRadius: 12, color: 'var(--text)' }} />
      <Area type="monotone" dataKey="succeeded" name="Succeeded" stroke="var(--accent)" strokeWidth={2} fill="url(#successFill)" />
      <Area type="monotone" dataKey="failed" name="Failed" stroke="var(--red)" strokeWidth={2} fill="url(#failureFill)" />
      <Area type="monotone" dataKey="running" name="Running" stroke="var(--cyan)" strokeWidth={2} fill="transparent" />
    </AreaChart>
  </ResponsiveContainer></div>;
}
