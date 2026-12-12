// The symbol a library model draws, shown before the part is placed or assigned: the Symbol block of the Assign model
// preview and the rows of the library hover card (approved screens sym-assign and sym-library). Desktop only: the .asy
// files are read from this computer at run time (tracker P13), so the browser shows nothing.
import { useEffect, useState } from 'preact/hooks';
import * as D from '@/agent/desktop';
import { symbolDocSvg } from '@/editor/symbols/index';
import type { SymbolDoc } from '@/editor/symbols/usersym';
import type { Model } from '@/panels/library/catalog';

export interface Drawing { symbol?: SymbolDoc; source?: string; matched?: number }

const cache = new Map<string, Promise<Drawing | null>>();

/** What the model draws: its LTspice symbol, or the resistors of a passive network. null: nothing to say (not a desktop
 *  subcircuit with a library file); {}: a plain box with the pin names. */
export function modelDrawing(m: Model): Promise<Drawing | null> {
  if (!m.id || m.card !== 'subckt' || m.dialect === 'BSPART' || !D.isDesktop()) return Promise.resolve(null);
  let p = cache.get(m.id);
  if (!p) {
    p = D.modelSymbol(m.id).then((r): Drawing => {
      if (!r) return {};
      if (r.symbol?.id) return { symbol: r.symbol as SymbolDoc, source: r.source, matched: (r as any).matched };
      return typeof r.res === 'string' && r.res ? { matched: r.res.split(/\s+/).length } : {};
    }, (): Drawing => ({}));
    cache.set(m.id, p);
  }
  return p;
}

export function useDrawing(m: Model): Drawing | null | undefined {
  const [d, setD] = useState<Drawing | null | undefined>(undefined);
  useEffect(() => {
    let gone = false;
    setD(undefined);
    void modelDrawing(m).then(r => { if (!gone) setD(r); });
    return () => { gone = true; };
  }, [m.id]);
  return d;
}

const asyName = (source?: string) => (source ?? '').split(/[\/]/).pop() ?? '';
const svgOf = (s: SymbolDoc, w: number, h: number) => { try { return symbolDocSvg(s, { width: w, height: h }); } catch { return ''; } };
const resText = (n: number) => `${n} matched resistor${n === 1 ? '' : 's'}`;

/** Assign model preview: the symbol, where it comes from, and what happens without one. */
export function ModelSymbolBlock({ m }: { m: Model }) {
  const d = useDrawing(m);
  if (!d) return null;
  return (
    <div class="msym" data-model-symbol>
      <h4 class="kf-h">Symbol</h4>
      <div class="msym-b">
        {d.symbol && <div class="msym-pic" dangerouslySetInnerHTML={{ __html: svgOf(d.symbol, 160, 140) }} />}
        <div class="msym-t">
          {d.symbol ? <>
            <b>LTspice {asyName(d.source)}</b>
            <p>The part draws with this symbol. Its pins stay on the same grid points, so the wires stay.</p>
            <p class="muted">Without a symbol file it draws a box with the pin names.</p>
          </> : <>
            <b>Box with the pin names</b>
            <p>{d.matched ? `The part draws a box with its ${resText(d.matched)}.` : 'The part draws a box: inputs left, outputs right.'}</p>
            <p class="muted">An LTspice symbol file next to the model would replace it.</p>
          </>}
        </div>
      </div>
    </div>
  );
}

/** Library hover card: the symbol with its facts; nothing for a model that draws a plain box. */
export function ModelSymbolCard({ m }: { m: Model }) {
  const d = useDrawing(m);
  if (!d || (!d.symbol && !d.matched)) return null;
  return (
    <div class="msym-card" data-model-symbol>
      {d.symbol && <div class="msym-pic wide" dangerouslySetInnerHTML={{ __html: svgOf(d.symbol, 260, 200) }} />}
      <table class="meas spec"><tbody>
        <tr><td class="m-id">Symbol</td><td class="fig">{d.symbol ? `LTspice ${asyName(d.source)}` : 'Generated box'}</td></tr>
        {m.pins && <tr><td class="m-id">Pins</td><td class="fig">{m.pins.length}, as in the model</td></tr>}
        {!!d.matched && <tr><td class="m-id">Drawn</td><td class="fig">{resText(d.matched)}</td></tr>}
      </tbody></table>
      <p class="muted">A model with no LTspice symbol gets a box with its pin names, inputs left, outputs right.</p>
    </div>
  );
}
