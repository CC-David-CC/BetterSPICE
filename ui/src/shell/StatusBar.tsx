import { computed } from '@preact/signals';
import { diags, dt, usPerStep, nodeCount, fps, engineName, halted } from './adapters';
import { eng } from './format';
import { runCommand } from './commands';

const errs = computed(() => diags.value.filter(d => d.severity === 'error').length);
const warns = computed(() => diags.value.filter(d => d.severity !== 'error').length);

export function StatusBar() {
  return (
    <footer class="status">
      <span>Engine <b>Live MNA · {engineName.value === 'wasm' ? 'WASM' : 'JS'}{halted.value ? ' · halted' : ''}</b></span>
      <span>Accurate <b>ngspice 47 ready</b></span>
      <span>Step <b>{eng(dt.value, 's')}</b></span><span>Cost <b>{usPerStep.value ? usPerStep.value.toFixed(1) + ' µs/step' : '–'}</b></span>
      <span>Nodes <b>{nodeCount.value}</b></span>
      <span>Render <b>{fps.value ? `${fps.value} fps` : '–'}</b></span>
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
