// The link between a Faust program's sliders and the circuit's parts (proposals/faust-web/PROPOSAL.md, point 5).
// The export labels each slider with its part id and starts it at the part's value: a pot's `pos`, or the `r` of a
// resistor with a `sliders` range. A link is one such slider: the Faust tab writes the slider to the part, and a
// change of the part in the circuit becomes a setParamValue on the node. Every other change of the circuit changes the
// program itself: `circuitKey` leaves the linked values out, so it tells the two apart. Pure, so the node tests run it.
import type { BscDoc } from '@/engine/types';

export interface FaustLink {
  /** The part, and the slider's label. */
  part: string;
  /** The part's parameter: `pos` for a pot, `r` for a slider resistor. */
  key: string;
  /** The slider's path in the compiled program, `/<name>/<part>`. */
  path: string;
}

/** The links of a compiled program: each slider whose label names a control of the export. */
export function makeLinks(controls: readonly { part: string; key: string }[], sliders: readonly { path: string; label: string }[]): FaustLink[] {
  const out: FaustLink[] = [];
  for (const s of sliders) {
    const c = controls.find(k => k.part === s.label);
    if (c) out.push({ part: c.part, key: c.key, path: s.path });
  }
  return out;
}

type Part = { id: string; p?: Record<string, unknown> };

/** The value of each link in a document, by part id (a part that is not there, or not a number, is left out). */
export function linkValues(links: readonly FaustLink[], doc: Pick<BscDoc, 'parts'>): Map<string, number> {
  const out = new Map<string, number>();
  const parts = doc.parts as unknown as Part[];
  for (const l of links) {
    const v = parts.find(p => p.id === l.part)?.p?.[l.key];
    const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
    if (Number.isFinite(n)) out.set(l.part, n);
  }
  return out;
}

/** What the program depends on besides the linked values: the document as text, the linked values left out. Two
 *  documents with the same key give the same program, sliders aside. */
export function circuitKey(doc: BscDoc, links: readonly FaustLink[]): string {
  const keys = new Map<string, Set<string>>();
  for (const l of links) (keys.get(l.part) ?? keys.set(l.part, new Set()).get(l.part)!).add(l.key);
  return JSON.stringify(doc, function (this: unknown, k, v) {
    // a part's `p` without its linked keys; `this` is the object that holds `k`, here the part
    if (k === 'p' && v && typeof v === 'object' && this && typeof (this as Part).id === 'string') {
      const drop = keys.get((this as Part).id);
      if (drop) { const c = { ...(v as Record<string, unknown>) }; for (const d of drop) delete c[d]; return c; }
    }
    return v;
  });
}

/** Sends a value to the program only when it changed: the values sent last, by part id. */
export class LinkSync {
  private sent = new Map<string, number>();
  private readonly links: readonly FaustLink[];
  private readonly set: (path: string, value: number, part: string) => void;
  constructor(links: readonly FaustLink[], set: (path: string, value: number, part: string) => void) { this.links = links; this.set = set; }

  /** The values of `doc` that differ from those sent last, sent. */
  sync(doc: Pick<BscDoc, 'parts'>) {
    const vals = linkValues(this.links, doc);
    for (const l of this.links) {
      const v = vals.get(l.part);
      if (v === undefined || this.sent.get(l.part) === v) continue;
      this.sent.set(l.part, v);
      this.set(l.path, v, l.part);
    }
  }

  /** A value the Faust tab sent itself (its own slider), so the same value coming back from the circuit is not sent again. */
  note(part: string, value: number) { this.sent.set(part, value); }
}
