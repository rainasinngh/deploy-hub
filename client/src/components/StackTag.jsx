import { stackLabel } from '../lib/format.js';

export default function StackTag({ stack }) {
  return <span className={`stack-tag stack-${stack}`}>{stackLabel(stack)}</span>;
}
