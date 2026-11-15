import { sch, SIM, NML, NM, PM, D4148, D4007, D5819, zen } from './_ex.mjs';

// Common circuits that are usually built wrong, part 1: gate drive and switching (agent EX, 2026-11-08).
// Every circuit shows the right way and, next to it, the usual mistake with its measured effect.
export default function (def) {
  def({ slug: 'low-side-mosfet-floating-gate-at-boot', category: 'Power and drives', name: 'Low-side MOSFET switch: gate resistor and pull-down against a floating gate at boot',
    description: 'A microcontroller pin is not a driver while it boots: it is high impedance or a weak 50 k pull-up. Two identical logic-level MOSFETs switch a 24 ohm lamp load from 12 V. The right one has a gate resistor and a 10 k pull-down, so the weak pull-up only reaches 0.55 V and the lamp stays off during boot. The wrong one has no pull-down, so the pull-up lifts its gate to 3.3 V and the lamp takes 0.5 A until the firmware takes over.',
    sim: (m => (m.simulate.method = 'gear', m))(SIM(2e-6, 0.016, 14, 0.0016)) }, c => { // gear: the trapezoidal rule alternated by 0.47 V on the gate node after the lamps went off (W_TRAP_RINGING)
    const S = sch(c, { W: 13, H: 12, labels: ['VCC'] });
    S.DC('V12', 'V12', 12, 0, 0); S.DC('V33', 'VCC', 3.3, 0, 1.6);
    S.V('VD', 'vpwl', 'DRV', 0, { points: [[0, 0], [8e-3, 0], [8.0001e-3, 3.3], [12e-3, 3.3], [12.0001e-3, 0], [1, 0]] }, 0, 3.2);
    S.V('VE', 'vpwl', 'EN', 0, { points: [[0, 0], [4e-3, 0], [4.0001e-3, 3.3], [1, 3.3]] }, 0, 4.8);
    for (const [k, row] of [[1, 0], [2, 4]]) {
      S.off((k - 1) * 8, -row + 0);
      S.p('SW' + k, 'vswitch', 1.6, row + 3.2, 'r', ['DRV', 'DO' + k, 'EN', 0], { von: 2, voff: 1, ron: 50, roff: 1e9 });
      S.R('RUP' + k, 'VCC', 'GPIO' + k, 50000, 2.4, row + 1.6, 'v');
      S.R('RS' + k, 'DO' + k, 'GPIO' + k, 1, 2.4, row + 3.2);
      S.R('RG' + k, 'GPIO' + k, 'G' + k, 100, 3.6, row + 1.2);
      S.p('M' + k, 'nmos', 5.4, row + 1.2, 'r', ['L' + k, 'G' + k, 0], NML);
      S.R('RL' + k, 'V12', 'L' + k, 24, 5.4, row - 0.4, 'v');
    }
    S.R('RP1', 'G1', 0, 10000, 4.4, 2.6, 'v');
    S.v('V pin ok', 'GPIO1').v('V pin floating', 'GPIO2').v('V gate ok', 'G1').v('V gate floating', 'G2').i('I lamp ok', 'RL1').i('I lamp floating', 'RL2');
  });

  def({ slug: 'relay-release-time-diode-versus-diode-zener', category: 'Electromechanical', name: 'Relay coil clamp: a plain flyback diode releases late, a diode with a zener or a resistor releases fast',
    description: 'Three identical 12 V relays are switched by the same MOSFET gate. A flyback diode across the coil is the textbook protection, but it keeps the coil current alive and holds the contact closed for milliseconds. A resistor in series with the diode or a zener in series with the diode lets the drain rise to 37 V (zener) or 43 V (resistor) and the current falls in a fraction of the time. The release time is measured from the gate edge to the contact opening.',
    sim: (m => (m.simulate.method = 'gear', m))(SIM(5e-6, 0.03, 40, 0.003)) }, c => { // gear: numerical oscillation of the trapezoidal rule on the drain (W_TRAP_RINGING)
    const S = sch(c, { W: 13, H: 12, labels: ['V12', 'V5'] });
    S.DC('V12', 'V12', 12, 0, 0); S.DC('V5', 'V5', 5, 0, 1.8);
    S.V('VG', 'vpulse', 'GATE', 0, { v1: 0, v2: 5, delay: 5e-3, rise: 1e-7, fall: 1e-7, width: 12e-3, period: 1 }, 0, 3.6);
    const K = { vcoil: 12, rcoil: 400, lcoil: 0.5, t_op: 2e-3, t_rel: 0.5e-3, vpick: 9, vdrop: 1.2 };
    for (const [k, row] of [[1, 0], [2, 3.6], [3, 7.2]]) {
      S.off((k - 1) * 8, -row + 0);
      S.p('K' + k, 'relay', 2.4, row, 'r', ['V12', 'D' + k, 'V5', 'C' + k], K, 'spst_no');
      S.R('RC' + k, 'C' + k, 0, 1000, 4.4, row + 0.6, 'v');
      S.p('M' + k, 'nmos', 2.4, row + 2.2, 'r', ['D' + k, 'GATE', 0], NML);
      if (k === 1) S.D('DF1', 'D1', 'V12', D4007, 1.2, row + 1.6, 'v');
      if (k === 2) { S.D('DF2', 'D2', 'X2', D4007, 1.2, row + 1.6, 'v'); S.R('RF2', 'X2', 'V12', 1000, 1.6, row + 2.0, 'v'); }
      if (k === 3) { S.D('DF3', 'D3', 'X3', D4007, 1.2, row + 1.6, 'v'); S.D('ZF3', 'V12', 'X3', zen(24, 2), 1.6, row + 2.0, 'v'); }
    }
    S.v('V gate', 'GATE').v('V drain1', 'D1').v('V drain2', 'D2').v('V drain3', 'D3').v('V contact1', 'C1').v('V contact2', 'C2').v('V contact3', 'C3');
  });

  def({ slug: 'inductive-load-without-clamp-avalanche-energy', category: 'Power and drives', name: 'Solenoid switched with and without a clamp: the unclamped MOSFET avalanches',
    description: 'A 24 V solenoid (0.2 H, 40 ohm) is switched off by a 60 V rated MOSFET. Without a clamp the inductor current has nowhere to go, so the drain flies up until the transistor avalanches at its rated 60 V and the transistor itself absorbs the stored energy, half L times I squared. A flyback diode takes the current instead, the drain stays at 25.0 V and the energy goes into the coil resistance. The avalanche energy is integrated from the run.',
    sim: SIM(2e-6, 0.03, 70, 0.003) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['V24'] });
    S.DC('V24', 'V24', 24, 0, 0);
    S.V('VG', 'vpulse', 'GATE', 0, { v1: 0, v2: 5, delay: 2e-3, rise: 1e-7, fall: 1e-7, width: 18e-3, period: 1 }, 0, 3.6);
    S.L('L1', 'V24', 'A1', 0.2, 2.4, 0, 'v', { dcr: 40 }); S.p('M1', 'nmos', 2.4, 2.4, 'r', ['A1', 'GATE', 0], NML); S.D('DAV1', 0, 'A1', zen(60, 0.3), 3.6, 3.6, 'v');
    S.off(8, -5);
    S.L('L2', 'V24', 'A2', 0.2, 2.4, 5, 'v', { dcr: 40 }); S.p('M2', 'nmos', 2.4, 7.4, 'r', ['A2', 'GATE', 0], NML); S.D('DAV2', 0, 'A2', zen(60, 0.3), 3.6, 8.6, 'v');
    S.D('DF2', 'A2', 'V24', D4007, 1.2, 6.2, 'v');
    S.v('V gate', 'GATE').v('V drain1', 'A1').v('V drain2', 'A2').i('I avalanche', 'DAV1').i('I coil1', 'L1').i('I coil2', 'L2');
  });

  def({ slug: 'switch-node-ring-rc-snubber-sized-from-ring', category: 'Power and drives', name: 'Switch node ringing: an RC snubber sized from the measured ring',
    description: 'A 12 V step arrives through 1 uH of wiring into a node with 200 pF. The node rings at 11.2 MHz and overshoots to 23.9 V. The ring gives the snubber: the characteristic impedance sqrt(L / C) is 71 ohm and the snubber capacitor should be about five times the node capacitance. The right snubber (68 ohm, 1 nF) cuts the peak to 16 V and the ring is gone in 0.8 us. A snubber resistor that is far too small or too large leaves most of the ring.',
    sim: SIM(2e-9, 3e-6, 26, 3e-7) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vpulse', 'VS', 0, { v1: 0, v2: 12, delay: 2e-7, rise: 2e-9, fall: 2e-9, width: 1e-3, period: 2e-3 }, 0, 0);
    for (const [k, row, rs, cs] of [[1, -2, null, null], [2, 1, 5, 1e-9], [3, 4, 68, 1e-9], [4, 7, 1000, 1e-9]]) {
      S.off((k - 1) * 8, -row + -2);
      S.L('LP' + k, 'VS', 'N' + k, 1e-6, 2.4, row - 0.5, 'h', { dcr: 0.1 });
      S.C('CN' + k, 'N' + k, 0, 200e-12, 3.6, row + 0.6, 'v');
      if (rs) { S.R('RS' + k, 'N' + k, 'S' + k, rs, 4.6, row, 'h'); S.C('CS' + k, 'S' + k, 0, cs, 5.6, row + 0.6, 'v'); }
    }
    S.v('V bare', 'N1').v('V r5', 'N2').v('V r68', 'N3').v('V r1k', 'N4');
  });

  def({ slug: 'bootstrap-capacitor-droop-on-long-on-time', category: 'Power and drives', name: 'High-side N-MOSFET bootstrap: a small capacitor droops during a long on-time',
    description: 'A high-side N-MOSFET is driven from a bootstrap capacitor that is charged through a diode while the low-side switch pulls the node low. During the on-time the driver leaks 100 uA out of the capacitor. With 1 uF the gate voltage barely moves, with 47 nF it falls by volts and the MOSFET leaves full enhancement while still carrying the load. The first 21 us are 100 kHz switching to charge the capacitor, then the output is held on for 4 ms.',
    sim: (m => (m.simulate.method = 'gear', m))(SIM(2e-8, 5e-3, 40, 5e-4)) }, c => { // gear: numerical oscillation of the trapezoidal rule on the bootstrap node (W_TRAP_RINGING)
    const S = sch(c, { W: 13, H: 12, labels: ['V12', 'VBUS'] });
    S.DC('V12', 'V12', 12, 0, 0); S.DC('VB', 'VBUS', 24, 0, 1.8);
    S.V('VC', 'vpwl', 'CMD', 0, { points: [[0, 0], [1e-6, 0], [1.01e-6, 5], [6e-6, 5], [6.01e-6, 0], [1.1e-5, 0], [1.101e-5, 5], [1.6e-5, 5], [1.601e-5, 0], [2.1e-5, 0], [2.101e-5, 5], [1, 5]] }, 0, 3.6);
    S.V('VN', 'vpwl', 'CMDN', 0, { points: [[0, 5], [1e-6, 5], [1.01e-6, 0], [6e-6, 0], [6.01e-6, 5], [1.1e-5, 5], [1.101e-5, 0], [1.6e-5, 0], [1.601e-5, 5], [2.1e-5, 5], [2.101e-5, 0], [1, 0]] }, 0, 5.4);
    for (const [k, row, cb] of [[1, 0, 1e-6], [2, 6, 47e-9]]) {
      S.off((k - 1) * 8, -row + 0);
      const n = (x) => x + k;
      S.D('DB' + k, 'V12', n('BS'), D5819, 2.0, row - 1.2, 'h');
      S.C('CB' + k, n('BS'), n('SW'), cb, 3.4, row - 0.4, 'v'); S.R('RLK' + k, n('BS'), n('SW'), 100000, 4.0, row - 0.4, 'v');
      S.p('SA' + k, 'vswitch', 4.8, row - 1.4, 'r', [n('BS'), n('GH'), 'CMD', 0], { von: 2.5, voff: 1.5, ron: 5, roff: 1e9 });
      S.p('SB' + k, 'vswitch', 4.8, row + 0.6, 'r', [n('GH'), n('SW'), 'CMDN', 0], { von: 2.5, voff: 1.5, ron: 5, roff: 1e9 });
      S.p('MH' + k, 'nmos', 6.4, row, 'r', ['VBUS', n('GH'), n('SW')], NM);
      S.p('ML' + k, 'nmos', 6.4, row + 2.4, 'r', [n('SW'), 'CMDN', 0], NML);
      S.R('RLD' + k, n('SW'), 0, 12, 8.4, row + 1.2, 'v');
    }
    S.v('V gate1', 'GH1').v('V gate2', 'GH2').v('V sw1', 'SW1').v('V sw2', 'SW2').v('V bs1', 'BS1').v('V bs2', 'BS2');
  });

  def({ slug: 'half-bridge-dead-time-shoot-through', category: 'Power and drives', name: 'Half-bridge dead time: shoot-through current with and without it',
    description: 'Two half-bridges switch a 24 V bus into an inductive load. The high and low gates change at the same instant in the first one, and for a few tens of nanoseconds both transistors conduct: the bus current spikes to many times the load current. The second bridge waits 200 ns between turning one off and the other on, during which the load current flows through the body diode of the other transistor (the node dips to -0.7 V). The bus current is read across a 50 milliohm resistor.',
    sim: SIM(1e-9, 2.4e-5, 30, 2e-6) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VBUS'] });
    S.DC('VB', 'VBUS', 24, 0, 0);
    for (const [k, row, td] of [[1, 0, 0], [2, 6, 2e-7]]) {
      S.off((k - 1) * 8, -row + 0);
      S.R('RB' + k, 'VBUS', 'B' + k, 0.05, 2.0, row - 0.8);
      S.R('RGH' + k, 'GH' + k, 'GHI' + k, 10, 2.6, row + 0.4);
      S.R('RGL' + k, 'GL' + k, 'GLI' + k, 10, 2.6, row + 3);
      S.p('MH' + k, 'nmos', 4.2, row, 'r', ['B' + k, 'GHI' + k, 'SW' + k], NM);
      S.p('ML' + k, 'nmos', 4.2, row + 2.6, 'r', ['SW' + k, 'GLI' + k, 0], NM);
      S.V('VH' + k, 'vpulse', 'GH' + k, 'SW' + k, { v1: 0, v2: 12, delay: 1e-6, rise: 1e-8, fall: 1e-8, width: 5e-6 - td, period: 1e-5 }, 1.0, row + 0.4, 'v');
      S.V('VL' + k, 'vpulse', 'GL' + k, 0, { v1: 0, v2: 12, delay: 6e-6, rise: 1e-8, fall: 1e-8, width: 5e-6 - td, period: 1e-5 }, 1.0, row + 3, 'v');
      S.L('LLD' + k, 'SW' + k, 'LM' + k, 1e-4, 6.0, row + 1.5, 'h', { dcr: 0.5 }); S.R('RLD' + k, 'LM' + k, 'MID' + k, 4, 7.6, row + 1.5); S.DC('VM' + k, 'MID' + k, 12, 8.6, row + 1.5);
    }
    S.v('V sw1', 'SW1').v('V sw2', 'SW2').i('I bus1', 'RB1').i('I bus2', 'RB2');
  });
}

/** Failure text when got is not within want +- tol. Every measured number is logged for the report. */
const near = (R, what, got, want, tol) => { R.logs.push(`${what} = ${got.toPrecision(4)} (want ${want} +- ${tol})`); return Math.abs(got - want) <= tol ? [] : [`${what}: ${got.toPrecision(4)}, expected ${want} +- ${tol}`]; };

export const checks = {
  'low-side-mosfet-floating-gate-at-boot': R => [
    ...near(R, 'boot gate with pull-down', R.v('GATE_OK', 3e-3), 0.55, 0.05), ...near(R, 'boot gate floating', R.v('GATE_FLOATING', 3e-3), 3.3, 0.05),
    ...near(R, 'boot lamp current ok', R.v('I(RL1)', 3e-3), 0, 1e-6), ...near(R, 'boot lamp current floating', R.v('I(RL2)', 3e-3), 0.499, 0.02),
    ...near(R, 'run lamp current ok', R.v('I(RL1)', 10e-3), 0.499, 0.02), ...near(R, 'run lamp current floating', R.v('I(RL2)', 10e-3), 0.499, 0.02),
    ...near(R, 'late gate ok', R.v('GATE_OK', 15e-3), 0, 0.05)],
  'relay-release-time-diode-versus-diode-zener': R => {
    const tg = 17.0002e-3, rel = [1, 2, 3].map(k => R.edges('CONTACT' + k, 'fall', 2.5).find(t => t > tg) - tg);
    return [...near(R, 'release time diode (ms)', rel[0] * 1e3, 4.05, 0.25), ...near(R, 'release time diode + 1k (ms)', rel[1] * 1e3, 1.66, 0.2), ...near(R, 'release time diode + zener (ms)', rel[2] * 1e3, 1.15, 0.15),
      ...near(R, 'peak drain diode', R.win('DRAIN1', 0.017, 0.018).max, 12.8, 0.5), ...near(R, 'peak drain 1k', R.win('DRAIN2', 0.017, 0.018).max, 42.6, 1.5), ...near(R, 'peak drain zener', R.win('DRAIN3', 0.017, 0.018).max, 36.9, 1.5)];
  },
  'inductive-load-without-clamp-avalanche-energy': R => {
    const v = R.get('DRAIN1'), i = R.get('I(DAV1)'), T = R.time; let e = 0; for (let k = 1; k < T.length; k++) if (T[k] > 0.019) { const p = -v[k] * i[k]; if (p > 1) e += p * (T[k] - T[k - 1]); }
    return [...near(R, 'unclamped drain peak', R.win('DRAIN1', 0.0195, 0.021).max, 60.5, 1.5), ...near(R, 'clamped drain peak', R.win('DRAIN2', 0.0195, 0.021).max, 25, 0.6),
      ...near(R, 'coil current before turn-off', R.win('I(L1)', 0.015, 0.0199).max, 0.58, 0.03), ...near(R, 'avalanche energy (mJ)', e * 1e3, 40, 4)];
  },
  'switch-node-ring-rc-snubber-sized-from-ring': R => {
    const pk = n => R.win(n, 2e-7, 2e-6).max, rp = n => { const w = R.win(n, 8e-7, 1.5e-6); return w.max - w.min; };
    return [...near(R, 'ring frequency (MHz)', R.freq('BARE', 3e-7, 3e-6, 12) / 1e6, 11.2, 0.4), ...near(R, 'bare peak', pk('BARE'), 23.9, 0.6), ...near(R, 'peak with 5 ohm', pk('R5'), 22, 0.6),
      ...near(R, 'peak with 68 ohm', pk('R68'), 16, 0.5), ...near(R, 'peak with 1k', pk('R1K'), 22.7, 0.6), ...near(R, 'ring left with 68 ohm', rp('R68'), 0, 0.01),
      ...near(R, 'ring left bare', rp('BARE'), 23.2, 1.5), ...near(R, 'ring left with 5 ohm', rp('R5'), 6.9, 0.8), ...near(R, 'ring left with 1k', rp('R1K'), 4.7, 0.6)];
  },
  'bootstrap-capacitor-droop-on-long-on-time': R => [
    ...near(R, 'Vgs 1 uF at 4.9 ms', R.v('GATE1', 4.9e-3) - R.v('SW1', 4.9e-3), 11.25, 0.3), ...near(R, 'Vgs 47 nF at 4.9 ms', R.v('GATE2', 4.9e-3) - R.v('SW2', 4.9e-3), 3.58, 0.5),
    ...near(R, 'load voltage 1 uF', R.v('SW1', 4.9e-3), 23.97, 0.1), ...near(R, 'load voltage 47 nF', R.v('SW2', 4.9e-3), 17.1, 0.8), ...near(R, 'Vgs 47 nF at 0.1 ms', R.v('GATE2', 1e-4) - R.v('SW2', 1e-4), 11.2, 0.5)],
  'half-bridge-dead-time-shoot-through': R => [
    ...near(R, 'bus current peak, no dead time', R.win('I(RB1)', 2e-6, 2.4e-5).max, 88, 8), ...near(R, 'bus current peak, 200 ns dead time', R.win('I(RB2)', 2e-6, 2.4e-5).max, 0.52, 0.1),
    ...near(R, 'bus current mean, no dead time', R.win('I(RB1)', 2e-6, 2.4e-5).mean, 0.41, 0.06), ...near(R, 'bus current mean, dead time', R.win('I(RB2)', 2e-6, 2.4e-5).mean, 0.094, 0.02),
    ...near(R, 'body diode dip', R.win('SW2', 2e-6, 2.4e-5).min, -0.71, 0.1), ...near(R, 'node low without dead time', R.win('SW1', 2e-6, 2.4e-5).min, 0, 0.1)],
};
