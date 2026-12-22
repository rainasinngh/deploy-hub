/** Renders the spinner React component. */
export default function Spinner({ onDark }) {
  return <span className={`spinner ${onDark ? 'on-dark' : ''}`} aria-label="loading" />;
}
