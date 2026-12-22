import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { usePolling } from '../hooks/usePolling.js';
import Topbar from '../components/Topbar.jsx';
import DeploymentTrend from '../components/DeploymentTrend.jsx';
import StatusPill from '../components/StatusPill.jsx';
import EmptyState from '../components/EmptyState.jsx';
import Spinner from '../components/Spinner.jsx';
import { IconAlert, IconCheck, IconClock, IconDeploy } from '../lib/icons.jsx';
import { formatDuration, relativeTime } from '../lib/format.js';

/** Renders the analytics React component. */
export default function Analytics() {
  const navigate = useNavigate();
  const deploymentsQ = usePolling(() => api.deployments(false), 15000);
  const deployments = deploymentsQ.data || [];
  const summary = useMemo(() => {
    const succeeded = deployments.filter((d) => d.status === 'success').length;
    const failed = deployments.filter((d) => d.status === 'failed').length;
    const known = succeeded + failed;
    const timed = deployments.filter((d) => Number.isFinite(d.durationMs));
    const average = timed.length ? timed.reduce((total, d) => total + d.durationMs, 0) / timed.length : null;
    return { succeeded, failed, known, rate: known ? Math.round((succeeded / known) * 100) : null, average };
  }, [deployments]);
  return <>
    <Topbar title="Analytics" subtitle="Deployment trends calculated from the history recorded by DeployHub" right={<span className="time-window-label"><IconClock size={14} /> Last 7 days · all retained records</span>} />
    <main className="content section-content">
      <section className="section-intro"><div><span className="section-kicker">DELIVERY SIGNALS</span><h2>Release performance</h2><p>Charts and summaries use deployment records returned by the backend. No synthetic history is added.</p></div></section>
      <div className="analytics-metrics">
        <article className="analytics-metric"><span className="metric-icon tone-violet"><IconDeploy size={16} /></span><span>Total recorded</span><strong>{deployments.length}</strong><small>Retained deployments</small></article>
        <article className="analytics-metric"><span className="metric-icon tone-green"><IconCheck size={16} /></span><span>Success rate</span><strong>{summary.rate == null ? '—' : `${summary.rate}%`}</strong><small>{summary.succeeded} succeeded</small></article>
        <article className="analytics-metric"><span className="metric-icon tone-red"><IconAlert size={16} /></span><span>Failures</span><strong>{summary.failed}</strong><small>Recorded failed runs</small></article>
        <article className="analytics-metric"><span className="metric-icon tone-cyan"><IconClock size={16} /></span><span>Average duration</span><strong>{formatDuration(summary.average)}</strong><small>Across runs with duration data</small></article>
      </div>
      <section className="analytics-panel card"><header><div><h2>Deployment outcomes</h2><p>Daily build counts by Jenkins result for the last seven calendar days.</p></div><div className="chart-legend"><span><i className="legend-success" />Succeeded</span><span><i className="legend-failed" />Failed</span><span><i className="legend-running" />Running</span></div></header>{deployments.length ? <DeploymentTrend deployments={deployments} /> : deploymentsQ.loading ? <div className="center-state"><Spinner />Loading deployment history…</div> : <EmptyState title="No deployment history available" />}</section>
      <section className="analytics-panel card"><header><div><h2>Latest activity</h2><p>Most recent deployment records.</p></div><button className="text-action" onClick={() => navigate('/deployments')}>View full history <span>↗</span></button></header>
        {deployments.length ? <div className="table-frame analytics-table"><table className="data-table"><thead><tr><th>Application</th><th>Environment</th><th>Outcome</th><th>Started</th><th>Duration</th></tr></thead><tbody>{deployments.slice(0,8).map((d) => <tr key={d.id}><td><strong className="table-primary">{d.projectName}</strong><small className="table-secondary block">Build #{d.buildNumber ?? '—'} · {d.triggeredBy || 'Unknown actor'}</small></td><td>{d.environment}</td><td><StatusPill status={d.status} /></td><td>{relativeTime(d.startedAt)}</td><td>{formatDuration(d.durationMs)}</td></tr>)}</tbody></table></div> : <p className="muted text-sm analytics-empty">No runs have been recorded yet.</p>}
      </section>
    </main>
  </>;
}
