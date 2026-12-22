import { lazy, Suspense, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { api } from '../api/client.js';
import { usePolling } from '../hooks/usePolling.js';
import { useToast } from '../context/ToastContext.jsx';
import Topbar from '../components/Topbar.jsx';
import ConfirmModal from '../components/ConfirmModal.jsx';
import EmptyState from '../components/EmptyState.jsx';
import { IconActivity, IconAlert, IconArrowUpRight, IconCheck, IconClock, IconCode, IconDeploy, IconLayers, IconLoader, IconPlus, IconRefresh, IconRocket, IconSettings, IconSliders, IconX, IconChevronRight } from '../lib/icons.jsx';
import { relativeTime, statusLabel } from '../lib/format.js';
const POLL_MS = 10000;
const STORAGE_KEY = 'deployhub-dashboard-v2';
const DeploymentTrend = lazy(() => import('../components/DeploymentTrend.jsx'));
const WIDGETS = [
  { id: 'health', title: 'Environment health', description: 'Current Jenkins status across environments', size: 'wide', Icon: IconActivity },
  { id: 'trend', title: 'Deployment trend', description: 'Recent deployment outcomes', size: 'compact', Icon: IconActivity },
  { id: 'activity', title: 'Recent activity', description: 'Latest recorded deployments', size: 'compact', Icon: IconClock },
  { id: 'applications', title: 'Applications', description: 'Projects connected to this workspace', size: 'wide', Icon: IconCode },
];
const DEFAULT_IDS = ['health', 'trend', 'activity', 'applications'];

/** Loads and validates the saved dashboard layout, falling back to defaults when invalid. */
function readBoard() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (Array.isArray(saved?.ids)) {
      const ids = [...new Set(saved.ids.filter((id) => WIDGETS.some((w) => w.id === id)))];
      return { ids, sizes: { ...saved.sizes } };
    }
  } catch { /* use defaults */ }
  return { ids: DEFAULT_IDS, sizes: {} };
}

/** Renders the sortable widget React component. */
function SortableWidget({ widget, size, children, onRemove, onResize }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: widget.id });
  const style = { transform: CSS.Transform.toString(transform), transition, zIndex: isDragging ? 5 : undefined };
  const Icon = widget.Icon;
  return (
    <motion.section ref={setNodeRef} style={style} layout className={`dash-widget size-${size} ${isDragging ? 'is-dragging' : ''}`}>
      <header className="widget-header">
        <button className="drag-handle" type="button" {...attributes} {...listeners} aria-label={`Move ${widget.title}`} title="Drag to rearrange"><Icon size={16} /></button>
        <div className="widget-heading"><h2>{widget.title}</h2><p>{widget.description}</p></div>
        <div className="widget-actions">
          <button type="button" className="icon-button" onClick={() => onResize(widget.id)} title="Change widget width" aria-label="Change widget width"><IconSliders size={15} /></button>
          <button type="button" className="icon-button remove-widget" onClick={() => onRemove(widget.id)} title="Remove widget" aria-label={`Remove ${widget.title}`}><IconX size={15} /></button>
        </div>
      </header>
      <div className="widget-body">{children}</div>
    </motion.section>
  );
}

/** Renders the metric React component. */
function Metric({ label, value, sub, tone = 'violet', Icon }) {
  return <div className={`health-metric tone-${tone}`}><span className="metric-icon"><Icon size={16} /></span><span className="metric-copy"><strong>{value ?? '—'}</strong><small>{label}</small>{sub && <em>{sub}</em>}</span></div>;
}

/** Renders the status pill React component. */
function StatusPill({ status }) {
  const label = statusLabel(status);
  return <span className={`status-pill status-${status || 'unknown'}`}><i />{label}</span>;
}

/** Renders the health widget React component. */
function HealthWidget({ projects }) {
  const totals = projects.flatMap((project) => project.environments || []).reduce((acc, env) => {
    acc.total += 1;
    if (env.status === 'success') acc.success += 1;
    else if (env.status === 'failed') acc.failed += 1;
    else if (env.status === 'running' || env.building) acc.running += 1;
    else acc.other += 1;
    return acc;
  }, { total: 0, success: 0, failed: 0, running: 0, other: 0 });
  return <div className="health-grid">
    <Metric label="Healthy environments" value={`${totals.success} / ${totals.total}`} tone="green" Icon={IconCheck} sub="Jenkins reported success" />
    <Metric label="Active builds" value={totals.running} tone="cyan" Icon={IconLoader} sub="Currently running" />
    <Metric label="Failed environments" value={totals.failed} tone="red" Icon={IconAlert} sub="Require investigation" />
    <Metric label="No build status" value={totals.other} tone="neutral" Icon={IconLayers} sub="Unknown or not built" />
  </div>;
}

/** Renders the trend widget React component. */
function TrendWidget({ deployments }) {
  if (!deployments.length) return <div className="widget-empty">Deployment records will appear here as Jenkins runs are recorded.</div>;
  return <Suspense fallback={<div className="chart-loading">Loading deployment trend…</div>}><DeploymentTrend deployments={deployments} /></Suspense>;
}

/** Renders the activity widget React component. */
function ActivityWidget({ deployments, onOpen }) {
  if (!deployments.length) return <div className="widget-empty">No deployments have been recorded yet.</div>;
  return <div className="activity-list">
    {deployments.slice(0, 6).map((item) => <button type="button" className="activity-row" key={item.id} onClick={() => onOpen(item)}>
      <span className={`activity-mark status-${item.status}`}><IconDeploy size={14} /></span>
      <span className="activity-info"><strong>{item.projectName}</strong><small>{item.environment} <span>·</span> build #{item.buildNumber ?? '—'} <span>·</span> {item.triggeredBy || 'Unknown actor'}</small></span>
      <span className="activity-meta"><StatusPill status={item.status} /><small>{relativeTime(item.startedAt)}</small></span>
    </button>)}
  </div>;
}

/** Renders the applications widget React component. */
function ApplicationsWidget({ projects, onOpen }) {
  if (!projects.length) return <div className="widget-empty">No applications yet. Start by onboarding a Bitbucket repository.</div>;
  return <div className="applications-list">
    {projects.slice(0, 5).map((project) => <button type="button" className="application-row" key={project.id} onClick={() => onOpen(project)}>
      <span className="repo-mark"><IconCode size={16} /></span><span className="application-copy"><strong>{project.name}</strong><small>{project.bitbucketProject ? `${project.bitbucketProject}/` : ''}{project.bitbucketRepo || project.name} <span>·</span> {project.stack}</small></span>
      <span className="application-envs">{(project.environments || []).slice(0, 3).map((env) => <span key={env.name} className={`mini-env env-${env.status || 'unknown'}`} title={`${env.name}: ${statusLabel(env.status)}`}><i />{env.name}</span>)}</span>
      <IconArrowUpRight size={16} className="row-arrow" />
    </button>)}
  </div>;
}

/** Renders the environment board React component. */
function EnvironmentBoard({ projects, onOpen }) {
  const environmentCount = projects.reduce((count, project) => count + (project.environments?.length || 0), 0);
  return <section className="fleet-section">
    <header className="long-section-heading"><div><span className="section-kicker">TARGET INVENTORY</span><h2>Applications across environments</h2><p>See the Jenkins job, target VM and latest reported build for each environment.</p></div><span className="fleet-count"><strong>{environmentCount}</strong><small>targets</small></span></header>
    {!projects.length ? <div className="fleet-empty"><div className="fleet-empty-art"><span /><span /><span /><i /></div><div><span className="section-kicker">YOUR RELEASE SPACE IS READY</span><h3>Connect a repository to start the journey.</h3><p>After setup, each configured QA, UAT or production target will appear here with its Jenkins status.</p></div><button className="btn btn-primary" onClick={() => onOpen(null)}>Connect first application <IconChevronRight size={14} /></button></div> : <div className="fleet-grid">{projects.map((project, index) => <article className="fleet-card" key={project.id} style={{ '--fleet-index': index }}>
      <header><span className="fleet-project-mark"><IconCode size={16} /></span><div className="fleet-project-copy"><strong>{project.name}</strong><small>{project.bitbucketProject ? `${project.bitbucketProject}/` : ''}{project.bitbucketRepo || project.name}</small></div><button className="icon-button" aria-label={`Open ${project.name} pipelines`} onClick={() => onOpen(project)}><IconArrowUpRight size={16} /></button></header>
      {project.environments?.length ? <div className="fleet-env-list">{project.environments.map((env) => <div className="fleet-env-row" key={env.name}>
        <span className={`fleet-status status-${env.status || 'unknown'}`}><i /></span><div className="fleet-env-main"><div><strong>{env.name}</strong><StatusPill status={env.status} /></div><small>{env.vmName || 'Target VM not reported'} <span>·</span> {env.jobName}</small></div><div className="fleet-build"><small>BUILD</small><strong>{env.buildNumber ? `#${env.buildNumber}` : '—'}</strong></div>
      </div>)}</div> : <div className="fleet-no-env">No environments configured for this application yet.</div>}
      <footer><span><IconActivity size={13} /> Jenkins connection</span><button className="text-action" onClick={() => onOpen(project)}>Open pipeline <IconChevronRight size={13} /></button></footer>
    </article>)}</div>}
  </section>;
}

/** Renders the release blueprint React component. */
function ReleaseBlueprint({ onNavigate }) {
  const steps = [
    { number: '01', title: 'Connect source', detail: 'Validate the Bitbucket repository and identify its application stack.', Icon: IconCode, path: '/onboard' },
    { number: '02', title: 'Prepare a target', detail: 'Choose a VM and environment settings; keep secrets in Jenkins credentials.', Icon: IconLayers, path: '/onboard' },
    { number: '03', title: 'Run the pipeline', detail: 'Setup Jenkins coordinates provisioning, job creation and the first build.', Icon: IconActivity, path: '/pipelines' },
    { number: '04', title: 'Verify the release', detail: 'Follow build status, deployment records and console output from one workspace.', Icon: IconCheck, path: '/deployments' },
  ];
  return <section className="blueprint-section">
    <div className="blueprint-intro"><span className="section-kicker">A CLEARER WAY TO SHIP</span><h2>One connected path.<br /><em>Every handoff visible.</em></h2><p>DeployHub ties repository setup, server preparation and Jenkins delivery together so the team can see what has happened and what needs attention.</p><button className="btn btn-secondary" onClick={() => onNavigate('/onboard')}>Explore app setup <IconChevronRight size={14} /></button><div className="blueprint-ring ring-a" /><div className="blueprint-ring ring-b" /></div>
    <div className="blueprint-steps">{steps.map(({ number, title, detail, Icon, path }, index) => <button type="button" className="blueprint-step" key={number} onClick={() => onNavigate(path)}><span className="blueprint-number">{number}</span><span className="blueprint-icon"><Icon size={17} /></span><span className="blueprint-text"><strong>{title}</strong><small>{detail}</small></span>{index < steps.length - 1 && <span className="blueprint-link" />}</button>)}</div>
  </section>;
}

/** Coordinates dashboard data, widget customization, and deployment actions. */
export default function Dashboard() {
  const toast = useToast();
  const navigate = useNavigate();
  const projectsQ = usePolling(() => api.projects(), POLL_MS);
  const statsQ = usePolling(() => api.stats(), POLL_MS);
  const deploymentsQ = usePolling(() => api.deployments(false), POLL_MS);
  const [board, setBoard] = useState(readBoard);
  const [customizing, setCustomizing] = useState(false);
  const [pending, setPending] = useState(null);
  const projects = projectsQ.data || [];
  const deployments = deploymentsQ.data || [];
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 7 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  useEffect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(board)), [board]);

  /** Reloads dashboard summary data after a deployment action. */
  const refetch = () => { projectsQ.refetch(); statsQ.refetch(); deploymentsQ.refetch(); };
  const totals = statsQ.data || {};
  const liveCount = projects.flatMap((p) => p.environments || []).filter((e) => e.status === 'running' || e.building).length;
  const failedCount = projects.flatMap((p) => p.environments || []).filter((e) => e.status === 'failed').length;
  const configuredEnvCount = projects.reduce((n, p) => n + (p.environments?.length || 0), 0);
  const flowStages = [
    { title: 'Repository', detail: projects.length ? `${projects.length} connected` : 'Connect Bitbucket', Icon: IconCode, done: projects.length > 0, to: projects.length ? '/repositories' : '/onboard' },
    { title: 'Environment', detail: configuredEnvCount ? `${configuredEnvCount} configured` : 'Choose VM and branch', Icon: IconLayers, done: configuredEnvCount > 0, to: projects.length ? '/repositories' : '/onboard' },
    { title: 'Jenkins pipeline', detail: liveCount ? `${liveCount} active build${liveCount === 1 ? '' : 's'}` : 'Build and inspect', Icon: IconActivity, done: projects.some((p) => p.environments?.some((e) => e.buildNumber)), to: '/pipelines' },
    { title: 'Deployment', detail: deployments.length ? `${deployments.length} recorded run${deployments.length === 1 ? '' : 's'}` : 'Release history', Icon: IconDeploy, done: deployments.length > 0, to: '/deployments' },
    { title: 'Health check', detail: failedCount ? `${failedCount} need attention` : 'Verify environment', Icon: IconCheck, done: projects.some((p) => p.environments?.some((e) => e.status === 'success')), to: '/analytics' },
  ];
  const activeFlowStage = Math.max(0, flowStages.findIndex((stage) => !stage.done));

  /** Starts the selected project deployment and records its result in the dashboard state. */
  async function doDeploy(project, env) {
    try {
      const res = await api.deploy(project.id, env);
      toast.success('Deployment started', `${project.name} → ${env} · build #${res.buildNumber ?? '—'}`);
      setTimeout(refetch, 500);
    } catch (e) { toast.error('Deployment failed', e.message); }
  }

  /** Opens the confirmation dialog for deploying the chosen project environment. */
  function deploy(project, env) { if (env.toUpperCase().includes('PROD')) setPending({ project, env }); else doDeploy(project, env); }

  /** Sends the confirmed deployment request for this pipeline. */
  function confirmDeploy() { const value = pending; setPending(null); if (value) doDeploy(value.project, value.env); }

  /** Persists the new widget order after a drag-and-drop operation. */
  function dropWidget(event) {
    const { active, over } = event;
    if (over && active.id !== over.id) setBoard((b) => ({ ...b, ids: arrayMove(b.ids, b.ids.indexOf(active.id), b.ids.indexOf(over.id)) }));
  }

  /** Removes a dashboard widget from the saved layout. */
  function removeWidget(id) { setBoard((b) => ({ ...b, ids: b.ids.filter((item) => item !== id) })); }

  /** Adds an available widget to the saved dashboard layout. */
  function addWidget(id) { setBoard((b) => ({ ...b, ids: [...b.ids, id] })); }

  /** Saves the updated dashboard widget size. */
  function resizeWidget(id) { setBoard((b) => ({ ...b, sizes: { ...b.sizes, [id]: b.sizes[id] === 'compact' ? 'wide' : 'compact' } })); }

  /** Resets dashboard widgets and sizes to the default layout. */
  function resetBoard() { setBoard({ ids: DEFAULT_IDS, sizes: {} }); }
  const refreshButton = <button className="btn btn-secondary" onClick={refetch}><IconRefresh size={15} /><span>Refresh data</span></button>;
  return <>
    <Topbar title="Command center" subtitle="Deployment health and release activity across your applications" right={<>{refreshButton}<button className={`btn ${customizing ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setCustomizing((v) => !v)}><IconSettings size={15} /><span>{customizing ? 'Done' : 'Customize'}</span></button></>} />
    <main className="content dashboard-content">
      <section className="welcome-strip">
        <div className="hero-copy"><span className="welcome-kicker"><span className="live-indicator" /> Live control plane <i>·</i> Jenkins + Bitbucket</span><h2>From commit<br /><em>to confidence.</em></h2><p>One clear route from repository setup to a verified release.</p></div>
        <div className="welcome-actions"><div className="quick-stat"><span className="quick-stat-value">{liveCount}</span><span>Active builds</span></div><div className="quick-stat"><span className={`quick-stat-value ${failedCount ? 'text-red' : ''}`}>{failedCount}</span><span>Need attention</span></div><button className="btn btn-primary" onClick={() => navigate('/onboard')}><IconPlus size={16} /> Connect application</button></div>
        <div className="welcome-orbit orbit-one" /><div className="welcome-orbit orbit-two" />
      </section>
      <section className="journey-panel">
        <div className="journey-heading">
          <div><span className="section-kicker">THE RELEASE ROUTE <i>01—05</i></span><h2>Every release has a route.</h2><p>Move from source to a healthy environment, with each checkpoint visible.</p></div>
          <button className="btn btn-primary" onClick={() => navigate(projects.length ? '/pipelines' : '/onboard')}>{projects.length ? 'Open pipelines' : 'Plan your first release'} <IconChevronRight size={14} /></button>
        </div>
        <div className="journey-steps">
          {flowStages.map(({ title, detail, Icon, done, to }, index) => <button key={title} className={`journey-step ${done ? 'is-done' : ''} ${index === activeFlowStage && !done ? 'is-current' : ''}`} onClick={() => navigate(to)}>
            <span className="journey-node"><Icon size={16} /></span><span className="journey-copy"><small>CHECKPOINT 0{index + 1}</small><strong>{title}</strong><em>{detail}</em></span>{index < flowStages.length - 1 && <span className="journey-connector" />}
          </button>)}
        </div>
        <div className="journey-foot"><span><i />{projects.length ? `${projects.length} application${projects.length === 1 ? '' : 's'} on this route` : 'No application connected yet'}</span><span>LIVE DATA · REFRESHES EVERY 10 SEC</span></div>
      </section>
      <AnimatePresence>
        {customizing && <motion.section className="customize-panel" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
          <div className="customize-copy"><strong>Arrange your workspace</strong><span>Drag widgets to reorder, resize them or choose what to show.</span></div>
          <div className="widget-picker">{WIDGETS.map((widget) => <button type="button" key={widget.id} className={`widget-option ${board.ids.includes(widget.id) ? 'selected' : ''}`} disabled={board.ids.includes(widget.id)} onClick={() => addWidget(widget.id)}>{board.ids.includes(widget.id) ? <IconCheck size={14} /> : <IconPlus size={14} />}{widget.title}</button>)}</div>
          <button className="btn btn-quiet btn-sm" onClick={resetBoard}>Restore defaults</button>
        </motion.section>}
      </AnimatePresence>
      {!board.ids.length ? <section className="empty-board"><IconSliders size={24} /><h2>Your board is clear</h2><p>Add a widget from Customize to build your command center.</p></section> : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={dropWidget}>
          <SortableContext items={board.ids} strategy={rectSortingStrategy}>
            <div className="dashboard-grid">
              {board.ids.map((id) => {
                const widget = WIDGETS.find((item) => item.id === id);
                if (!widget) return null;
                const size = board.sizes[id] || widget.size;
                let content;
                if (id === 'health') content = <HealthWidget projects={projects} />;
                if (id === 'trend') content = <TrendWidget deployments={deployments} />;
                if (id === 'activity') content = <ActivityWidget deployments={deployments} onOpen={(item) => navigate(`/deployments?project=${encodeURIComponent(item.projectId || '')}`)} />;
                if (id === 'applications') content = <ApplicationsWidget projects={projects} onOpen={(item) => navigate(`/pipelines?project=${encodeURIComponent(item.id)}`)} />;
                return <SortableWidget key={id} widget={widget} size={size} onRemove={removeWidget} onResize={resizeWidget}>{content}</SortableWidget>;
              })}
            </div>
          </SortableContext>
        </DndContext>
      )}
      <EnvironmentBoard projects={projects} onOpen={(project) => navigate(project ? `/pipelines?project=${encodeURIComponent(project.id)}` : '/onboard')} />
      <ReleaseBlueprint onNavigate={navigate} />
      <footer className="dashboard-footnote"><span>Auto refresh every {POLL_MS / 1000}s</span><span>Metrics and activity reflect records returned by Jenkins and DeployHub.</span><span>{totals.totalProjects ?? projects.length} applications monitored</span></footer>
    </main>
    <ConfirmModal open={Boolean(pending)} danger title="Deploy to production?" message={pending ? `This will trigger a production build of “${pending.project.name}” on ${pending.env}.` : ''} confirmLabel="Deploy to PROD" onConfirm={confirmDeploy} onCancel={() => setPending(null)} />
  </>;
}
