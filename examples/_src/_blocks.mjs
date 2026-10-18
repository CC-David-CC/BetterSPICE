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
