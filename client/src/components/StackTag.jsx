import { stackLabel } from '../lib/format.js';

/** Renders the stack tag React component. */
export default function StackTag({ stack }) {
  return <span className={`stack-tag stack-${stack}`}>{stackLabel(stack)}</span>;
}
