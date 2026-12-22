/** Renders the topbar React component. */
export default function Topbar({ title, subtitle, right }) {
  return (
    <header className="topbar">
      <div className="page-heading">
        <h1>{title}</h1>
        {subtitle && <div className="subtitle">{subtitle}</div>}
      </div>
      {right && <div className="topbar-actions"><div className="toolbar">{right}</div></div>}
    </header>
  );
}
