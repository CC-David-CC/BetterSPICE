// Gate-level helpers for the hsch (sub-sheet) form of the older _lay.mjs examples (agent CG, 2026-11-06).
// Same ids, types, values and net names as the _lay versions (_blocks.mjs), so the connectivity proof can compare them.
import { pinNames } from '../../tools/validate-examples/lib/devices.mjs';
export const F = 1000;
export const OPT = { W: 13, H: 12, gap: 6 };
export const COL = ['red', 'green', 'yellow', 'blue', 'orange', 'white', 'red', 'green'];
/** square-wave source VCLK style: id, net, freq */
export const SQ = (S, id, net, f, col, row) => S.V(id, 'vsquare', net, 0, { vlo: 0, vhi: 5, freq: f }, col, row);
/** supply source (L.supply): id VS, net VCC, 5 V */
export const SUP = (S, col, row, id = 'VS') => S.DC(id, 'VCC', 5, col, row);
export const G = (S, id, kind, col, row, nets, p = {}) => S.p(id, 'gate', col, row, 'r', nets, p, kind);
/** resistor + LED to ground (L.ledh): ids R<id> and <id>, joined through the net L<id> */
export const LEDH = (S, id, col, row, net, color = 'red', r = 330) => { S.R('R' + id, net, 'L' + id, r, col, row); S.p(id, 'led', col + 0.5, row, 'h', ['L' + id, 0], { color }); };
/** half adder (_blocks.mjs halfAdder): ids p+X, p+A */
export const HA = (S, p, col, row, a, b, s, c) => { G(S, p + 'X', 'xor2', col, row, [a, b, s]); G(S, p + 'A', 'and2', col, row + 1, [a, b, c]); };
/** full adder (_blocks.mjs fullAdder): ids p+X1, A1, X2, A2, O1; internal nets p+P, p+G, p+H */
export const FA = (S, p, col, row, a, b, ci, s, co) => {
  G(S, p + 'X1', 'xor2', col, row, [a, b, p + 'P']); G(S, p + 'A1', 'and2', col, row + 1, [a, b, p + 'G']);
  G(S, p + 'X2', 'xor2', col + 1.2, row, [p + 'P', ci, s]); G(S, p + 'A2', 'and2', col + 1.2, row + 1, [p + 'P', ci, p + 'H']);
  G(S, p + 'O1', 'or2', col + 2.4, row + 0.5, [p + 'G', p + 'H', co]);
};
/** gate-level 2-to-1 mux (_blocks.mjs mux2): ids p+N, A0, A1, O */
export const MUX2 = (S, p, col, row, d0, d1, s, out) => {
  G(S, p + 'N', 'inv', col, row - 0.4, [s, p + 'SN']);
  G(S, p + 'A0', 'and2', col + 1.2, row, [d0, p + 'SN', p + 'T0']);
  G(S, p + 'A1', 'and2', col + 1.2, row + 1, [d1, s, p + 'T1']);
  G(S, p + 'O', 'or2', col + 2.4, row + 0.5, [p + 'T0', p + 'T1', out]);
};
export const probes = (S, ...n) => { n.flat().forEach(k => S.v(k, k)); return S; };
/** a symbol whose nets are given by pin name (L.logic / L.sym with an object); a second pin of the same name is name_2 */
export const NAMED = (S, id, type, variant, col, row, nets, p = {}, ori = 'r') => {
  const seen = {};
  const names = pinNames({ type, variant, p }).map(n => { seen[n] = (seen[n] || 0) + 1; return seen[n] > 1 ? n + '_' + seen[n] : n; });
  return S.p(id, type, col, row, ori, names.map(n => nets[n] ?? '~'), p, variant);
};
