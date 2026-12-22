import { NavLink } from 'react-router-dom';
import { IconActivity, IconDashboard, IconLayers, IconOnboard, IconPackage, IconPanelLeftClose, IconPanelLeftOpen, IconSettings } from '../lib/icons.jsx';

const groups = [
  { label: 'Workspace', items: [
    { to: '/', label: 'Overview', Icon: IconDashboard, end: true },
    { to: '/repositories', label: 'Repositories', Icon: IconPackage },
    { to: '/pipelines', label: 'Pipelines', Icon: IconLayers },
    { to: '/deployments', label: 'Deployments', Icon: IconActivity },
    { to: '/analytics', label: 'Analytics', Icon: IconLayers },
  ] },
  { label: 'Manage', items: [
    { to: '/onboard', label: 'Onboard application', Icon: IconOnboard },
    { to: '/settings', label: 'Integrations & theme', Icon: IconSettings },
  ] },
];

/** Renders the sidebar React component. */
export default function Sidebar({ onNavigate, collapsed, onToggleCollapse }) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark"><span /></span>
        <span className="brand-copy">Deploy<span>Hub</span><small>RELEASE CONTROL</small></span>
        <button type="button" className="collapse-sidebar" onClick={onToggleCollapse} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}><span className="sidebar-wide-icon"><IconPanelLeftClose size={16} /></span><span className="sidebar-compact-icon"><IconPanelLeftOpen size={16} /></span></button>
      </div>
      <div className="workspace-switcher"><span className="workspace-avatar">D</span><span className="workspace-meta"><strong>Deployment workspace</strong><small>Jenkins · Bitbucket</small></span></div>
      <nav className="nav">
        {groups.map((group) => <div className="nav-group" key={group.label}>
          <div className="nav-section">{group.label}</div>
          {group.items.map(({ to, label, Icon, end }) => (
            <NavLink key={to} to={to} end={end} onClick={onNavigate} title={collapsed ? label : undefined} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
              <Icon size={17} /><span>{label}</span>
            </NavLink>
          ))}
        </div>)}
      </nav>
      <div className="sidebar-footer"><span className="connection-light" /><span className="connection-copy"><strong>Control plane</strong><small>API status is available in settings</small></span></div>
    </aside>
  );
}
