import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { usePolling } from '../hooks/usePolling.js';
import Topbar from '../components/Topbar.jsx';
import EmptyState from '../components/EmptyState.jsx';
import Spinner from '../components/Spinner.jsx';
import StatusPill from '../components/StatusPill.jsx';
import { IconAlert, IconDeploy, IconGitBranch, IconLogs, IconRefresh, IconSearch } from '../lib/icons.jsx';
import { formatDuration, relativeTime } from '../lib/format.js';

/** Renders the deployments React component. */
export default function Deployments() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const deploymentsQ = usePolling(() => api.deployments(false), 10000);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const rows = useMemo(() => (deploymentsQ.data || []).filter((d) => {
    const matches = `${d.projectName} ${d.environment} ${d.triggeredBy || ''} ${d.buildNumber || ''}`.toLowerCase().includes(query.toLowerCase());
    return matches && (status === 'all' || d.status === status) && (!params.get('project') || d.projectId === params.get('project'));
  }), [deploymentsQ.data, query, status, params]);
  return <>
    <Topbar title="Deployments" subtitle="A searchable timeline of recorded Jenkins deployment runs" right={<button className="btn btn-secondary" onClick={deploymentsQ.refetch}><IconRefresh size={15} /> Refresh</button>} />
    <main className="content section-content">
      <section className="section-intro"><div><span className="section-kicker">RELEASE HISTORY</span><h2>Deployment activity</h2><p>Build number, environment, outcome, initiator and duration from DeployHub’s deployment records.</p></div><div className="release-count"><strong>{rows.length}</strong><span>recorded runs</span></div></section>
      <div className="data-toolbar"><div className="filter-tabs"><button className={status === 'all' ? 'active' : ''} onClick={() => setStatus('all')}>All</button><button className={status === 'success' ? 'active' : ''} onClick={() => setStatus('success')}>Succeeded</button><button className={status === 'failed' ? 'active' : ''} onClick={() => setStatus('failed')}>Failed</button><button className={status === 'running' ? 'active' : ''} onClick={() => setStatus('running')}>Running</button></div><label className="search-field"><IconSearch size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search deployments" /></label></div>
      {deploymentsQ.loading && !deploymentsQ.data ? <EmptyState title="Loading deployment history…" icon={() => <Spinner />} /> : deploymentsQ.error ? <EmptyState icon={IconAlert} title="Couldn't load deployment history">{deploymentsQ.error.message}</EmptyState> : rows.length ? <div className="table-frame"><table className="data-table"><thead><tr><th>Deployment</th><th>Environment</th><th>Status</th><th>Started</th><th>Duration</th><th>Triggered by</th><th /></tr></thead><tbody>{rows.map((d) => <tr key={d.id}><td><div className="table-primary">{d.projectName}</div><div className="table-secondary"><IconDeploy size={13} />Build #{d.buildNumber ?? '—'}</div></td><td><span className="environment-tag">{d.environment}</span></td><td><StatusPill status={d.status} /></td><td title={d.startedAt ? new Date(d.startedAt).toLocaleString() : ''}>{relativeTime(d.startedAt)}</td><td>{formatDuration(d.durationMs)}</td><td>{d.triggeredBy || '—'}</td><td>{d.projectId && <button className="icon-button" title="Open Jenkins logs" aria-label={`Open ${d.projectName} ${d.environment} logs`} onClick={() => navigate(`/logs/${d.projectId}/${encodeURIComponent(d.environment)}`)}><IconLogs size={16} /></button>}</td></tr>)}</tbody></table></div> : <EmptyState title="No deployment records found" icon={IconGitBranch}>{query || status !== 'all' ? 'Adjust your filters to see more runs.' : 'A record appears here after DeployHub triggers a deployment.'}</EmptyState>}
    </main>
  </>;
}
