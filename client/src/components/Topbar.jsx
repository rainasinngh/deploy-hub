export default function Topbar({ title, subtitle, right }) {
  return (
    <header className="topbar">
      <div>
        <h1>{title}</h1>
        {subtitle && <div className="subtitle">{subtitle}</div>}
      </div>
      {right && <div className="toolbar">{right}</div>}
    </header>
  );
}
