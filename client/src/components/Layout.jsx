import { Outlet } from 'react-router-dom';
import Sidebar from './Sidebar.jsx';
import { useEffect, useState } from 'react';
import { IconMenu } from '../lib/icons.jsx';
import { motion, useScroll, useTransform } from 'motion/react';

/** Renders the layout React component. */
export default function Layout() {
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('deployhub-sidebar-collapsed') === 'true');
  const { scrollYProgress } = useScroll();
  const orbY = useTransform(scrollYProgress, [0, 1], [0, 190]);
  const orbX = useTransform(scrollYProgress, [0, 1], [0, -95]);
  const orbRotate = useTransform(scrollYProgress, [0, 1], [0, 34]);
  const glowOpacity = useTransform(scrollYProgress, [0, 0.45, 1], [0.7, 0.95, 0.55]);
  useEffect(() => localStorage.setItem('deployhub-sidebar-collapsed', String(collapsed)), [collapsed]);
  return (
    <div className={`app-shell ${navOpen ? 'nav-open' : ''} ${collapsed ? 'sidebar-collapsed' : ''}`}>
      <div className="ambient-stage" aria-hidden="true">
        <motion.div className="ambient-orb ambient-violet" style={{ y: orbY, x: orbX, rotate: orbRotate, opacity: glowOpacity }} />
        <motion.div className="ambient-orb ambient-cyan" style={{ y: orbY, x: orbX, rotate: orbRotate }} />
      </div>
      <motion.div className="scroll-progress" aria-hidden="true" style={{ scaleX: scrollYProgress }} />
      <Sidebar onNavigate={() => setNavOpen(false)} collapsed={collapsed} onToggleCollapse={() => setCollapsed((v) => !v)} />
      {navOpen && <button className="nav-scrim" aria-label="Close navigation" onClick={() => setNavOpen(false)} />}
      <div className="main">
        <div className="mobile-nav-head"><button className="mobile-menu" aria-label="Open navigation" aria-expanded={navOpen} onClick={() => setNavOpen(true)}><IconMenu /></button><span className="mobile-wordmark">Deploy<span>Hub</span></span></div>
        <Outlet />
      </div>
    </div>
  );
}
