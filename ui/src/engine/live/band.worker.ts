// Web Worker of one corner engine of the live tolerance band (bandCore.ts, state/band.ts). It loads the same WASM
// module as the nominal live engine, answers 'plan' (the toleranced parts, from the engine's own tolerance code) and
// runs one BandCore.
/// <reference lib="webworker" />
import { BandCore, type BandEngine, type ToBand } from './bandCore';
import { WasmEngine, loadWasmModule } from '../wasm';

const scope = self as unknown as DedicatedWorkerGlobalScope;
let mod: any = null;
const core = new BandCore((m, tr) => scope.postMessage(m, tr), () => { const w = new WasmEngine(mod); w.lazy = true; return w as unknown as BandEngine; });

type Msg = ToBand | { t: 'init' } | { t: 'plan'; req: number; doc: string };

scope.onmessage = async (e: MessageEvent<Msg>) => {
  const m = e.data;
  if (m.t === 'init') {
    try { mod = await loadWasmModule(); scope.postMessage({ t: 'ready', ok: true }); } catch (err) { scope.postMessage({ t: 'ready', ok: false, error: err instanceof Error ? err.message : String(err) }); }
    return;
  }
  if (m.t === 'plan') {
    // bs_engine::tolerance::tol_parts: the parts with a tolerance (p.tol, or 1 % / 10 % / 20 % for R / C / L)
    try { scope.postMessage({ t: 'plan', req: m.req, parts: mod.tolParts(m.doc), error: null }); } catch (err) { scope.postMessage({ t: 'plan', req: m.req, parts: null, error: err instanceof Error ? err.message : String(err) }); }
    return;
  }
  try { core.handle(m); } catch (err) { console.error('band worker:', err); }
};
