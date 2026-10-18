// Small reusable blocks on top of _lay.mjs (inputs, LED rows, supply).

/** Truth-table sweep inputs: square waves at f, f/2, f/4 ... named `names` (first = fastest, LSB). Sources in a row
 *  at y (top of each source), x0 + k*dx, each with its net label above. Returns nothing. */
export function sweep(L, names, f, x0 = 3, y = 4, dx = 6, o = {}) {
  names.forEach((n, k) => L.vsq('V' + n, x0 + k * dx, y, n, f / 2 ** k, o));
}

/** Row of resistor + LED indicators: each [net, color]. Stubs go up from y (top of resistor). */
export function ledRow(L, items, x0, y, dx = 4, r = 330, prefix = 'D') {
  items.forEach(([net, color], k) => L.led(prefix + (k + 1), x0 + k * dx, y, net, color, r));
}

// ---------------------------------------------------------------------------------------------------------------
// Gate-level building blocks. Each takes the Lay `L`, a name prefix (internal nets are prefixed with it), an origin
// and the external nets; it draws gates (pins (-3,-1) (-3,1) (3,0) for 2-input, (-3,0) (3,0) for inv).

/** Half adder: sum = a xor b, carry = a and b. Occupies x-3 .. x+3, y-2 .. y+7. */
export function halfAdder(L, p, x, y, a, b, s, c) {
  L.gate(p + 'X', 'xor2', [x, y], [a, b, s]);
  L.gate(p + 'A', 'and2', [x, y + 5], [a, b, c]);
}

/** Full adder from two half adders and an OR (5 gates). Occupies x-3 .. x+27, y-2 .. y+8. */
export function fullAdder(L, p, x, y, a, b, ci, s, co) {
  L.gate(p + 'X1', 'xor2', [x, y], [a, b, p + 'P']);
  L.gate(p + 'A1', 'and2', [x, y + 5], [a, b, p + 'G']);
  L.gate(p + 'X2', 'xor2', [x + 12, y], [p + 'P', ci, s]);
  L.gate(p + 'A2', 'and2', [x + 12, y + 5], [p + 'P', ci, p + 'H']);
  L.gate(p + 'O1', 'or2', [x + 24, y + 3], [p + 'G', p + 'H', co]);
}

/** Gate-level 2-to-1 mux: y = s ? d1 : d0. Occupies x-3 .. x+21. */
export function mux2(L, p, x, y, d0, d1, s, out) {
  L.gate(p + 'N', 'inv', [x, y - 4], [s, p + 'SN']);
  L.gate(p + 'A0', 'and2', [x + 9, y], [d0, p + 'SN', p + 'T0']);
  L.gate(p + 'A1', 'and2', [x + 9, y + 5], [d1, s, p + 'T1']);
  L.gate(p + 'O', 'or2', [x + 18, y + 2], [p + 'T0', p + 'T1', out]);
}

/** Clock-gated ledh row: n indicators for nets, all from (x,y), each below the other (pitch 4). */
export function ledCol(L, items, x, y, pitch = 4, r = 330, prefix = 'D') {
  items.forEach(([net, color], k) => L.ledh(prefix + (k + 1), x, y + k * pitch, net, color, r));
}
