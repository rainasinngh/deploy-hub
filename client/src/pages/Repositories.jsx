import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { usePolling } from '../hooks/usePolling.js';
import Topbar from '../components/Topbar.jsx';
import EmptyState from '../components/EmptyState.jsx';
import Spinner from '../components/Spinner.jsx';
import { IconAlert, IconCode, IconExternal, IconGitBranch, IconPlus, IconSearch } from '../lib/icons.jsx';
import { stackLabel } from '../lib/format.js';

/** Renders the repositories React component. */
export default function Repositories() {
  const navigate = useNavigate();
  const projectsQ = usePolling(() => api.projects(), 15000);
  const configQ = usePolling(() => api.config(), 0);
  const [query, setQuery] = useState('');
  const projects = projectsQ.data || [];
  const filtered = useMemo(() => projects.filter((p) => `${p.name} ${p.bitbucketProject || ''} ${p.bitbucketRepo || ''} ${p.stack}`.toLowerCase().includes(query.toLowerCase())), [projects, query]);
  const bitbucketLive = configQ.data?.integrations?.bitbucket?.mode === 'live';
  return <>
    <Topbar title="Repositories" subtitle="Bitbucket sources connected to your deployment workspace" right={<button className="btn btn-primary" onClick={() => navigate('/onboard')}><IconPlus size={16} /> Connect repository</button>} />
    <main className="content section-content">
      <section className="section-intro"><div><span className="section-kicker">SOURCE CONTROL</span><h2>Repository connections</h2><p>Each application maps to a Bitbucket repository and its configured Jenkins environments.</p></div><span className={`integration-chip ${bitbucketLive ? 'connected' : 'simulated'}`}><i /> Bitbucket {bitbucketLive ? 'connected' : 'simulated'}</span></section>
      <div className="data-toolbar"><div className="data-count"><strong>{filtered.length}</strong> repositories</div><label className="search-field"><IconSearch size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search repositories" /></label></div>
      {projectsQ.loading && !projectsQ.data ? <EmptyState title="Loading repositories…" icon={() => <Spinner />} /> : projectsQ.error ? <EmptyState icon={IconAlert} title="Couldn't load repositories">{projectsQ.error.message}</EmptyState> : filtered.length ? <div className="repository-grid">{filtered.map((project) => <article className="repository-card" key={project.id}>
        <div className="repository-card-top"><span className="repo-mark"><IconCode size={18} /></span><span className={`integration-dot ${bitbucketLive ? 'connected' : 'simulated'}`} title={bitbucketLive ? 'Bitbucket integration live' : 'Bitbucket integration simulated'} /></div>
        <h3>{project.name}</h3><a className="repository-url" href={project.repoUrl} target="_blank" rel="noreferrer"><IconGitBranch size={14} />{project.bitbucketProject ? `${project.bitbucketProject}/` : ''}{project.bitbucketRepo || project.name}<IconExternal size={13} /></a>
        <div className="repository-facts"><span>{stackLabel(project.stack)}</span><span>{project.environments?.length || 0} environments</span></div>
        <div className="repository-env-row">{(project.environments || []).map((env) => <span className={`mini-env env-${env.status || 'unknown'}`} key={env.name}><i />{env.name}</span>)}</div>
        <footer><span>Added {project.createdAt ? new Date(project.createdAt).toLocaleDateString() : '—'}</span><button type="button" className="text-action" onClick={() => navigate(`/pipelines?project=${encodeURIComponent(project.id)}`)}>View pipelines <IconExternal size={13} /></button></footer>
      </article>)}</div> : <EmptyState title="No repositories found" icon={IconGitBranch}>{query ? 'Try another search.' : 'Connect your first Bitbucket repository to get started.'}</EmptyState>}
    </main>
  </>;
}
