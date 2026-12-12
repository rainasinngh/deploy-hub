import { useState } from 'react';
import { api } from '../api/client.js';
import { usePolling } from '../hooks/usePolling.js';
import { useToast } from '../context/ToastContext.jsx';
import Topbar from '../components/Topbar.jsx';
import StatsBar from '../components/StatsBar.jsx';
import ProjectRow from '../components/ProjectRow.jsx';
import ConfirmModal from '../components/ConfirmModal.jsx';
import Spinner from '../components/Spinner.jsx';
import EmptyState from '../components/EmptyState.jsx';
import { IconSearch, IconRefresh, IconBox, IconAlert } from '../lib/icons.jsx';

const POLL_MS = 10000;

export default function Dashboard() {
  const toast = useToast();
  const projectsQ = usePolling(() => api.projects(), POLL_MS);
  const statsQ = usePolling(() => api.stats(), POLL_MS);

  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [pending, setPending] = useState(null); // { project, env } awaiting PROD confirm

  const refetch = () => {
    projectsQ.refetch();
    statsQ.refetch();
  };

  async function doDeploy(project, env) {
    try {
      const res = await api.deploy(project.id, env);
      toast.success('Deploy triggered', `${project.name} → ${env} · build #${res.buildNumber ?? '—'}`);
      setTimeout(refetch, 400);
    } catch (e) {
      toast.error('Deploy failed', e.message);
    }
  }

  function requestDeploy(project, env) {
    // Production deploys require an explicit confirmation.
    if (env.includes('PROD')) setPending({ project, env });
    else doDeploy(project, env);
  }

  function confirmPending() {
    const p = pending;
    setPending(null);
    if (p) doDeploy(p.project, p.env);
  }

  const projects = projectsQ.data || [];
  const filtered = projects.filter((p) => {
    const term = q.trim().toLowerCase();
    const matchesQ =
      !term ||
      p.name.toLowerCase().includes(term) ||
      p.stack.toLowerCase().includes(term) ||
      (p.bitbucketRepo || '').toLowerCase().includes(term);
    if (!matchesQ) return false;
    if (filter === 'failing') return p.environments.some((e) => e.status === 'failed');
    if (filter === 'running') return p.environments.some((e) => e.status === 'running');
    return true;
  });

  const initialLoading = projectsQ.loading && !projectsQ.data;

  return (
    <>
      <Topbar
        title="Dashboard"
        subtitle="A live view of your application releases"
        right={
          <button className="btn btn-sm" onClick={refetch} title="Refresh now">
            <IconRefresh size={14} /> Refresh
          </button>
        }
      />
      <div className="content">
        <StatsBar stats={statsQ.data} />

        <div className="card">
          <div className="panel-head">
            <div className="flex gap-12" style={{ alignItems: 'center' }}>
              <span className="panel-title">Applications</span>
              <span className="badge-soft">{filtered.length}</span>
            </div>
            <div className="toolbar">
              <div className="filter-tabs">
                {['all', 'failing', 'running'].map((f) => (
                  <button
                    key={f}
                    className={`filter-tab ${filter === f ? 'active' : ''}`}
                    onClick={() => setFilter(f)}
                  >
                    {f === 'all' ? 'All' : f === 'failing' ? 'Failing' : 'Deploying'}
                  </button>
                ))}
              </div>
              <div className="search">
                <IconSearch />
                <input
                  className="input"
                  placeholder="Search projects…"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </div>
            </div>
          </div>

          {initialLoading ? (
            <EmptyState title="Loading projects…" icon={() => <Spinner />} />
          ) : projectsQ.error ? (
            <EmptyState icon={IconAlert} title="Couldn't reach the API">
              {projectsQ.error.message}
            </EmptyState>
          ) : filtered.length === 0 ? (
            <EmptyState icon={IconBox} title={q || filter !== 'all' ? 'No matching projects' : 'No projects yet'}>
              {q || filter !== 'all' ? 'Try clearing the search or filter.' : 'Onboard your first app to get started.'}
            </EmptyState>
          ) : (
            <div className="project-list">
              {filtered.map((p) => (
                <ProjectRow key={p.id} project={p} onRequestDeploy={requestDeploy} />
              ))}
            </div>
          )}
        </div>

        <div className="muted text-sm mt-16" style={{ textAlign: 'center' }}>
          Live status polled from Jenkins every {POLL_MS / 1000}s
        </div>
      </div>

      <ConfirmModal
        open={Boolean(pending)}
        danger
        title="Deploy to production?"
        message={
          pending
            ? `This will trigger a production build of "${pending.project.name}" on the ${pending.env} environment via Jenkins.`
            : ''
        }
        confirmLabel="Deploy to PROD"
        onConfirm={confirmPending}
        onCancel={() => setPending(null)}
      />
    </>
  );
}
