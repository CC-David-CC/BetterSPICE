// Engine entry: prefer the WASM engine when ui/src/engine/wasm/pkg exists, fall back to the JS engine.
export * from './types';
export { buildTopology, wireCurrents, describeNet, type Topology } from './topology';
export { eng, engv, parseEng, TS } from './format';
export { JsEngine } from './js/JsEngine';
export { WasmEngine, wasmAvailable } from './wasm';
import type { Diag, LiveEngine } from './types';
import { JsEngine } from './js/JsEngine';
import { WasmEngine, wasmAvailable, loadWasmModule } from './wasm';

export interface EngineChoice { engine: LiveEngine; diags: Diag[] }

/** Create the best available engine. `prefer` forces one ('js' | 'wasm'); a WASM failure falls back to JS with a warning Diag. */
export async function createEngine(prefer?: 'js' | 'wasm'): Promise<EngineChoice> {
  if (prefer !== 'js' && wasmAvailable()) {
    try {
      const mod = await loadWasmModule();
      return { engine: new WasmEngine(mod), diags: [] };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        engine: new JsEngine(),
        diags: [{ severity: 'warning', code: 'E_ENGINE', message: `WASM engine failed to load: ${msg}. Using the JS live engine.`, fix: 'Rebuild ui/src/engine/wasm/pkg (wasm-pack build --target web).', parts: [], at: [], time: null, source: 'editor' }],
      };
    }
  }
  return { engine: new JsEngine(), diags: [] };
}
