// Pin names of a catalog subcircuit as the library should show them. A few vendor files write a comment on the
// `.subckt` line itself (`.SUBCKT LM317 1 2 3 **Changes my be required on this line**`), and the catalog index took
// its words for pins: LM317 was placed as a 10-pin box with pins "**Changes", "my", "be"... A `*` word ends the pin list.
export function cleanPins(pins: string[]): string[] {
  const i = pins.findIndex(p => p.startsWith('*'));
  return i < 0 ? pins : pins.slice(0, i);
}
