import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { usePolling } from '../hooks/usePolling.js';
import { useToast } from '../context/ToastContext.jsx';
import Topbar from '../components/Topbar.jsx';
import ConfirmModal from '../components/ConfirmModal.jsx';
import EmptyState from '../components/EmptyState.jsx';
import Spinner from '../components/Spinner.jsx';
import StatusPill from '../components/StatusPill.jsx';
import { IconAlert, IconDeploy, IconGitBranch, IconLogs, IconRefresh, IconSearch } from '../lib/icons.jsx';
import { formatDuration, relativeTime } from '../lib/format.js';

/** Renders the pipelines React component. */
export default function Pipelines() {
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const projectsQ = usePolling(() => api.projects(), 10000);
  const projects = projectsQ.data || [];
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [pending, setPending] = useState(null);
  const pipelineRows = useMemo(() => projects.flatMap((project) => (project.environments || []).map((env) => ({ project, env }))).filter(({ project, env }) => {
    const text = `${project.name} ${project.bitbucketRepo || ''} ${env.name} ${env.jobName}`.toLowerCase();
    return text.includes(query.toLowerCase()) && (statusFilter === 'all' || env.status === statusFilter);
  }), [projects, query, statusFilter]);

  /** Opens the confirmation dialog for deploying the chosen project environment. */
  async function deploy(project, environment) {
    try { const result = await api.deploy(project.id, environment); toast.success('Build started', `${project.name} · ${environment} · #${result.buildNumber ?? '—'}`); projectsQ.refetch(); }
    catch (error) { toast.error('Could not start build', error.message); }
  }

  /** Opens the deploy confirmation dialog for the selected pipeline environment. */
  function requestDeploy(project, env) { if (env.toUpperCase().includes('PROD')) setPending({ project, env }); else deploy(project, env); }

  /** Sends the confirmed deployment request for this pipeline. */
  const confirmDeploy = () => { const value = pending; setPending(null); if (value) deploy(value.project, value.env); };
  const selectedProject = searchParams.get('project');
  return <>
    <Topbar title="Jenkins pipelines" subtitle="Live job status and build actions for each application environment" right={<button className="btn btn-secondary" onClick={projectsQ.refetch}><IconRefresh size={15} /> Refresh</button>} />
    <main className="content section-content">
      <section className="section-intro"><div><span className="section-kicker">DELIVERY AUTOMATION</span><h2>Pipeline runs</h2><p>Each row is a Jenkins job linked to an app environment. Status is refreshed from Jenkins.</p></div><div className="status-summary"><span><i className="status-running" />{pipelineRows.filter((r) => r.env.status === 'running').length} running</span><span><i className="status-failed" />{pipelineRows.filter((r) => r.env.status === 'failed').length} failed</span></div></section>
      <div className="data-toolbar"><div className="filter-tabs"><button className={statusFilter === 'all' ? 'active' : ''} onClick={() => setStatusFilter('all')}>All jobs</button><button className={statusFilter === 'running' ? 'active' : ''} onClick={() => setStatusFilter('running')}>Running</button><button className={statusFilter === 'failed' ? 'active' : ''} onClick={() => setStatusFilter('failed')}>Failed</button></div><label className="search-field"><IconSearch size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search jobs" /></label></div>
      {projectsQ.loading && !projectsQ.data ? <EmptyState title="Loading Jenkins jobs…" icon={() => <Spinner />} /> : projectsQ.error ? <EmptyState icon={IconAlert} title="Couldn't load pipelines">{projectsQ.error.message}</EmptyState> : pipelineRows.length ? <div className="table-frame"><table className="data-table pipeline-table"><thead><tr><th>Pipeline</th><th>Environment</th><th>Status</th><th>Last build</th><th>Duration</th><th>Triggered by</th><th /></tr></thead><tbody>{pipelineRows.map(({ project, env }) => <tr key={`${project.id}-${env.name}`} className={selectedProject === project.id ? 'row-highlight' : ''}>
        <td><div className="table-primary">{project.name}</div><div className="table-secondary"><IconGitBranch size={13} />{env.jobName}</div></td><td><span className="environment-tag">{env.name}</span></td><td><StatusPill status={env.status} /></td><td><span className="mono">{env.buildNumber ? `#${env.buildNumber}` : '—'}</span>{env.timestamp && <small className="table-secondary block">{relativeTime(env.timestamp)}</small>}</td><td>{formatDuration(env.durationMs)}</td><td>{env.triggeredBy || '—'}</td><td><div className="table-actions"><button className="icon-button" title="View console logs" aria-label={`View ${project.name} ${env.name} logs`} onClick={() => navigate(`/logs/${project.id}/${encodeURIComponent(env.name)}`)}><IconLogs size={16} /></button><button className="btn btn-secondary btn-sm" onClick={() => requestDeploy(project, env.name)} disabled={env.building}><IconDeploy size={14} /> Build</button></div></td>
      </tr>)}</tbody></table></div> : <EmptyState title="No pipelines match" icon={IconGitBranch}>Try changing the search or status filter.</EmptyState>}
    </main>
    <ConfirmModal open={Boolean(pending)} danger title="Deploy to production?" message={pending ? `This will trigger ${pending.project.name} on ${pending.env}.` : ''} confirmLabel="Build production" onConfirm={confirmDeploy} onCancel={() => setPending(null)} />
  </>;
}
