import { api } from '../api/client.js';
import { usePolling } from '../hooks/usePolling.js';
import Topbar from '../components/Topbar.jsx';
import Spinner from '../components/Spinner.jsx';
import EmptyState from '../components/EmptyState.jsx';
import { IconServer, IconGitBranch, IconBox, IconRefresh, IconAlert, IconCheck } from '../lib/icons.jsx';
import { IconMoon, IconSun } from '../lib/icons.jsx';
import { useTheme } from '../context/ThemeContext.jsx';

const META = {
  setupJenkins: {
    label: 'Setup Jenkins',
    icon: IconServer,
    desc: 'Runs Ansible setup and configures Delivery Jenkins jobs.',
    envVars: ['SETUP_JENKINS_URL', 'SETUP_JENKINS_USER', 'SETUP_JENKINS_TOKEN', 'DEPLOYHUB_PUBLIC_URL', 'DEPLOYHUB_CALLBACK_TOKEN'],
  },
  deliveryJenkins: {
    label: 'Delivery Jenkins',
    icon: IconServer,
    desc: 'Runs per-project pipelines and provides deployment status and logs.',
    envVars: ['DELIVERY_JENKINS_URL', 'DELIVERY_JENKINS_USER', 'DELIVERY_JENKINS_TOKEN'],
  },
  bitbucket: {
    label: 'Bitbucket',
    icon: IconGitBranch,
    desc: 'Validates repositories and detects the application stack.',
    envVars: ['BITBUCKET_URL', 'BITBUCKET_USER', 'BITBUCKET_TOKEN', 'BITBUCKET_JENKINS_CREDENTIAL_ID'],
  },
  database: {
    label: 'Database',
    icon: IconBox,
    desc: 'Stores the project list and VM inventory.',
    envVars: ['DATABASE_URL'],
  },
};
const ORDER = ['setupJenkins', 'deliveryJenkins', 'bitbucket', 'database'];

/** Renders the detail row React component. */
function DetailRow({ label, value, mono }) {
  return (
    <div className="flex-between" style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
      <span className="muted text-sm">{label}</span>
      <span className={`text-sm ${mono ? 'mono' : 'fw-600'}`} style={{ textAlign: 'right', maxWidth: '70%', wordBreak: 'break-all' }}>
        {value}
      </span>
    </div>
  );
}

/** Renders the settings React component. */
export default function Settings() {
  const theme = useTheme();
  const configQ = usePolling(() => api.config(), 0);
  const cfg = configQ.data;
  const integrations = cfg?.integrations;
  const anyMock =
    integrations && ORDER.some((k) => integrations[k]?.mode === 'mock');
  const allLive =
    integrations && ORDER.every((k) => integrations[k]?.mode === 'live');

  return (
    <>
      <Topbar
        title="Settings"
        subtitle="Integration connectivity"
        right={
          <button className="btn btn-sm" onClick={configQ.refetch} title="Re-check">
            <IconRefresh size={14} /> Re-check
          </button>
        }
      />
      <div className="content">
        <div className="content-narrow">
          <section className="theme-panel card">
            <div className="theme-panel-copy"><span className="section-kicker">APPEARANCE</span><h2>Make it yours</h2><p>Theme and accent choices are saved in this browser.</p></div>
            <div className="theme-controls">
              <div className="theme-mode-switch"><button type="button" className={theme.mode === 'dark' ? 'active' : ''} onClick={() => theme.setMode('dark')} aria-pressed={theme.mode === 'dark'}><IconMoon size={15} /> Dark</button><button type="button" className={theme.mode === 'light' ? 'active' : ''} onClick={() => theme.setMode('light')} aria-pressed={theme.mode === 'light'}><IconSun size={15} /> Light</button></div>
              <div className="accent-swatches" aria-label="Accent color">
                {Object.entries(theme.accents).map(([key, accent]) => <button type="button" key={key} className={`accent-swatch ${theme.accent === key ? 'active' : ''}`} onClick={() => theme.setAccent(key)} style={{ '--swatch': accent.color }} title={accent.name} aria-label={`Use ${accent.name} accent`} aria-pressed={theme.accent === key} />)}
              </div>
            </div>
          </section>
          {configQ.loading && !cfg ? (
            <EmptyState title="Checking integrations…" icon={() => <Spinner />} />
          ) : configQ.error ? (
            <EmptyState icon={IconAlert} title="Couldn't reach the API">
              {configQ.error.message}
            </EmptyState>
          ) : (
            <>
              {/* Mode banner */}
              <div className="card card-pad" style={{ marginBottom: 16 }}>
                {allLive ? (
                  <div className="flex gap-12" style={{ alignItems: 'flex-start' }}>
                    <span style={{ color: 'var(--green)', marginTop: 2 }}><IconCheck size={18} /></span>
                    <div>
                      <div className="fw-600">All integrations are live</div>
                        <div className="muted text-sm">DeployHub is talking to Setup Jenkins, Delivery Jenkins, Bitbucket and the database.</div>
                    </div>
                  </div>
                ) : (
                  <div className="flex gap-12" style={{ alignItems: 'flex-start' }}>
                    <span style={{ color: 'var(--amber)', marginTop: 2 }}><IconAlert size={18} /></span>
                    <div>
                      <div className="fw-600">Running in demo mode</div>
                      <div className="muted text-sm">
                        {anyMock
                          ? 'Some integrations are simulated so the app runs end-to-end without external infrastructure. Deploys, logs and onboarding are realistic but not real. Set the environment variables below to connect the real services.'
                          : 'Integration status.'}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Integration cards */}
              <div className="stack-gap">
                {ORDER.map((key) => {
                  const info = integrations[key] || { mode: 'mock' };
                  const meta = META[key];
                  const Icon = meta.icon;
                  const live = info.mode === 'live';
                  return (
                    <div key={key} className="card card-pad">
                      <div className="flex-between" style={{ flexWrap: 'wrap', gap: 12 }}>
                        <div className="flex gap-12" style={{ alignItems: 'center' }}>
                          <span
                            style={{
                              display: 'inline-flex',
                              width: 36,
                              height: 36,
                              borderRadius: 8,
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: 'var(--bg)',
                              border: '1px solid var(--border)',
                              color: 'var(--text-2)',
                            }}
                          >
                            <Icon size={18} />
                          </span>
                          <div>
                            <div className="fw-600">{meta.label}</div>
                            <div className="muted text-sm">{meta.desc}</div>
                          </div>
                        </div>
                        <span className={`badge-soft ${live ? 'live' : 'mock'}`}>{live ? 'Live' : 'Simulated'}</span>
                      </div>

                      <div className="mt-16">
                        {key === 'database' ? (
                          <DetailRow label="Store" value={info.kind || (live ? 'postgres' : 'in-memory')} />
                        ) : (
                          <DetailRow label="Endpoint" value={info.url || 'Not configured'} mono={Boolean(info.url)} />
                        )}
                        {!live && (
                          <div className="hint mt-8">
                            Set {meta.envVars.map((v, i) => (
                              <span key={v}>
                                <code className="mono">{v}</code>
                                {i < meta.envVars.length - 1 ? ', ' : ''}
                              </span>
                            ))}{' '}
                            in <code className="mono">server/.env</code> to connect a real {meta.label}.
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="muted text-sm mt-16" style={{ textAlign: 'center' }}>
                Configuration is read from <code className="mono">server/.env</code> — see{' '}
                <code className="mono">server/.env.example</code>. Tokens are never sent to the browser.
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
