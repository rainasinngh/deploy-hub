import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate, Outlet } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import Spinner from './components/Spinner.jsx';
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Onboard = lazy(() => import('./pages/Onboard.jsx'));
const Logs = lazy(() => import('./pages/Logs.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
const Repositories = lazy(() => import('./pages/Repositories.jsx'));
const Pipelines = lazy(() => import('./pages/Pipelines.jsx'));
const Deployments = lazy(() => import('./pages/Deployments.jsx'));
const Analytics = lazy(() => import('./pages/Analytics.jsx'));

/** Renders the suspended page React component. */
function SuspendedPage() {
  return <Suspense fallback={<div className="route-loading"><Spinner /> Loading workspace…</div>}><Outlet /></Suspense>;
}

/** Defines the client routes and shared application layout. */
export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route element={<SuspendedPage />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/repositories" element={<Repositories />} />
        <Route path="/pipelines" element={<Pipelines />} />
        <Route path="/deployments" element={<Deployments />} />
        <Route path="/analytics" element={<Analytics />} />
        <Route path="/onboard" element={<Onboard />} />
        <Route path="/logs/:projectId/:env" element={<Logs />} />
        <Route path="/logs/:projectId" element={<Logs />} />
        <Route path="/settings" element={<Settings />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
