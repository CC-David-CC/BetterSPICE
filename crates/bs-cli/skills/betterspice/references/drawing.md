# Drawing a schematic the user will look at

A circuit that simulates right but looks wrong is not finished. Anything in the user's window, and any file you save
or open for the user, is drawn the way an engineer draws it on paper. The server checks every drawing call
(`check_drawing` runs the same check on demand) and refuses what breaks a rule, with the parts, the points and the fix.

## Order of work

1. Plan the sheet before the first call: where the input, the output, the supplies and ground go. Signal flow left to
   right, positive supply rail along the top, ground along the bottom, feedback paths above or below the forward path.
2. Place the parts with `add_part` (or `add` ops) by `type`, `at` and `rot`, no `symbol` key, a few at a time. Leave
   room: two-pin parts are 4 grid units pin to pin, and bodies need at least 1 grid unit between them.
3. Read the real pin points back with `get_circuit` and wire to exactly those points. A part with hand-written `pins`
   that do not fit its symbol is drawn as a dashed box and refused.
4. Wire each net with `wire` ops between neighbouring pins. Join a wire to another wire only at its end (a T is made
   by ending the new wire on the old one; the editor splits it). Put a `gnd` part where ground is needed instead of a
   long ground wire or a GND label.
5. Labels: one label on a net you want to read (`V(OUT)`) is fine. Two labels of one name are a connection: use them
   only for long runs across the sheet, buses, and supply rails. Signals tied by labels instead of wires are refused
   (LABEL_TIE for neighbours, LABEL_ROUTED for a circuit joined more by labels than by wires).
6. `get_diags` and `check_drawing`: no faults, no open pins, no dangling wire ends. Then `screenshot` and look at it:
   parts in rows, few crossings, nothing overlapping, values readable.

## Real parts

Prefer, in this order: a library part (`parts_list`, `place_part`), a built-in device with a catalog model
(`p.modelId`, the hint names candidates, for example 2N3904 for a small npn), a generic built-in device. Say which parts
stayed generic and why.

## When labels are fine

- A quick simulation only you read: `open_circuit` with `purpose: "scratch"`. Nothing is checked, nothing is shown.
- The user explicitly asks for a label-style drawing: pass `justify` with their request. The reason is stored in the
  circuit (`drawingJustified`) and later checks list it as justified.
- The user's own circuit that you did not draw: `open_circuit` with `justify: "the user's own file"`; edits you make
  must not add new problems.

## Common refusals and their fixes

| Rule | What it means | Fix |
|---|---|---|
| LABEL_TIE | two labels of one net close enough to wire | draw the wire, keep one label |
| LABEL_ROUTED | the circuit is joined by labels, not wires | place the parts together and wire them |
| NET_SHORT | two net names on one net | remove the wire or rename the labels |
| PART_SHORTED | every pin of a part on one net | move the wire that bridges it |
| WIRE_THROUGH_PART / PIN_ON_WIRE | a wire crosses a body or runs over a pin it does not end at | route around it, or end the wire at the pin |
| WIRE_END_ON_WIRE / WIRE_OVERLAP | a wire end on the middle of another wire, or two wires on top of each other | end wires at wire ends or pins, remove the double |
| CUSTOM_SYMBOL | a made-up symbol | use the built-in or library symbol |
| OPEN_PIN / DANGLING_WIRE (todo) | a pin or wire end not connected | connect it, or delete the stray wire |
