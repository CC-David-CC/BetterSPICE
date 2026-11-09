// What an in-place text note edit writes to the file (textedit.ts): pure, so it can be tested without a page.
// No value imports (node --test loads it as it is): the default height and the id form are those of extras.ts
// (DEFAULT_TEXT) and docops.ts (graphicId).
import type { BscGraphic, Pt } from '../engine/types';
const DEFAULT_TEXT = 0.6;
const graphicId = (i: number) => `gr:${i}`;

/** Text sizes offered by the format bar (grid units; 0.6 is the default). */
export const TEXT_SIZES = [0.4, 0.5, 0.6, 0.8, 1, 1.2, 1.6, 2, 3];
/** The next size up (dir 1) or down (dir -1) from `s`. */
export function stepSize(s: number, dir: 1 | -1): number {
  if (dir > 0) return TEXT_SIZES.find(v => v > s + 1e-9) ?? TEXT_SIZES[TEXT_SIZES.length - 1];
  return [...TEXT_SIZES].reverse().find(v => v < s - 1e-9) ?? TEXT_SIZES[0];
}

export type Align = 'left' | 'center' | 'right';
export interface NoteFormat { size: number; bold: boolean; align: Align }

/** The ops that turn note `was` (index `i`, or a new note at `at` when i < 0) into `text` with format `f`; [] = nothing to do. */
export function noteOps(i: number, was: BscGraphic | null, at: Pt, text: string, f: NoteFormat): any[] {
  const empty = !text.trim();
  if (i < 0 || !was) {
    if (empty) return [];
    const g: BscGraphic = { kind: 'text', at, text, size: f.size };
    if (f.bold) g.bold = true;
    if (f.align !== 'left') g.align = f.align;
    return [{ op: 'graphic', g }];
  }
  const id = graphicId(i);
  if (empty) return [{ op: 'del', ids: [id] }];
  const ops: any[] = [];
  if (text !== String(was.text ?? '')) ops.push({ op: 'set', id, key: 'text', value: text });
  const wasSize = typeof was.size === 'number' && was.size > 0 ? was.size : DEFAULT_TEXT;
  if (Math.abs(f.size - wasSize) > 1e-9) ops.push({ op: 'set', id, key: 'size', value: f.size });
  if (f.bold !== !!was.bold) ops.push({ op: 'set', id, key: 'bold', value: f.bold ? true : undefined });
  const wasAlign = was.align === 'center' || was.align === 'right' ? was.align : 'left';
  if (f.align !== wasAlign) ops.push({ op: 'set', id, key: 'align', value: f.align === 'left' ? undefined : f.align });
  return ops;
}

