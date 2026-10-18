import { computed } from '@preact/signals';
import { diags, stepRate, nodeCount, fps } from './adapters';
import { eng } from './format';
import { runCommand } from './commands';

const errs = computed(() => diags.value.filter(d => d.severity === 'Error').length);
const warns = computed(() => diags.value.filter(d => d.severity !== 'Error').length);

export function StatusBar() {
  return (
    <footer class="status">
      <span>Engine <b>Live MNA</b></span>
      <span>Accurate <b>ngspice 47 ready</b></span>
      <span>Step <b>{eng(stepRate.value, 's')}</b></span>
      <span>Nodes <b>{nodeCount.value}</b></span>
      <span>Render <b>{fps.value} fps</b></span>
      <button class="diag" title="Show diagnostics (Alt+4)" onClick={() => runCommand('view.diagnostics')}>
        Diagnostics
        {errs.value > 0 && <span class="count" aria-label={`${errs.value} errors`}>{errs.value}</span>}
        {warns.value > 0 && <span class="count warn" aria-label={`${warns.value} warnings`}>{warns.value}</span>}
        {errs.value + warns.value === 0 && <b>none</b>}
      </button>
      <span class="grow" />
      <span class="hint-keys">Space run · . step · R C L D place · Ctrl K everything · E examples</span>
    </footer>
  );
}
