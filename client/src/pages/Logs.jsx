import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { usePolling } from '../hooks/usePolling.js';
import { useToast } from '../context/ToastContext.jsx';
import Topbar from '../components/Topbar.jsx';
import Spinner from '../components/Spinner.jsx';
import EmptyState from '../components/EmptyState.jsx';
import { IconArrowLeft, IconRefresh, IconAlert, IconDeploy } from '../lib/icons.jsx';
import { formatDuration, statusLabel } from '../lib/format.js';

const POLL_MS = 5000;

/** Assigns a visual level to a log line based on common severity words. */
function classifyLine(line) {
  if (/^Finished: SUCCESS/.test(line) || /Health check: OK|passed|succeeded/i.test(line)) return 'ln-ok';
  if (/^Finished: FAILURE|ERROR|failed|non-zero/i.test(line)) return 'ln-err';
  if (/^\[Pipeline\]|\(.*\)$/.test(line)) return 'ln-stage';
  if (/^[+>]/.test(line) || /^Started by|^Running on|^Checking out/.test(line)) return 'ln-cmd';
  if (line === '…') return 'ln-muted';
  return '';
}

/** Renders the logs React component. */
export default function Logs() {
  const { projectId, env } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const consoleRef = useRef(null);

  // Fetch the project once for its environment list (tab switcher).
  const projectQ = usePolling(() => api.project(projectId), 0, { deps: [projectId] });
  const project = projectQ.data;

  // Canonicalize the URL to include an environment.
  useEffect(() => {
    if (!env && project?.environments?.length) {
      navigate(`/logs/${projectId}/${encodeURIComponent(project.environments[0].name)}`, { replace: true });
    }
  }, [env, project, projectId, navigate]);

  const [live, setLive] = useState(true);
  const logsQ = usePolling(() => api.logs(projectId, env), POLL_MS, {
    enabled: Boolean(env) && live,
    deps: [projectId, env, live],
  });
  const data = logsQ.data;

  // Poll only while the build is running (per spec).
  useEffect(() => {
    if (data) setLive(Boolean(data.building));
  }, [data]);

  // Keep the console pinned to the newest output while streaming.
  useEffect(() => {
    if (consoleRef.current && data?.building) {
      consoleRef.current.scrollTop = consoleRef.current.scrollHeight;
    }
  }, [data]);

  /** Requests another Jenkins build for the project environment shown in the logs. */
  async function retrigger() {
    try {
      const res = await api.deploy(projectId, env);
      toast.success('Build re-triggered', `${project?.name || 'Project'} → ${env} · build #${res.buildNumber ?? '—'}`);
      setLive(true);
      setTimeout(() => logsQ.refetch(), 400);
    } catch (e) {
      toast.error('Trigger failed', e.message);
    }
  }
  const status = data?.status || 'unknown';
  const lines = (data?.consoleText || '').split('\n');

  return (
    <>
      <Topbar
        title={project ? `${project.name} · ${env || ''}` : 'Deploy logs'}
        subtitle={data ? `Job ${data.jobName}` : 'Jenkins console output'}
        right={
          <>
            <button className="btn btn-sm" onClick={() => navigate('/')}>
              <IconArrowLeft size={14} /> Dashboard
            </button>
            <button className="btn btn-primary btn-sm" onClick={retrigger} disabled={!env}>
              <IconDeploy size={13} /> Re-trigger
            </button>
          </>
        }
      />
      <div className="content">
        {/* Environment switcher */}
        {project?.environments?.length > 1 && (
          <div className="filter-tabs" style={{ marginBottom: 16 }}>
            {project.environments.map((e) => (
              <button
                key={e.name}
                className={`filter-tab ${e.name === env ? 'active' : ''}`}
                onClick={() => navigate(`/logs/${projectId}/${encodeURIComponent(e.name)}`)}
              >
                {e.name}
              </button>
            ))}
          </div>
        )}

        {/* Build header */}
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <div className="flex-between" style={{ flexWrap: 'wrap', gap: 16 }}>
            <div className={`status-banner is-${status}`}>
              {data?.building && <Spinner />}
              {statusLabel(status)}
            </div>
            <div className="meta-grid">
              <div className="meta-item">
                <div className="meta-label">Build</div>
                <div className="meta-value">{data?.buildNumber ? `#${data.buildNumber}` : '—'}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Duration</div>
                <div className="meta-value">{formatDuration(data?.durationMs)}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Triggered by</div>
                <div className="meta-value">{data?.triggeredBy || '—'}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Auto-refresh</div>
                <div className="meta-value">{data?.building ? `every ${POLL_MS / 1000}s` : 'paused'}</div>
              </div>
            </div>
          </div>
        </div>

        {/* Console */}
        {logsQ.loading && !data ? (
          <EmptyState title="Loading console…" icon={() => <Spinner />} />
        ) : logsQ.error ? (
          <EmptyState icon={IconAlert} title="Couldn't load logs">
            {logsQ.error.message}
          </EmptyState>
        ) : (
          <div className="console" ref={consoleRef}>
            {lines.map((ln, i) => (
              <div key={i} className={classifyLine(ln)}>
                {ln || ' '}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
