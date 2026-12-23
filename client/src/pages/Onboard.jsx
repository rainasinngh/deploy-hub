import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { usePolling } from '../hooks/usePolling.js';
import { useToast } from '../context/ToastContext.jsx';
import Topbar from '../components/Topbar.jsx';
import Spinner from '../components/Spinner.jsx';
import WizardSteps from '../components/WizardSteps.jsx';
import Tracker from '../components/Tracker.jsx';
import { IconCheck, IconChevronRight, IconArrowLeft, IconRocket } from '../lib/icons.jsx';
import { stackLabel } from '../lib/format.js';
const STEP_LABELS = ['Repository', 'Stack', 'Deployment', 'Environments', 'Variables', 'Preview', 'Confirm'];
const ALL_ENVS = ['QA', 'UAT', 'PROD', 'QA-SAAS'];
const ENV_DESC = { QA: 'Quality assurance', UAT: 'User acceptance', PROD: 'Production', 'QA-SAAS': 'SaaS QA tenant' };

/** Checks that a port is an integer between 1 and 65535. */
const isValidPort = (value) => /^\d+$/.test(String(value ?? '')) && Number(value) >= 1 && Number(value) <= 65535;
const STACKS = [
  { value: 'php-laravel', label: 'PHP / Laravel', hint: 'composer.json' },
  { value: 'nodejs', label: 'Node.js', hint: 'package.json' },
  { value: 'java', label: 'Java', hint: 'pom.xml' },
  { value: 'wordpress', label: 'WordPress', hint: 'wp-config.php' },
  { value: 'docker', label: 'Docker', hint: 'Dockerfile' },
];

/** Renders the summary row React component. */
function SummaryRow({ label, value }) {
  return (
    <div className="flex-between" style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
      <span className="muted text-sm">{label}</span>
      <span className="fw-600 text-sm" style={{ textAlign: 'right', maxWidth: '70%' }}>{value}</span>
    </div>
  );
}

/** Coordinates onboarding state, validation, preview, and setup submission. */
export default function Onboard() {
  const navigate = useNavigate();
  const toast = useToast();

  const [step, setStep] = useState(0);
  const [operation, setOperation] = useState('new-project');
  const [projects, setProjects] = useState([]);
  const [existingProjectId, setExistingProjectId] = useState('');
  const [name, setName] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [repoState, setRepoState] = useState({ status: 'idle' }); // idle | checking | valid | invalid
  const [stack, setStack] = useState(null);
  const [deployMode, setDeployMode] = useState('dockerized');
  const [detection, setDetection] = useState(null);
  const [detecting, setDetecting] = useState(false);
  const [selectedEnvs, setSelectedEnvs] = useState({}); // { [envName]: vmId }
  const [environmentOptions, setEnvironmentOptions] = useState({});
  const [vms, setVms] = useState([]);
  const [addingVmFor, setAddingVmFor] = useState(null);
  const [vmDraft, setVmDraft] = useState({ name: '', host: '', agentLabel: '' });
  const [addingVm, setAddingVm] = useState(false);
  const [preview, setPreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [fileTab, setFileTab] = useState('project.yml');

  const [phase, setPhase] = useState('wizard'); // wizard | provisioning
  const [onboardId, setOnboardId] = useState(null);
  const [retrySourceId, setRetrySourceId] = useState(null);
  const doneRef = useRef(false);

  useEffect(() => {
    api.vms().then(setVms).catch(() => setVms([]));
    api.projects().then(setProjects).catch(() => setProjects([]));
  }, []);

  // Restore the last in-progress or failed setup after a page refresh.
  useEffect(() => {
    const savedId = sessionStorage.getItem('deployhub:last-onboarding-id');
    let active = true;
    const restore = savedId
      ? api.onboard.progress(savedId)
      : api.onboard.resume().then((result) => result.onboarding);
    restore.then((saved) => {
      if (!active) return;
      if (!saved) return;
      if (saved.status === 'done') {
        sessionStorage.removeItem('deployhub:last-onboarding-id');
        return;
      }
      const cfg = saved.config;
      if (cfg) {
        setName(cfg.name || '');
        setRepoUrl(cfg.repoUrl || '');
        setRepoState({ status: cfg.repoUrl ? 'valid' : 'idle' });
        setStack(cfg.stack || null);
        setDeployMode(cfg.deployMode || 'dockerized');
        setOperation(cfg.operation || 'new-project');
        setExistingProjectId(cfg.projectId || '');
        setSelectedEnvs(Object.fromEntries((cfg.environments || []).map((env) => [env.name, env.vmId])));
        setEnvironmentOptions(Object.fromEntries((cfg.environments || []).map((env) => [env.name, {
          vmSetup: env.vmSetup || '',
          branch: env.branch || '',
          domain: env.domain || '',
          webPort: env.webPort || '',
          phpPort: env.phpPort || '',
          javaVersion: env.javaVersion || '21',
          buildProfile: env.buildProfile || 'prod',
          projectSubdir: env.projectSubdir || '.',
          phpVersion: env.phpVersion || '8.2',
          requiresAppEnv: Boolean(env.requiresAppEnv),
          requiresDockerEnv: Boolean(env.requiresDockerEnv),
          // Secrets deliberately are not included in persisted onboarding data.
          appEnvContent: '',
          dockerEnvContent: '',
        }] )));
      }
      doneRef.current = false;
      sessionStorage.setItem('deployhub:last-onboarding-id', saved.id);
      setOnboardId(saved.id);
      setPhase('provisioning');
    }).catch(() => {
      if (active) sessionStorage.removeItem('deployhub:last-onboarding-id');
    });
    return () => { active = false; };
  }, []);

  /** Maps wizard state to the onboarding API shape; includes env-file values only on confirmation. */
  const envArray = ({ includeSecrets = false } = {}) => Object.entries(selectedEnvs).map(([envName, vmId]) => ({
    name: envName,
    vmId,
    vmSetup: environmentOptions[envName]?.vmSetup || '',
    branch: environmentOptions[envName]?.branch || '',
    domain: environmentOptions[envName]?.domain || '',
    ...(includeSecrets ? {
      appEnvContent: environmentOptions[envName]?.appEnvContent || '',
      dockerEnvContent: environmentOptions[envName]?.dockerEnvContent || '',
    } : {}),
    ...(['nodejs', 'java'].includes(stack) ? { webPort: environmentOptions[envName]?.webPort || '' } : {}),
    ...(stack === 'php-laravel' ? { phpPort: environmentOptions[envName]?.phpPort || '' } : {}),
    javaVersion: environmentOptions[envName]?.javaVersion || '21',
    buildProfile: environmentOptions[envName]?.buildProfile || 'prod',
    projectSubdir: environmentOptions[envName]?.projectSubdir || '.',
    phpVersion: environmentOptions[envName]?.phpVersion || '8.2',
  }));

  /** Looks up the display name for a selected VM. */
  const vmName = (id) => vms.find((v) => v.id === id)?.name || id;
  const selectedProject = projects.find((p) => p.id === existingProjectId);

  // ---- Step actions ----
  function onRepoChange(v) {
    setRepoUrl(v);
    setRepoState({ status: 'idle' });
    setDetection(null); // repo changed → detection is stale
  }

  /** Stores the project selected in the repository step and advances the onboarding state. */
  function chooseProject(projectId) {
    setExistingProjectId(projectId);
    setSelectedEnvs({});
    const project = projects.find((p) => p.id === projectId);
    if (!project) {
      setName('');
      setRepoUrl('');
      setStack(null);
      setRepoState({ status: 'idle' });
      return;
    }
    setName(project.name);
    setRepoUrl(project.repoUrl);
    setStack(project.stack);
    setDeployMode(project.deployMode || 'dockerized');
    setRepoState({ status: 'valid', data: { project: project.bitbucketProject, repo: project.bitbucketRepo } });
  }

  /** Validates the repository using the configured mock Bitbucket fixtures. */
  async function validateRepo() {
    setRepoState({ status: 'checking' });
    try {
      const r = await api.onboard.validateRepo(repoUrl);
      if (r.valid) setRepoState({ status: 'valid', data: r });
      else setRepoState({ status: 'invalid', message: r.message || 'Repository not found' });
    } catch (e) {
      setRepoState({ status: 'invalid', message: e.message });
    }
  }

  /** Requests stack detection from the API using the selected repository. */
  async function runDetect() {
    if (operation === 'add-environment') return;
    setDetecting(true);
    try {
      const d = await api.onboard.detectStack(repoUrl);
      setDetection(d);
      setStack((prev) => prev || d.stack);
    } catch (e) {
      toast.error('Stack detection failed', e.message);
    } finally {
      setDetecting(false);
    }
  }

  /** Adds or removes an environment from the onboarding selection. */
  function toggleEnv(envName) {
    setSelectedEnvs((prev) => {
      const next = { ...prev };
      if (envName in next) delete next[envName];
      else next[envName] = '';
      return next;
    });
    setEnvironmentOptions((prev) => ({
      ...prev,
      [envName]: prev[envName] || {
        vmSetup: '',
        branch: '',
        domain: '',
        appEnvContent: '',
        dockerEnvContent: '',
        webPort: '',
        phpPort: '',
        javaVersion: '21',
        buildProfile: 'prod',
        projectSubdir: '.',
        phpVersion: '8.2',
      },
    }));
  }

  /** Validates and saves a VM target through the VM inventory API. */
  async function createTargetVm(envName) {
    setAddingVm(true);
    try {
      const vm = await api.createVm({ ...vmDraft, envType: envName });
      setVms((prev) => [...prev, vm]);
      setSelectedEnvs((prev) => ({ ...prev, [envName]: vm.id }));
      setAddingVmFor(null);
      setVmDraft({ name: '', host: '', agentLabel: '' });
      toast.success('Target added', `${vm.name} is now available for ${envName}.`);
    } catch (e) {
      toast.error('Could not add target', e.message);
    } finally {
      setAddingVm(false);
    }
  }

  /** Applies one field change to the selected environment configuration. */
  function updateEnvironment(envName, patch) {
    setEnvironmentOptions((prev) => ({ ...prev, [envName]: { ...prev[envName], ...patch } }));
  }

  /** Requests generated setup files for the current onboarding configuration. */
  async function loadPreview() {
    setPreviewLoading(true);
    setPreviewError('');
    try {
      const p = await api.onboard.preview({
        name, repoUrl, stack, deployMode, environments: envArray(),
        operation, projectId: operation === 'add-environment' ? existingProjectId : undefined,
      });
      setPreview(p);
    } catch (e) {
      setPreview(null);
      const message = e.requestId ? `${e.message} (request ${e.requestId})` : e.message;
      setPreviewError(message);
      toast.error('Preview failed', message);
    } finally {
      setPreviewLoading(false);
    }
  }

  /** Submits the confirmed onboarding request and starts provisioning. */
  async function confirm() {
    try {
      const cfg = {
        name, repoUrl, stack, deployMode, environments: envArray({ includeSecrets: true }),
        operation, projectId: operation === 'add-environment' ? existingProjectId : undefined,
      };
      const r = retrySourceId
        ? await api.onboard.retry(retrySourceId, { environments: cfg.environments })
        : await api.onboard.confirm(cfg);
      sessionStorage.setItem('deployhub:last-onboarding-id', r.onboardingId);
      setRetrySourceId(null);
      doneRef.current = false;
      setOnboardId(r.onboardingId);
      setPhase('provisioning');
    } catch (e) {
      toast.error('Onboarding failed', e.message);
    }
  }

  /** Reopens the saved setup configuration so the failed attempt can be retried. */
  function prepareRetry() {
    if (!onboardId) return;
    setRetrySourceId(onboardId);
    setStep(4);
    setPreview(null);
    setPreviewError('');
    setPhase('wizard');
    toast.info('Retry setup', 'Review the variables step and re-enter any secret env file values; they are not stored by DeployHub.');
  }

  /** Dismisses this failed attempt and clears the wizard to start another project setup. */
  async function startAnotherSetup() {
    try {
      if (onboardId) await api.onboard.dismiss(onboardId);
      sessionStorage.removeItem('deployhub:last-onboarding-id');
      setOnboardId(null);
      setRetrySourceId(null);
      doneRef.current = false;
      setPhase('wizard');
      setStep(0);
      setOperation('new-project');
      setExistingProjectId('');
      setName('');
      setRepoUrl('');
      setRepoState({ status: 'idle' });
      setStack(null);
      setDeployMode('dockerized');
      setDetection(null);
      setSelectedEnvs({});
      setEnvironmentOptions({});
      setPreview(null);
      setPreviewError('');
    } catch (err) {
      toast.error('Could not dismiss failed setup', err.message);
    }
  }

  // ---- Gating ----
  const envsReady = envArray().length > 0 && envArray().every((e) => {
    if (!e.vmId || !e.vmSetup || !e.branch.trim()) return false;
    if (['nodejs', 'java'].includes(stack) && !isValidPort(e.webPort)) return false;
    if (stack === 'php-laravel' && !isValidPort(e.phpPort)) return false;
    if (deployMode === 'flat' && stack === 'java' && !environmentOptions[e.name]?.projectSubdir?.trim()) return false;
    return true;
  });
  const variablesReady = envArray().every((e) => {
    const options = environmentOptions[e.name] || {};
    if ((options.requiresAppEnv || stack === 'php-laravel') && !options.appEnvContent?.trim()) return false;
    if ((options.requiresDockerEnv
      || (deployMode === 'dockerized' && ['php-laravel', 'java'].includes(stack)))
      && !options.dockerEnvContent?.trim()) return false;
    return true;
  });
  const canLeave = [
    name.trim() && repoState.status === 'valid',
    Boolean(stack) && !detecting,
    Boolean(deployMode),
    envsReady,
    variablesReady,
    Boolean(preview) && !previewLoading,
    true,
  ];

  /** Advances the wizard only when the current step is valid. */
  function goNext() {
    if (!canLeave[step]) return;
    const next = step + 1;
    setStep(next);
    if (next === 1 && !detection && operation === 'new-project') runDetect();
    if (next === 5) loadPreview();
  }

  /** Returns the wizard to its previous step. */
  const goBack = () => setStep((s) => Math.max(0, s - 1));

  // ---- Progress polling (provisioning phase) ----
  const progressQ = usePolling(
    () => (onboardId ? api.onboard.progress(onboardId) : Promise.resolve(null)),
    1200,
    {
      enabled: phase === 'provisioning' && Boolean(onboardId) && !doneRef.current,
      deps: [onboardId, phase],
    },
  );
  const progress = progressQ.data;
  const finished = progress && (progress.status === 'done' || progress.status === 'failed');
  if (finished) doneRef.current = true;

  useEffect(() => {
    if (progress?.status === 'done' && !doneRef.currentToast) {
      doneRef.currentToast = true;
      sessionStorage.removeItem('deployhub:last-onboarding-id');
      toast.success('Project onboarded', `${name} is ready on the dashboard.`);
    }
  }, [progress, name, toast]);

  // ---- Render ----
  if (phase === 'provisioning') {
    return (
      <>
        <Topbar title="Setup in progress" subtitle={`DeployHub is preparing ${name} through the setup pipeline`} />
        <div className="content onboarding-content">
          <div className="provision-workspace">
            <section className="provision-main card card-pad">
              <div className="work-kicker"><span className="live-indicator" /> LIVE SETUP TRACKER</div>
              <h2 style={{ marginBottom: 4 }}>Provisioning {name}</h2>
              <p className="muted text-sm" style={{ marginTop: 0 }}>
                Hang tight — this runs the setup pipeline, commits your files and registers the project.
              </p>
              <div className="mt-16">
                <Tracker steps={progress?.steps || []} />
              </div>

              {progress?.status === 'done' && (
                <div className="mt-24 flex gap-12">
                  <button className="btn btn-primary" onClick={() => navigate('/')}>
                    <IconCheck size={15} /> Go to dashboard
                  </button>
                  <button
                    className="btn"
                    onClick={() =>
                      progress.projectId
                        ? navigate(`/logs/${progress.projectId}`)
                        : navigate('/')
                    }
                  >
                    View logs
                  </button>
                </div>
              )}
              {progress?.status === 'failed' && (
                <div className="mt-16">
                  <div className="inline-error">
                    Onboarding failed{progress.failedStep ? ` during ${progress.failedStep}` : ''}: {progress.error}
                  </div>
                  {progress.setupBuildUrl && (
                    <a className="btn mt-8" href={progress.setupBuildUrl} target="_blank" rel="noreferrer">
                      Open Jenkins build{progress.attempt ? ` · attempt ${progress.attempt}` : ''}
                    </a>
                  )}
                  <button className="btn btn-primary mt-8" onClick={prepareRetry}>
                    <IconRocket size={15} /> Retry this setup
                  </button>
                  <button className="btn mt-8" onClick={startAnotherSetup}>
                    Start a different setup
                  </button>
                </div>
              )}
              {progress?.status === 'running' && progress.monitorError && (
                <div className="hint mt-16">Jenkins status check issue: {progress.monitorError}. DeployHub is retrying the status check.</div>
              )}
              {progress?.status === 'running' && progress.setupQueueMessage && (
                <div className="hint mt-16">Jenkins queue: {progress.setupQueueMessage}</div>
              )}
            </section>
            <aside className="onboard-rail card card-pad">
              <span className="section-kicker">SETUP REQUEST</span><h3>{name || 'New application'}</h3>
              <p className="rail-repo">{repoUrl || 'Repository details'}</p>
              <div className="rail-detail"><span>Stack</span><strong>{stackLabel(stack)}</strong></div>
              <div className="rail-detail"><span>Targets</span><strong>{envArray().length || '—'} environment{envArray().length === 1 ? '' : 's'}</strong></div>
              <div className="rail-flow"><span className="section-kicker">WHAT HAPPENS NEXT</span>{['Provision VM', 'Prepare application', 'Create Jenkins jobs', 'Deploy and verify'].map((label, i) => <div className="rail-flow-step" key={label}><span>{String(i + 1).padStart(2, '0')}</span>{label}</div>)}</div>
            </aside>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <Topbar title="Set up an application" subtitle="Connect a repository and prepare its deployment environments" />
      <div className="content onboarding-content">
        <div className="onboarding-layout">
          <section className="onboarding-main">
          <div className="onboard-heading"><div><span className="section-kicker">APPLICATION SETUP</span><h2>From repository to ready-to-deploy</h2><p>Review each stage before DeployHub sends the setup request to Jenkins.</p></div><span className="onboard-time">7 steps <i>·</i> Preview before launch</span></div>
          <WizardSteps steps={STEP_LABELS} current={step} />

          <div className="card card-pad">
            {/* Step 1 — Repository */}
            {step === 0 && (
              <div>
                <h2 style={{ marginBottom: 16 }}>Repository</h2>
                <div className="field">
                  <label className="label">Setup type</label>
                  <select
                    className="select"
                    value={operation}
                    onChange={(e) => {
                      setOperation(e.target.value);
                      setExistingProjectId('');
                      setName(''); setRepoUrl(''); setStack(null); setDetection(null);
                    setDeployMode('dockerized'); setRepoState({ status: 'idle' }); setSelectedEnvs({}); setEnvironmentOptions({});
                    }}
                  >
                    <option value="new-project">Set up a new project</option>
                    <option value="add-environment">Add an environment to an existing project</option>
                  </select>
                </div>
                {operation === 'add-environment' && (
                  <div className="field">
                    <label className="label">Existing project</label>
                    <select className="select" value={existingProjectId} onChange={(e) => chooseProject(e.target.value)}>
                      <option value="">Select a project…</option>
                      {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </div>
                )}
                <div className="field">
                  <label className="label">App name</label>
                  <input
                    className="input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Loyalty Service"
                    readOnly={operation === 'add-environment'}
                  />
                </div>
                <div className="field">
                  <label className="label">Bitbucket repository URL</label>
                  <div className="input-row">
                    <input
                      className={`input ${repoState.status === 'invalid' ? 'is-error' : ''}`}
                      value={repoUrl}
                      onChange={(e) => onRepoChange(e.target.value)}
                      placeholder="https://bitbucket.org/your-workspace/repo.git"
                      readOnly={operation === 'add-environment'}
                    />
                    {operation === 'new-project' && <button
                      className="btn"
                      onClick={validateRepo}
                      disabled={!repoUrl || repoState.status === 'checking'}
                    >
                      {repoState.status === 'checking' ? <Spinner /> : 'Validate'}
                    </button>}
                  </div>
                  {repoState.status === 'valid' && (
                    <div className="inline-ok">
                      <IconCheck size={14} /> {operation === 'add-environment'
                        ? `Using ${repoState.data.project || name} / ${repoState.data.repo || repoUrl}`
                        : `Found ${repoState.data.project}/${repoState.data.repo} (default branch: ${repoState.data.defaultBranch})`}
                    </div>
                  )}
                  {repoState.status === 'invalid' && <div className="inline-error">{repoState.message}</div>}
                  <div className="hint">{operation === 'add-environment' ? 'Repository details are inherited from the selected project.' : 'Validated against the Bitbucket API before you continue.'}</div>
                </div>
              </div>
            )}

            {/* Step 2 — Stack */}
            {step === 1 && (
              <div>
                <h2 style={{ marginBottom: 8 }}>Detected stack</h2>
                {detecting ? (
                  <div className="center-state"><Spinner /> <span className="muted">Scanning repository files…</span></div>
                ) : (
                  <>
                    <p className="hint" style={{ marginTop: 0 }}>
                      Signal files found: {detection?.detectedFiles?.length ? detection.detectedFiles.join(', ') : '—'}.
                      Confirm or change the stack below.
                    </p>
                    <div className="choice-grid mt-16">
                      {STACKS.map((s) => (
                        <label key={s.value} className={`choice ${stack === s.value ? 'selected' : ''}`}>
                          <input
                            type="radio"
                            name="stack"
                            checked={stack === s.value}
                            onChange={() => { setStack(s.value); if (s.value === 'wordpress') setDeployMode('dockerized'); }}
                            disabled={operation === 'add-environment'}
                          />
                          <div>
                            <div className="choice-title">{s.label}</div>
                            <div className="choice-sub">{s.hint}</div>
                          </div>
                        </label>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Step 3 — Deployment mode */}
            {step === 2 && (
              <div>
                <h2 style={{ marginBottom: 8 }}>Choose a deployment mode</h2>
                <p className="hint" style={{ marginTop: 0 }}>Choose how DeployHub will run this stack on the target VM.</p>
                <div className="choice-grid deploy-mode-grid mt-16">
                  <label className={`choice ${deployMode === 'dockerized' ? 'selected' : ''}`}>
                    <input type="radio" name="deployMode" checked={deployMode === 'dockerized'} onChange={() => setDeployMode('dockerized')} disabled={operation === 'add-environment'} />
                    <div><div className="choice-title">Dockerized</div><div className="choice-sub">Build and run the application with Docker Compose.</div></div>
                  </label>
                  <label className={`choice ${deployMode === 'flat' ? 'selected' : ''} ${stack === 'wordpress' ? 'disabled' : ''}`}>
                    <input type="radio" name="deployMode" checked={deployMode === 'flat'} onChange={() => setDeployMode('flat')} disabled={operation === 'add-environment' || stack === 'wordpress'} />
                    <div><div className="choice-title">Flat setup</div><div className="choice-sub">Install the runtime directly on the VM; Nginx serves or proxies the app. {stack === 'wordpress' ? 'Not available for WordPress yet.' : ''}</div></div>
                  </label>
                </div>
                {operation === 'add-environment' && <div className="hint mt-8">This project already uses {deployMode === 'dockerized' ? 'Dockerized deployment' : 'Flat setup'}; additional environments keep the same mode.</div>}
              </div>
            )}

            {/* Step 4 — Environments */}
            {step === 3 && (
              <div>
                <h2 style={{ marginBottom: 8 }}>Environments</h2>
                <p className="hint" style={{ marginTop: 0 }}>
                  {operation === 'add-environment' ? 'Choose environments this project does not have yet and assign a real target VM.' : 'Select environments to create, then choose a configured target or add your own host.'}
                </p>
                <div className="stack-gap mt-16">
                  {ALL_ENVS.filter((envName) => operation !== 'add-environment' || !selectedProject?.environments.some((e) => e.name === envName)).map((envName) => {
                    const selected = envName in selectedEnvs;
                    return (
                      <div key={envName} className="card card-pad" style={{ borderColor: selected ? 'var(--accent)' : 'var(--border)' }}>
                        <label className="flex gap-12" style={{ alignItems: 'center', cursor: 'pointer' }}>
                          <input type="checkbox" checked={selected} onChange={() => toggleEnv(envName)} style={{ width: 16, height: 16, accentColor: 'var(--accent)' }} />
                          <div>
                            <div className="choice-title">{envName}</div>
                            <div className="choice-sub">{ENV_DESC[envName]}</div>
                          </div>
                        </label>
                        {selected ? (
                          <div className="mt-16" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                            <div className="field">
                              <label className="label">Target VM</label>
                              <div className="flex gap-8">
                                <select className="select" value={selectedEnvs[envName] || ''} onChange={(e) => setSelectedEnvs((prev) => ({ ...prev, [envName]: e.target.value }))}>
                                <option value="">Select a configured target…</option>
                                {vms.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.host}</option>)}
                                </select>
                                <button className="btn" type="button" onClick={() => { setAddingVmFor(envName); setVmDraft({ name: '', host: '', agentLabel: '' }); }}>Add target</button>
                              </div>
                              {addingVmFor === envName && (
                                <div className="card card-pad mt-8">
                                  <div className="choice-title">Add a real {envName} target</div>
                                  <div className="hint">Use the host address reachable by Ansible. Configure SSH access in the Ansible/Jenkins inventory and enter the matching Jenkins agent label.</div>
                                  <div className="mt-8" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
                                    <input className="input" aria-label="VM name" placeholder="VM name" value={vmDraft.name} onChange={(e) => setVmDraft((v) => ({ ...v, name: e.target.value }))} />
                                    <input className="input" aria-label="VM host" placeholder="IP address or hostname" value={vmDraft.host} onChange={(e) => setVmDraft((v) => ({ ...v, host: e.target.value }))} />
                                    <input className="input" aria-label="Jenkins agent label" placeholder="Jenkins agent label" value={vmDraft.agentLabel} onChange={(e) => setVmDraft((v) => ({ ...v, agentLabel: e.target.value }))} />
                                  </div>
                                  <div className="flex gap-8 mt-8">
                                    <button className="btn btn-primary" type="button" disabled={addingVm || !vmDraft.name.trim() || !vmDraft.host.trim() || !vmDraft.agentLabel.trim()} onClick={() => createTargetVm(envName)}>{addingVm ? 'Adding…' : 'Save target'}</button>
                                    <button className="btn" type="button" disabled={addingVm} onClick={() => setAddingVmFor(null)}>Cancel</button>
                                  </div>
                                </div>
                              )}
                            </div>
                            <div className="field">
                              <label className="label">Server state</label>
                              <select className="select" value={environmentOptions[envName]?.vmSetup || ''} onChange={(e) => updateEnvironment(envName, { vmSetup: e.target.value })}>
                                <option value="">Choose server state…</option>
                                <option value="existing">Existing VM (agent already configured)</option>
                                <option value="new">New VM (provision; agent registration stays manual)</option>
                              </select>
                            </div>
                            <div className="field">
                              <label className="label">Deployment branch</label>
                              <input className="input" value={environmentOptions[envName]?.branch || ''} onChange={(e) => updateEnvironment(envName, { branch: e.target.value })} placeholder="Branch name" />
                            </div>
                            {['nodejs', 'java'].includes(stack) && <div className="field">
                              <label className="label">Application port</label>
                              <input className="input" type="number" step="1" min="1" max="65535" value={environmentOptions[envName]?.webPort || ''} onChange={(e) => updateEnvironment(envName, { webPort: e.target.value })} placeholder={deployMode === 'dockerized' ? 'Host port published by Docker' : 'Application port'} />
                              <div className="hint">Nginx uses this port to reach the application process.</div>
                              {environmentOptions[envName]?.webPort && !isValidPort(environmentOptions[envName]?.webPort) && <div className="inline-error">Enter a whole-number port from 1 to 65535.</div>}
                            </div>}
                            {stack === 'php-laravel' && <div className="field">
                              <label className="label">PHP-FPM port</label>
                              <input className="input" type="number" step="1" min="1" max="65535" value={environmentOptions[envName]?.phpPort || ''} onChange={(e) => updateEnvironment(envName, { phpPort: e.target.value })} placeholder="Port from docker-compose.yml" />
                              <div className="hint">Used by the generated Nginx configuration.</div>
                              {environmentOptions[envName]?.phpPort && !isValidPort(environmentOptions[envName]?.phpPort) && <div className="inline-error">Enter a whole-number port from 1 to 65535.</div>}
                            </div>}
                            {deployMode === 'flat' && stack === 'java' && <>
                              <div className="field"><label className="label">Java version</label><input className="input" value={environmentOptions[envName]?.javaVersion || '21'} onChange={(e) => updateEnvironment(envName, { javaVersion: e.target.value })} placeholder="21" /></div>
                              <div className="field"><label className="label">Maven profile</label><input className="input" value={environmentOptions[envName]?.buildProfile || 'prod'} onChange={(e) => updateEnvironment(envName, { buildProfile: e.target.value })} placeholder="prod" /></div>
                              <div className="field"><label className="label">Maven project directory</label><input className="input" value={environmentOptions[envName]?.projectSubdir || '.'} onChange={(e) => updateEnvironment(envName, { projectSubdir: e.target.value })} placeholder="." /></div>
                            </>}
                            {deployMode === 'flat' && stack === 'php-laravel' && <div className="field"><label className="label">PHP version</label><input className="input" value={environmentOptions[envName]?.phpVersion || '8.2'} onChange={(e) => updateEnvironment(envName, { phpVersion: e.target.value })} placeholder="8.2" /></div>}
                            <div className="field">
                              <label className="label">Domain (optional)</label>
                              <input className="input" value={environmentOptions[envName]?.domain || ''} onChange={(e) => updateEnvironment(envName, { domain: e.target.value })} placeholder="Hostname, if configured" />
                            </div>
                          </div>
                        ) : (
                          <span className="muted text-sm">Not selected</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Step 5 — Environment variables */}
            {step === 4 && (
              <div>
                <h2 style={{ marginBottom: 8 }}>Environment variables</h2>
                <p className="hint" style={{ marginTop: 0 }}>Enter KEY=value lines for each environment. DeployHub sends these files to Setup Jenkins, which temporarily binds them while Ansible installs them on the target VM. The raw values are excluded from previews, Jenkins build parameters, and DeployHub's saved onboarding record.</p>
                <div className="stack-gap mt-16">
                  {envArray().map((environment) => (
                    <section className="card card-pad" key={environment.name}>
                      <div className="choice-title">{environment.name} · {vmName(environment.vmId)}</div>
                      <div className="field mt-16">
                        <label className="label">Application .env{environmentOptions[environment.name]?.requiresAppEnv ? ' · required for retry' : ''}</label>
                        <textarea className="input env-editor" rows="7" spellCheck="false" autoComplete="off" value={environmentOptions[environment.name]?.appEnvContent || ''} onChange={(e) => updateEnvironment(environment.name, { appEnvContent: e.target.value })} placeholder={'APP_ENV=production\nDATABASE_URL=…\nAPI_KEY=…'} />
                        <div className="hint">Written to the app directory with owner-only permissions. Required for Laravel.</div>
                      </div>
                      {deployMode === 'dockerized' && <div className="field mt-16">
                        <label className="label">Docker Compose .docker.env{environmentOptions[environment.name]?.requiresDockerEnv ? ' · required for retry' : ''}</label>
                        <textarea className="input env-editor" rows="6" spellCheck="false" autoComplete="off" value={environmentOptions[environment.name]?.dockerEnvContent || ''} onChange={(e) => updateEnvironment(environment.name, { dockerEnvContent: e.target.value })} placeholder={'APP_IMAGE=my-app:latest\nHOST_PORT=3000'} />
                        <div className="hint">Used by docker-compose.yml for image names, ports, and container settings. Required for Dockerized Java.</div>
                      </div>}
                    </section>
                  ))}
                </div>
                <div className="hint mt-16">You don’t need to create Jenkins credentials or enter credential IDs. DeployHub creates temporary file credentials for this setup, then Setup Jenkins deletes them after the run.</div>
              </div>
            )}

            {/* Step 6 — Preview */}
            {step === 5 && (
              <div>
                <h2 style={{ marginBottom: 8 }}>Preview deployment configuration</h2>
                {previewLoading ? (
                  <div className="center-state"><Spinner /> <span className="muted">Generating files…</span></div>
                ) : preview ? (
                  <>
                    <p className="hint" style={{ marginTop: 0 }}>The first two tabs are generated files that Setup Jenkins commits to your selected Bitbucket branch. Ansible variables are a separate per-environment request payload, written to a temporary Jenkins workspace file and removed after setup; they are not committed.</p>
                    <div className="file-tabs mt-8">
                      <button className={`file-tab ${fileTab === 'project.yml' ? 'active' : ''}`} onClick={() => setFileTab('project.yml')}>
                        .jenkins/project.yml
                      </button>
                      <button className={`file-tab ${fileTab === 'Jenkinsfile' ? 'active' : ''}`} onClick={() => setFileTab('Jenkinsfile')}>
                        Jenkinsfile
                      </button>
                      <button className={`file-tab ${fileTab === 'ansibleVars' ? 'active' : ''}`} onClick={() => setFileTab('ansibleVars')}>
                        Ansible values (not committed)
                      </button>
                    </div>
                    <pre className="pre-file">{fileTab === 'project.yml' ? preview.projectYml : fileTab === 'Jenkinsfile' ? preview.jenkinsfile : JSON.stringify(preview.ansibleVars, null, 2)}</pre>
                  </>
                ) : previewError ? (
                  <div>
                    <div className="inline-error">Could not generate preview: {previewError}</div>
                    <button className="btn mt-8" onClick={loadPreview} disabled={previewLoading}>Retry preview</button>
                    <div className="hint mt-8">If the values are incorrect, go back to Environments and check the selected VM, server state, branch, and application port.</div>
                  </div>
                ) : (
                  <div className="muted">No preview available. Try generating it again.</div>
                )}
              </div>
            )}

            {/* Step 7 — Confirm */}
            {step === 6 && (
              <div>
                <h2 style={{ marginBottom: 8 }}>Confirm</h2>
                <p className="hint" style={{ marginTop: 0 }}>Review the configuration before provisioning.</p>
                <div className="mt-16">
                  <SummaryRow label="Setup type" value={operation === 'new-project' ? 'New project' : 'Add environment'} />
                  <SummaryRow label="App name" value={name} />
                  <SummaryRow label="Repository" value={repoUrl} />
                  <SummaryRow label="Stack" value={stackLabel(stack)} />
                  <SummaryRow label="Deployment type" value={deployMode === 'dockerized' ? 'Dockerized (Docker Compose)' : 'Flat setup (runtime on VM)'} />
                  <SummaryRow
                    label="Environments"
                    value={envArray().map((e) => `${e.name} → ${vmName(e.vmId)} (${e.vmSetup} VM, ${e.branch})`).join(', ')}
                  />
                  <SummaryRow label="Domains" value={envArray().filter((e) => e.domain).map((e) => `${e.name}: ${e.domain}`).join(', ') || 'Not configured'} />
                  <SummaryRow label="Environment variables" value="Entered for each selected environment; held in temporary Jenkins credentials during setup" />
                  <SummaryRow label="Pipeline files" value=".jenkins/project.yml, Jenkinsfile (devops-psl shared library)" />
                </div>
                <div className="hint mt-16">
                  On confirm, DeployHub sends this request to Setup Jenkins. That pipeline coordinates Ansible, agent readiness, Delivery Jenkins job creation, the first deployment, and health verification. DNS and SSL follow after approval.
                </div>
              </div>
            )}

            <div className="wizard-actions">
              <button className="btn" onClick={goBack} disabled={step === 0}>
                <IconArrowLeft size={14} /> Back
              </button>
              {step < 6 ? (
                <button className="btn btn-primary" onClick={goNext} disabled={!canLeave[step]}>
                  Next <IconChevronRight size={14} />
                </button>
              ) : (
                <button className="btn btn-primary" onClick={confirm}>
                  <IconCheck size={15} /> Confirm & provision
                </button>
              )}
            </div>
          </div>
          </section>
          <aside className="onboard-rail card card-pad">
            <span className="section-kicker">CONFIGURATION SNAPSHOT</span>
            <h3>{name || 'Your application'}</h3>
            <p className="rail-repo">{repoUrl || 'Repository URL will appear here'}</p>
            <div className="rail-detail"><span>Setup</span><strong>{operation === 'new-project' ? 'New project' : 'Add environment'}</strong></div>
            <div className="rail-detail"><span>Stack</span><strong>{stack ? stackLabel(stack) : 'Detected in step 2'}</strong></div>
            <div className="rail-detail"><span>Deployment</span><strong>{deployMode === 'dockerized' ? 'Dockerized' : 'Flat setup'}</strong></div>
            <div className="rail-detail"><span>Environments</span><strong>{envArray().length ? envArray().map((e) => e.name).join(', ') : 'Choose in step 3'}</strong></div>
            <div className="rail-targets">{envArray().length ? envArray().map((env) => <div className="rail-target" key={env.name}><span className="env-dot" /><span><strong>{env.name}</strong><small>{vmName(env.vmId)}{env.branch ? ` · ${env.branch}` : ''}</small></span></div>) : <div className="rail-empty">Your selected targets and branches will appear here as you configure them.</div>}</div>
            <div className="rail-flow"><span className="section-kicker">SETUP JOURNEY</span>{STEP_LABELS.map((label, i) => <div className={`rail-flow-step ${i < step ? 'complete' : i === step ? 'current' : ''}`} key={label}><span>{i < step ? <IconCheck size={13} /> : String(i + 1).padStart(2, '0')}</span>{label}</div>)}</div>
            <div className="rail-note"><IconRocket size={15} /><span>Preview generated files before confirmation. Environment files are transferred through Setup Jenkins and installed on the target VM by Ansible.</span></div>
          </aside>
        </div>
      </div>
    </>
  );
}
