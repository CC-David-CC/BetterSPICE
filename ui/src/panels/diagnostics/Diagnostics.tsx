// Diagnostics: every Diag with code, message and fix; click highlights parts / points via the editor API.
import { useState } from 'preact/hooks';
import { doc, editor, selection, type Diag } from '@/shell/adapters';
import { shownDiags as diags } from '@/shell/CanvasSlot';
import { eng } from '@/shell/format';

export function Diagnostics() {
  const [sel, setSel] = useState(-1);
  const list = diags.value;
  if (!list.length) return <div class="empty pad">No problems. The circuit passed every pre-solve check.</div>;
  const pick = (d: Diag, i: number) => { setSel(i); editor.highlight(d.parts, d.at); // ids of another sheet or an older document may not exist here: select only what does
    const here = d.parts.filter(id => doc.value.parts.some(p => p.id === id));
    if (here.length) { selection.value = [here[0]]; editor.focus(here); } };
  return (
    <div class="diag-list" role="list">
      {list.map((d, i) => (
        <button key={i} class={'diag-row' + (i === sel ? ' on' : '') + (d.severity === 'error' ? ' err' : ' warn')} onClick={() => pick(d, i)}>
          <span class="sev" aria-label={d.severity} />
          <code class="dcode">{d.code}</code>
          <span class="dmsg">{d.message}{d.time != null && <em> at t = {eng(d.time, 's')}</em>}</span>
          <span class="dfix"><b>Fix</b> {d.fix}</span>
          {d.parts.length > 0 && <span class="dparts">{d.parts.join(', ')}</span>}
        </button>
      ))}
    </div>
  );
}
