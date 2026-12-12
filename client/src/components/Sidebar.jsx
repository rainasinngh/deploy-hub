import { NavLink } from 'react-router-dom';
import { IconDashboard, IconOnboard, IconSettings } from '../lib/icons.jsx';

const items = [
  { to: '/', label: 'Dashboard', Icon: IconDashboard, end: true },
  { to: '/onboard', label: 'Onboard app', Icon: IconOnboard },
  { to: '/settings', label: 'Settings', Icon: IconSettings },
];

export default function Sidebar({ onNavigate }) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark">D</span>
        DeployHub
      </div>
      <nav className="nav">
        {items.map(({ to, label, Icon, end }) => (
          <NavLink key={to} to={to} end={end} onClick={onNavigate} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <Icon />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
      <div className="sidebar-footer">v1.0 · Jenkins + Bitbucket</div>
    </aside>
  );
}
