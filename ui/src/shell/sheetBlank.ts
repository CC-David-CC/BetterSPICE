// Whether the canvas shows its "Empty sheet" hint. Pure, so node tests can load it without the shell.
import type { BscDoc } from '@/engine/types';

/** Nothing is drawn on the sheet: no parts, module boxes, power flags, labels, wires, buses or graphics. The canvas shows
 *  its "Empty sheet" hint only then (a sheet holding only power flags used to show it over the flags). */
export function sheetIsBlank(doc: BscDoc): boolean {
  const none = (a: unknown[] | undefined) => !a || a.length === 0;
  return none(doc.parts) && none(doc.sheets) && none(doc.power) && none(doc.labels) && none(doc.wires) && none(doc.globals)
    && none(doc.ports) && none(doc.buses) && none(doc.busEntries) && none(doc.graphics);
}
