// Symbol editor styles: design tokens only (tokens.css); dialog chrome (.backdrop, .dlg, .btn2, .input, .pill, .card) comes from base.css.
export const SYMED_STYLE = `
.dlg.symed { width: 1360px; height: 860px; }
.dlg.symed:focus { outline: none; }
.symed .se-idf { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); }
.symed .se-idf .input { width: 160px; }
.symed .se-body { flex: 1; min-height: 0; display: grid; grid-template-columns: 112px minmax(0, 1fr) 380px; border-top: 1px solid var(--rule); }
.symed .se-tools { display: flex; flex-direction: column; gap: 4px; padding: 10px 8px; border-right: 1px solid var(--rule); overflow: auto; }
.symed .se-tools hr { border: 0; border-top: 1px solid var(--rule); margin: 6px 0; width: 100%; }
.symed .se-tool { height: 30px; border: 1px solid transparent; border-radius: var(--radius-surface); background: none; color: var(--text);
  display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 0 8px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.symed .se-tool span { white-space: nowrap; }
.symed .se-tool:hover { border-color: var(--rule); }
.symed .se-tool.on { border-color: var(--accent); color: var(--accent-text); }
.symed .se-canvas { position: relative; min-width: 0; min-height: 0; overflow: hidden; background: var(--sch-bg); }
.symed .se-canvas svg { display: block; position: absolute; inset: 0; touch-action: none; user-select: none; }
.symed svg.tool-select { cursor: default; } .symed svg[class*="tool-"]:not(.tool-select) { cursor: crosshair; }
.symed .se-dot { fill: var(--sch-grid); }
.symed .se-axis { stroke: var(--rule); stroke-width: 1; vector-effect: non-scaling-stroke; fill: none; }
.symed .se-bodybox { fill: none; stroke: var(--muted); stroke-dasharray: 4 3; stroke-width: 1; vector-effect: non-scaling-stroke; }
.symed .se-sym { color: var(--sch-body); }
.symed .se-pin { fill: var(--accent); }
.symed .se-pin.warn { fill: var(--warn); }
.symed .se-pin.bad { fill: var(--danger); }
.symed .se-selring { fill: none; stroke: var(--sel); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
.symed .se-selbox { fill: none; stroke: var(--sel); stroke-width: 1; stroke-dasharray: 3 2; vector-effect: non-scaling-stroke; }
.symed .se-warnbox { fill: none; stroke: var(--warn); stroke-width: 1; vector-effect: non-scaling-stroke; }
.symed .se-draft { fill: none; stroke: var(--sel); stroke-width: 1.5; stroke-dasharray: 5 3; vector-effect: non-scaling-stroke; }
.symed .se-status { position: absolute; left: 10px; bottom: 10px; max-width: calc(100% - 20px); padding: 6px 10px; background: var(--surface);
  border: 1px solid var(--rule); border-radius: var(--radius-surface); font-size: 12px; color: var(--text); overflow-wrap: anywhere; }
.symed .se-side { overflow: auto; padding: 12px 14px; display: grid; gap: 12px; align-content: start; border-left: 1px solid var(--rule); min-width: 0; }
.symed .se-props { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 10px; padding: 10px 12px; }
.symed .se-f { display: grid; gap: 3px; font-size: 11px; color: var(--muted); min-width: 0; }
.symed .se-f .input { width: 100%; }
.symed .se-check { display: flex; align-items: center; gap: 6px; grid-column: 1 / -1; }
.symed .se-audit { list-style: none; margin: 0; padding: 8px 12px; display: grid; gap: 6px; font-size: 12px; line-height: 1.4; max-height: 200px; overflow: auto; }
.symed .se-audit li { padding-left: 14px; position: relative; overflow-wrap: anywhere; }
.symed .se-audit li::before { content: ''; position: absolute; left: 0; top: 5px; width: 7px; height: 7px; border-radius: 50%; background: var(--ok); }
.symed .se-audit li.w::before { background: var(--warn); }
.symed .se-audit li.e::before { background: var(--danger); }
.symed .se-audit li.todo { color: var(--muted); }
.symed .se-audit li.todo::before { background: none; border: 1px solid var(--muted); width: 5px; height: 5px; }
.symed .se-orient { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; padding: 8px 10px; }
.symed .se-orient figure { margin: 0; display: grid; gap: 2px; justify-items: center; }
.symed .se-orient canvas { width: 100%; aspect-ratio: 1; display: block; background: var(--sch-bg); border: 1px solid var(--rule); border-radius: var(--radius-surface); }
.symed .se-orient figcaption { font-size: 10px; color: var(--muted); }
.symed .se-list { width: calc(100% - 24px); margin: 10px 12px 6px; height: 110px; padding: 6px 8px; resize: vertical; font-size: 12px; line-height: 1.4; }
.symed .se-row { display: flex; align-items: center; gap: 10px; padding: 0 12px 10px; font-size: 11px; color: var(--muted); flex-wrap: wrap; }
.symed .se-start { padding-top: 10px; }
.symed .se-start .input { flex: 1 1 140px; min-width: 0; }
.symed .se-hint { min-width: 0; flex: 1 1 200px; line-height: 1.4; }
@media (max-width: 1400px) { .symed .se-body { grid-template-columns: 104px minmax(0, 1fr) 330px; } }
`;
