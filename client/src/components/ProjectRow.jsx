import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import StatusBadge from './StatusBadge.jsx';
import StackTag from './StackTag.jsx';
import { IconDeploy, IconLogs } from '../lib/icons.jsx';
import { relativeTime, statusLabel } from '../lib/format.js';

const STATUS_COLOR = {
  success: 'var(--green)',
  failed: 'var(--red)',
  running: 'var(--amber)',
  unknown: 'var(--grey)',
};

// One row of the dashboard project list.
export default function ProjectRow({ project, onRequestDeploy }) {
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const envs = project.environments || [];
  const defaultEnv = envs[0]?.name;

  /** Opens the deployment log view for this project. */
  const viewLogs = (env) => navigate(`/logs/${project.id}/${encodeURIComponent(env || defaultEnv)}`);

  /** Updates the selected environment before starting a deployment. */
  const pickEnv = (env) => {
    setMenuOpen(false);
    onRequestDeploy(project, env);
  };

  /** Opens the deployment confirmation flow for the selected project environment. */
  const handleDeployClick = () => {
    if (envs.length === 1) pickEnv(envs[0].name);
    else setMenuOpen((o) => !o);
  };

  return (
    <div className="project-row">
      <div>
        <div className="project-name">{project.name}</div>
        <div className="project-meta">
          <StackTag stack={project.stack} />
          <span className="project-repo">
            {project.bitbucketProject}/{project.bitbucketRepo || project.name}
          </span>
        </div>
      </div>

      <div className="env-badges">
        {envs.map((e) => (
          <StatusBadge
            key={e.name}
            env={e.name}
            status={e.status}
            building={e.building}
            onClick={() => viewLogs(e.name)}
            title={`${e.name}: ${statusLabel(e.status)} · ${e.vmName} — click to view logs`}
          />
        ))}
      </div>

      <div className="deployed-by">
        {project.lastDeployedAt ? (
          <>
            <strong>{project.lastDeployedBy}</strong>
            <span className="muted"> · {relativeTime(project.lastDeployedAt)}</span>
          </>
        ) : (
          <span className="muted">Never deployed</span>
        )}
      </div>

      <div className="row-actions">
        <div className="deploy-menu">
          <button className="btn btn-primary btn-sm" onClick={handleDeployClick}>
            <IconDeploy size={13} /> Deploy
          </button>
          {menuOpen && (
            <>
              <div className="menu-backdrop" onClick={() => setMenuOpen(false)} />
              <div className="menu">
                <div className="menu-label">Deploy environment</div>
                {envs.map((e) => (
                  <button key={e.name} className="menu-item" onClick={() => pickEnv(e.name)}>
                    <span>
                      <span className="mdot" style={{ background: STATUS_COLOR[e.status], display: 'inline-block', marginRight: 8 }} />
                      {e.name}
                    </span>
                    <span className="muted text-sm">{e.vmName}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <button className="btn btn-sm" onClick={() => viewLogs()}>
          <IconLogs size={13} /> View logs
        </button>
      </div>
    </div>
  );
}
