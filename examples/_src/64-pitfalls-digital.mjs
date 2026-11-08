import { sch, SIM, NS, NML, Q3904, D4148, zen } from './_ex.mjs';

// Common circuits that are usually built wrong, part 5: digital and interface (agent EX, 2026-11-08).
const CN = { vto: 1, kp: 2e-3, lambda: 0.02 };
const CP = { vto: -1, kp: 2e-3, lambda: 0.02 };
const NSB = { ...NS, bodyDiode: 1 };

export default function (def) {
  def({ slug: 'i2c-pull-up-resistor-window-rise-time-and-low-level', category: 'Interface', name: 'I2C pull-up resistors: rise time against bus capacitance and the low level',
    description: 'The same 200 pF bus with three pull-up values on 3.3 V and an open-drain driver of 30 ohm on-resistance. The rise time from 30 to 70 percent is 0.85 R C. A 1 k pull-up gives 170 ns, fast enough for 400 kHz fast mode (300 ns), but the driver must sink 3.3 mA and the low level rises. 4.7 k gives about 800 ns, good for 100 kHz standard mode (1000 ns) and too slow for fast mode. 33 k saves current and gives 5.6 us that no I2C mode accepts. The window between a maximum and a minimum value is narrow.',
    sim: SIM(5e-9, 3e-5, 4, 3e-6) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VCC'] });
    S.DC('V33', 'VCC', 3.3, 0, 0);
    S.V('VP', 'vpulse', 'DRV', 0, { v1: 0, v2: 1, delay: 3e-6, rise: 1e-8, fall: 1e-8, width: 1.2e-5, period: 3e-5 }, 0, 1.8);
    for (const [k, row, rp] of [[1, -2.4, 1000], [2, 2.0, 4700], [3, 6.4, 33000]]) {
      S.off((k - 1) * 8, -row + -2.4);
      S.R('RP' + k, 'VCC', 'B' + k, rp, 2.0, row - 0.4, 'v'); S.C('CB' + k, 'B' + k, 0, 200e-12, 3.6, row + 0.8, 'v');
      S.p('SD' + k, 'vswitch', 4.8, row + 0.8, 'r', ['B' + k, 'D' + k, 'DRV', 0], { von: 0.5, voff: 0.2, ron: 0.01, roff: 1e9 }); S.R('RD' + k, 'D' + k, 0, 30, 6.0, row + 0.8, 'v');
    }
    S.v('V bus 1k', 'B1').v('V bus 4k7', 'B2').v('V bus 33k', 'B3');
  });

  def({ slug: 'mosfet-level-shifter-missing-pull-up', category: 'Interface', name: 'BSS138 level shifter: a missing pull-up on the 3.3 V side leaves the high level at 2 V',
    description: 'The single-MOSFET bidirectional shifter between 3.3 V and 5 V needs a pull-up on each side. With both in place the idle level is 3.3 V and 5 V, and either side can pull the line low through the transistor or its body diode. With the 3.3 V side pull-up left out, the high level on that side is only what the channel passes before the gate-source voltage reaches the threshold: about 2 V, below the input-high level of a 3.3 V device. The 5 V side then sends a high that the 3.3 V side does not see. Each side is then pulled low in turn to show both directions.',
    sim: SIM(1e-7, 2.4e-4, 6, 2e-5) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['V33', 'V5'] , srcRow: true});
    S.DC('V33', 'V33', 3.3, 0, 0); S.DC('V5', 'V5', 5, 0, 1.8);
    S.V('VH', 'vpulse', 'HD', 0, { v1: 0, v2: 1, delay: 4e-5, rise: 1e-8, fall: 1e-8, width: 4e-5, period: 2.4e-4 }, 0, 3.6);
    S.V('VL', 'vpulse', 'LD', 0, { v1: 0, v2: 1, delay: 1.4e-4, rise: 1e-8, fall: 1e-8, width: 4e-5, period: 2.4e-4 }, 0, 5.4);
    for (const [k, row, lp] of [[1, -2, true], [2, 5, false]]) {
      S.off((k - 1) * 8, -row + -2);
      if (lp) S.R('RL' + k, 'V33', 'L' + k, 10000, 2.0, row - 0.4, 'v');
      S.p('M' + k, 'nmos', 3.8, row + 0.6, 'r', ['H' + k, 'V33', 'L' + k], NSB);
      S.R('RH' + k, 'V5', 'H' + k, 10000, 5.6, row - 0.4, 'v');
      S.p('SH' + k, 'vswitch', 6.8, row + 0.6, 'r', ['H' + k, 'HS' + k, 'HD', 0], { von: 0.5, voff: 0.2, ron: 50, roff: 1e9 }); S.R('RHS' + k, 'HS' + k, 0, 1, 8.0, row + 0.6, 'v');
      S.p('SK' + k, 'vswitch', 1.0, row + 3.0, 'r', ['L' + k, 'LS' + k, 'LD', 0], { von: 0.5, voff: 0.2, ron: 50, roff: 1e9 }); S.R('RLS' + k, 'LS' + k, 0, 1, 2.4, row + 3.0, 'v');
    }
    S.v('V low side ok', 'L1').v('V high side ok', 'H1').v('V low side no pullup', 'L2').v('V high side 2', 'H2');
  });

  def({ slug: 'cmos-input-left-floating-supply-current', category: 'Logic families', name: 'CMOS input at mid-supply: both transistors conduct and the gate draws milliamps',
    description: 'A CMOS inverter draws no current when its input is at either rail, because one transistor is off. An input left floating drifts to anywhere between the rails, and in the middle both transistors conduct. The first inverter is swept from 0 to 5 V and its supply current peaks at the switching threshold. The second has its input held at 2.5 V by two 1 M resistors, a floating input that has settled in the middle, and draws that peak current for as long as it stays. The third has its input tied low and draws nothing.',
    sim: SIM(1e-5, 0.02, 6, 0.002) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VCC'] });
    S.DC('V5', 'VCC', 5, 0, 0);
    S.V('VR', 'vpwl', 'RAMP', 0, { points: [[0, 0], [1e-3, 0], [19e-3, 5], [1, 5]] }, 0, 1.8);
    S.R('RM1', 'VCC', 'MID', 1e6, 0, 3.6); S.R('RM2', 'MID', 0, 1e6, 0, 5.6);
    for (const [k, row, inn] of [[1, -2.4, 'RAMP'], [2, 2.4, 'MID'], [3, 7.2, 0]]) {
      S.off((k - 1) * 8, -row + -2.4);
      S.p('MP' + k, 'pmos', 3.0, row, 'r', ['O' + k, inn, 'VCC'], CP); S.p('MN' + k, 'nmos', 3.0, row + 2.2, 'r', ['O' + k, inn, 0], CN);
      S.C('CO' + k, 'O' + k, 0, 10e-12, 5.0, row + 1.2, 'v');
    }
    S.v('V ramp', 'RAMP').v('V out ramped', 'O1').v('V out floating', 'O2').i('I supply ramped', 'MP1').i('I supply floating', 'MP2').i('I supply tied', 'MP3');
  });

  def({ slug: 'slow-edge-with-noise-plain-gate-versus-schmitt', category: 'Logic families', name: 'Slow edge with noise: a plain gate chatters, a Schmitt input switches once',
    description: 'A sensor signal rises over 4 ms and carries 0.3 V of 100 kHz noise. A plain gate switches at one threshold, 2.5 V, so every noise peak crossing it in the slow region produces an output edge: 95 edges for one real transition, enough to clock a counter many times. An input with 0.8 V of hysteresis, here a comparator with the threshold at the same 2.5 V, switches once.',
    sim: SIM(5e-7, 6e-3, 6, 6e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VCC'] , srcRow: true});
    S.DC('V5', 'VCC', 5, 0, 0); S.DC('VT', 'THR', 2.5, 0, 1.8);
    S.V('VR', 'vpwl', 'BASE', 0, { points: [[0, 0], [1e-3, 0], [5e-3, 5], [1, 5]] }, 0, 3.6);
    S.V('VN', 'vsin', 'SIG', 'BASE', { amp: 0.3, freq: 1e5 }, 0, 5.4);
    S.p('G1', 'not', 3.0, -0.6, 'r', ['SIG', 'OUT1'], { vdd: 5, tpd: 1e-8 });
    S.p('U2', 'comparator', 3.4, 3.6, 'r', ['SIG', 'THR', 'OUT2', 'VCC', 0], { hyst: 0.8, tpd: 1e-7 });
    S.v('V signal', 'SIG').v('V plain gate', 'OUT1').v('V schmitt', 'OUT2');
  });

  def({ slug: 'switch-debounce-rc-with-and-without-schmitt', category: 'Digital and mixed', name: 'Button debounce: an RC alone still glitches, RC plus Schmitt gives one clean edge',
    description: 'A push button pulls a line to ground through contacts that bounce for about 3 ms (seven edges). The raw line gives all of them. An RC filter with a 0.82 ms time constant smooths the bounces but its slowly moving voltage still crosses the threshold of a plain gate five times. With a Schmitt input after the same RC the output makes one clean transition, 3.4 ms after the first contact.',
    sim: SIM(1e-5, 0.03, 6, 0.003) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VCC'] , srcRow: true});
    S.DC('V5', 'VCC', 5, 0, 0); S.DC('VT', 'THR', 2.5, 0, 1.8);
    const b = [[0, 0], [10e-3, 0], [10.001e-3, 1], [10.4e-3, 1], [10.401e-3, 0], [10.9e-3, 0], [10.901e-3, 1], [11.2e-3, 1], [11.201e-3, 0], [12.1e-3, 0], [12.101e-3, 1], [12.4e-3, 1], [12.401e-3, 0], [13e-3, 0], [13.001e-3, 1], [1, 1]];
    S.V('VB', 'vpwl', 'CLOSE', 0, { points: b }, 0, 3.6);
    S.R('RU', 'VCC', 'RAW', 10000, 2.2, -1.8, 'v');
    S.p('SB', 'vswitch', 2.2, 0.4, 'r', ['RAW', 0, 'CLOSE', 0], { von: 0.5, voff: 0.2, ron: 10, roff: 1e9 });
    S.p('G0', 'not', 4.4, -2.6, 'r', ['RAW', 'OUT0'], { vdd: 5, tpd: 1e-8 });
    S.R('RF', 'RAW', 'FIL', 10000, 4.2, 0.4); S.C('CF', 'FIL', 0, 82e-9, 5.2, 1.4, 'v');
    S.p('G1', 'not', 7.4, -0.6, 'r', ['FIL', 'OUT1'], { vdd: 5, tpd: 1e-8 });
    S.p('U2', 'comparator', 7.4, 3.4, 'r', ['THR', 'FIL', 'OUT2', 'VCC', 0], { hyst: 1.0, tpd: 1e-7 });
    S.v('V raw', 'RAW').v('V filtered', 'FIL').v('V raw inverted', 'OUT0').v('V rc plain gate', 'OUT1').v('V rc schmitt', 'OUT2');
  });

  def({ slug: 'rs485-idle-bus-failsafe-bias-resistors', category: 'Interface', name: 'RS-485 idle bus: without bias resistors the receiver output is undefined',
    description: 'When no driver is active the terminated differential pair sits at zero volts, and a receiver with 50 mV of hysteresis chatters on any noise: 40 edges in the first 100 us of idle here, enough to look like data. Bias resistors, 680 ohm to 5 V on A and to ground on B, with the 120 ohm termination, set the idle at 0.37 V differential on average and the receiver output stays high. A data burst at 0.1 ms is still received. The interference is 0.16 V differential at 200 kHz.',
    sim: SIM(1e-7, 8e-4, 6, 8e-5) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VCC', 'LA1', 'LB1', 'LA2', 'LB2'], srcRow: true });
    S.DC('V5', 'VCC', 5, 0, 0);
    S.V('VTX', 'vpwl', 'TXA', 'TXB', { points: [[0, 0], [1e-4, 0], [1.001e-4, 2], [2e-4, 2], [2.001e-4, -2], [3e-4, -2], [3.001e-4, 0], [1, 0]] }, 0, 3.6);
    S.DC('VCM', 'TXB', 2.5, 0, 5.4);
    S.V('VE', 'vpwl', 'TXEN', 0, { points: [[0, 0], [1e-4, 0], [1.0001e-4, 1], [3e-4, 1], [3.0001e-4, 0], [1, 0]] }, 0, 7.2);
    for (const [k, row, bias] of [[1, -2.4, false], [2, 6.4, true]]) {
      S.off((k - 1) * 8, -row + -2.4);
      S.p('SA' + k, 'vswitch', 2.2, row - 0.8, 'r', ['TXA', 'AA' + k, 'TXEN', 0], { von: 0.5, voff: 0.2, ron: 10, roff: 1e12 });
      S.R('RN' + k, 'NZ' + k, 'LA' + k, 1000, 3.6, row - 0.8); S.V('VN' + k, 'vsin', 'NZ' + k, 'LB' + k, { amp: 1.5, freq: 2e5 }, 1.4, row + 0.4);
      S.R('RT' + k, 'LA' + k, 'LB' + k, 120, 4.8, row + 0.4, 'v');
      S.R('RAA' + k, 'AA' + k, 'LA' + k, 1, 3.4, row - 1.8);
      S.p('SB' + k, 'vswitch', 2.2, row + 1.6, 'r', ['TXB', 'LB' + k, 'TXEN', 0], { von: 0.5, voff: 0.2, ron: 10, roff: 1e12 });
      if (bias) { S.R('RBA', 'VCC', 'LA' + k, 680, 5.8, row - 1.6, 'v'); S.R('RBB', 'LB' + k, 0, 680, 5.8, row + 1.6, 'v'); }
      S.p('U' + k, 'comparator', 7.4, row + 0.2, 'r', ['LA' + k, 'LB' + k, 'RX' + k, 'VCC', 0], { hyst: 0.05, tpd: 1e-7 });
    }
    S.vd('V bus unbiased', 'LA1', 'LB1').vd('V bus biased', 'LA2', 'LB2').v('V rx unbiased', 'RX1').v('V rx biased', 'RX2');
  });

  def({ slug: 'crystal-load-capacitors-set-the-frequency', category: 'Timing', name: 'Crystal load capacitors: the wrong values pull a 4 MHz oscillator off frequency',
    description: 'Three Pierce oscillators with the same 4 MHz crystal, specified for 16 pF of load capacitance. The crystal sees C1 and C2 in series plus the stray capacitance of the board, about 3 pF. 27 pF capacitors give the specified load and the oscillator runs within 7 ppm of the crystal frequency. 10 pF capacitors present 8 pF and pull the frequency 74 ppm high, 100 pF capacitors present 53 pF and pull it 141 ppm low, far more than the tolerance of a good crystal.',
    sim: SIM(4e-10, 1.2e-4, 5, 1.2e-5) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VCC'] });
    S.DC('V5', 'VCC', 5, 0, 0);
    for (const [k, row, cv] of [[1, -2.4, 27e-12], [2, 2.8, 10e-12], [3, 8.0, 100e-12]]) {
      S.off((k - 1) * 8, -row + -2.4);
      S.R('RC' + k, 'VCC', 'C' + k, 2200, 2.0, row - 0.4, 'v');
      S.p('Q' + k, 'npn', 4.0, row + 1.6, 'r', ['C' + k, 'B' + k, 0], Q3904);
      S.p('Y' + k, 'xtal', 3.4, row - 1.4, 'r', ['B' + k, 'C' + k], { freq: 4e6, cl: 16e-12, esr: 60, c0: 3e-12, cm: 7e-15, i0: 2e-3 }, '2pin');
      S.R('RB' + k, 'C' + k, 'B' + k, 470000, 3.8, row + 3.4);
      S.C('C1' + k, 'B' + k, 0, cv, 5.4, row + 2.4, 'v'); S.C('C2' + k, 'C' + k, 0, cv, 6.4, row + 0.6, 'v', { });
      S.C('CS' + k, 'C' + k, 0, 3e-12, 7.4, row + 0.6, 'v');
    }
    S.v('V osc 27p', 'C1').v('V osc 10p', 'C2').v('V osc 100p', 'C3');
  });

  def({ slug: '555-astable-duty-below-50-percent-steering-diode', category: 'Timing', name: '555 astable: the textbook circuit cannot go below 50 percent duty, a diode across RB can',
    description: 'In the standard astable the capacitor charges through RA and RB and discharges through RB only, so the output is high for 0.693 (RA + RB) C and low for 0.693 RB C: the duty cycle is always above 50 percent. With RA = 2.2 k, RB = 10 k and 10 nF it is 55 percent. A diode across RB makes the capacitor charge through RA alone: the high time is about 0.693 RA C, the low time 0.693 RB C and the duty cycle drops to 23 percent (the diode drop lengthens the charge, so it is above the 18 percent of the bare formula).',
    sim: SIM(1e-7, 1.5e-3, 6, 1.5e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VCC'] });
    S.DC('V5', 'VCC', 5, 0, 0);
    for (const [k, row, diode] of [[1, -1.6, false], [2, 6.0, true]]) {
      S.off((k - 1) * 8, -row + -1.6);
      S.R('RA' + k, 'VCC', 'D' + k, 2200, 2.0, row - 1.0, 'v');
      S.R('RB' + k, 'D' + k, 'T' + k, 10000, 2.0, row + 1.0, 'v');
      if (diode) S.D('DS' + k, 'D' + k, 'T' + k, D4148, 3.4, row + 1.0, 'v');
      S.C('CT' + k, 'T' + k, 0, 10e-9, 2.0, row + 3.0, 'v');
      S.p('U' + k, 'timer555', 6.0, row + 1.2, 'r', [0, 'T' + k, 'OUT' + k, 'VCC', 'CT' + k, 'T' + k, 'D' + k, 'VCC'], {});
      S.C('CC' + k, 'CT' + k, 0, 10e-9, 7.6, row + 3.0, 'v');
    }
    S.v('V standard', 'OUT1').v('V with diode', 'OUT2');
  });

  def({ slug: 'open-drain-shared-reset-versus-push-pull-contention', category: 'Digital and mixed', name: 'Shared reset line: open-drain supervisors work together, push-pull outputs fight',
    description: 'Three voltage supervisors watch rails that come up at 1 ms, 4 ms and 7 ms. The reset line must stay low until all three are good. With open-drain outputs and one pull-up resistor the line is the wired AND of them: it is released at 8.2 ms, when the last rail passes the 2 V threshold. If the same three supervisors have push-pull outputs, the one that is good drives high while another still drives low, and the line sits at an indeterminate level in between, with current flowing from the high output into the low output.',
    sim: SIM(1e-5, 0.012, 4.5, 0.0012) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VCC'] , srcRow: true});
    S.DC('V33', 'VCC', 3.3, 0, 0); S.DC('VR', 'REF', 2.0, 0, 1.8);
    const rails = [[1, [[0, 0], [1e-3, 0], [3e-3, 3.3], [1, 3.3]]], [2, [[0, 0], [4e-3, 0], [6e-3, 3.3], [1, 3.3]]], [3, [[0, 0], [7e-3, 0], [9e-3, 3.3], [1, 3.3]]]];
    for (const [k, pts] of rails) S.V('VP' + k, 'vpwl', 'P' + k, 0, { points: pts }, 0, 1.8 + k * 1.8);
    S.R('RPU', 'VCC', 'RSTA', 10000, 5.6, -1.6, 'v');
    rails.forEach(([k], j) => {
      S.p('UA' + k, 'comparator', 3.6, -0.8 + j * 2.6, 'r', ['P' + k, 'REF', 'RSTA', 'VCC', 0], { tpd: 1e-6, opendrain: 1 });
      S.p('UB' + k, 'comparator', 8.2, -0.8 + j * 2.6, 'r', ['P' + k, 'REF', 'RSTB', 'VCC', 0], { tpd: 1e-6, opendrain: 0 });
    });
    S.v('V reset open drain', 'RSTA').v('V reset push pull', 'RSTB').v('V rail 1', 'P1').v('V rail 3', 'P3');
  });

  def({ slug: 'led-current-shared-resistor-versus-one-per-led', category: 'LED drivers', name: 'LEDs in parallel: one shared resistor lets the lowest-voltage LED hog the current',
    description: 'Three LEDs whose forward voltages differ by the normal 50 mV steps are fed from 5 V. With one shared resistor they sit at the same voltage, and because the current is exponential in the voltage the LED with the lowest forward voltage takes most of it: the current of the last LED is five times that of the first, a ratio set by the saturation currents and flattened by the series resistance of the LEDs. With one resistor per LED each current is set by its resistor, and the same 50 mV difference changes the current by only 2 percent.',
    sim: SIM(1e-3, 0.01, 6, 0.01) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['V5'] });
    S.DC('V5', 'V5', 5, 0, 0);
    S.R('RS', 'V5', 'LS', 100, 2.0, -1.6);
    const ls = [{ is: 1e-18 }, { is: 3e-18 }, { is: 1e-17 }];
    ls.forEach((p, j) => { S.p('LA' + j, 'led', 3.6 + j * 1.8, 0.6, 'v', ['LS', 0], { color: 'red', ...p }); });
    ls.forEach((p, j) => { S.R('RI' + j, 'V5', 'K' + j, 300, 3.6 + j * 1.8, 4.2, 'v'); S.p('LB' + j, 'led', 3.6 + j * 1.8, 7.4, 'v', ['K' + j, 0], { color: 'red', ...p }); });
    S.i('I shared 1', 'LA0').i('I shared 2', 'LA1').i('I shared 3', 'LA2').i('I own 1', 'LB0').i('I own 2', 'LB1').i('I own 3', 'LB2');
  });
}

/** Failure text when got is not within want +- tol. Every measured number is logged for the report. */
const near = (R, what, got, want, tol) => { R.logs.push(`${what} = ${got.toPrecision(4)} (want ${want} +- ${tol})`); return Math.abs(got - want) <= tol ? [] : [`${what}: ${got.toPrecision(4)}, expected ${want} +- ${tol}`]; };

export const checks = {
  'i2c-pull-up-resistor-window-rise-time-and-low-level': R => {
    const tr = k => (R.edges('BUS_' + k, 'rise', 0.7 * 3.3)[0] - R.edges('BUS_' + k, 'rise', 0.3 * 3.3)[0]) * 1e9, vol = k => R.win('BUS_' + k, 5e-6, 1.4e-5).min;
    return [...near(R, 'rise time 1 k (ns)', tr('1K'), 169, 8), ...near(R, 'rise time 4.7 k (ns)', tr('4K7'), 796, 30), ...near(R, 'rise time 33 k (ns)', tr('33K'), 5592, 150),
      ...near(R, 'low level 1 k (V)', vol('1K'), 0.0961, 0.005), ...near(R, 'low level 4.7 k (V)', vol('4K7'), 0.0209, 0.002), ...near(R, 'low level 33 k (V)', vol('33K'), 0.003, 0.0005)];
  },
  'mosfet-level-shifter-missing-pull-up': R => [
    ...near(R, 'idle, 3.3 V side with pull-up', R.v('LOW_SIDE_OK', 2e-5), 3.3, 0.02), ...near(R, 'idle, 5 V side', R.v('HIGH_SIDE_OK', 2e-5), 5, 0.02), ...near(R, 'idle, 3.3 V side without pull-up', R.v('LOW_SIDE_NO_PULLUP', 2e-5), 2.0, 0.05),
    ...near(R, 'after a low pulse, 3.3 V side without pull-up', R.v('LOW_SIDE_NO_PULLUP', 1e-4), 2.155, 0.05), ...near(R, '5 V side pulled low, 3.3 V side with pull-up', R.v('LOW_SIDE_OK', 6e-5), 0.042, 0.02),
    ...near(R, '5 V side pulled low, 3.3 V side without pull-up', R.v('LOW_SIDE_NO_PULLUP', 6e-5), 0.025, 0.02), ...near(R, '3.3 V side pulled low, 5 V side', R.v('HIGH_SIDE_OK', 1.6e-4), 0.043, 0.02)],
  'cmos-input-left-floating-supply-current': R => [
    ...near(R, 'peak supply current, swept input (mA)', R.win('I(MP1.s)', 0, 0.02).max * 1e3, 2.362, 0.05), ...near(R, 'supply current, input at mid-supply (mA)', R.win('I(MP2.s)', 0, 0.02).mean * 1e3, 2.363, 0.05),
    ...near(R, 'supply current, input tied low (nA)', R.win('I(MP3.s)', 0, 0.02).max * 1e9, 0, 1), ...near(R, 'output with the input at mid-supply', R.v('OUT_FLOATING', 0.015), 2.5, 0.05)],
  'slow-edge-with-noise-plain-gate-versus-schmitt': R => [
    ...near(R, 'edges from the plain gate', R.edges('OUT1', 'both').length, 95, 6), ...near(R, 'edges from the Schmitt input', R.edges('OUT2', 'both').length, 1, 0)],
  'switch-debounce-rc-with-and-without-schmitt': R => [
    ...near(R, 'edges on the raw line', R.edges('OUT0', 'both').length, 7, 0), ...near(R, 'edges after RC and a plain gate', R.edges('OUT1', 'both').length, 5, 0), ...near(R, 'edges after RC and Schmitt', R.edges('OUT2', 'both').length, 1, 0),
    ...near(R, 'time of the Schmitt edge (ms)', R.edges('OUT2', 'both')[0] * 1e3, 13.4, 0.2)],
  'rs485-idle-bus-failsafe-bias-resistors': R => {
    const d = k => { const a = R.get('LA' + k), b = R.get('LB' + k), T = R.time; let lo = 9, hi = -9, m = 0, c = 0; for (let j = 0; j < T.length; j++) if (T[j] > 3.5e-4) { const x = a[j] - b[j]; lo = Math.min(lo, x); hi = Math.max(hi, x); m += x; c++; } return { lo, hi, mean: m / c }; };
    const idle = n => R.edges(n, 'both').filter(x => x < 1e-4).length;
    return [...near(R, 'receiver edges while idle, unbiased', idle('RX1'), 40, 6), ...near(R, 'receiver edges while idle, biased', idle('RX2'), 0, 0), ...near(R, 'receiver edges in total, biased', R.edges('RX2', 'both').length, 2, 0),
      ...near(R, 'idle bus mean, unbiased (V)', d(1).mean, 0, 0.005), ...near(R, 'idle bus mean, biased (V)', d(2).mean, 0.365, 0.02), ...near(R, 'idle bus minimum, biased (V)', d(2).lo, 0.216, 0.02), ...near(R, 'idle bus swing, unbiased (V)', d(1).hi, 0.161, 0.01)];
  },
  'crystal-load-capacitors-set-the-frequency': R => {
    const f = n => { const w = R.win(n, 6e-5, 1.2e-4); return R.freq(n, 6e-5, 1.2e-4, w.mean); };
    return [...near(R, 'frequency with 27 pF (Hz)', f('OSC_27P'), 3999973, 25), ...near(R, 'frequency with 10 pF (Hz)', f('OSC_10P'), 4000295, 25), ...near(R, 'frequency with 100 pF (Hz)', f('OSC_100P'), 3999438, 25)];
  },
  '555-astable-duty-below-50-percent-steering-diode': R => {
    // whole cycles only: a window that cuts a cycle in two biases the duty (the first version read 51 percent for a true 54.7 percent)
    const cyc = n => { const up = R.edges(n, 'rise', 1.7).filter(t => t > 5e-4), dn = R.edges(n, 'fall', 1.7); const hi = up.slice(0, -1).map(u => dn.find(d => d > u) - u); const per = (up[up.length - 1] - up[0]) / (up.length - 1); return { duty: hi.reduce((a, b) => a + b, 0) / hi.length / per, f: 1 / per }; };
    const a = cyc('OUT1'), b = cyc('OUT2');
    // hand calculation of the standard circuit: duty (RA + RB) / (RA + 2 RB) = 12.2 / 22.2 = 0.5495, f = 1.44 / ((RA + 2 RB) C) = 6.49 kHz
    return [...near(R, 'duty, standard circuit', a.duty, 0.5495, 0.01), ...near(R, 'duty, with diode', b.duty, 0.2255, 0.01), ...near(R, 'frequency, standard (Hz)', a.f, 6489, 60), ...near(R, 'frequency, with diode (Hz)', b.f, 11054, 100)];
  },
  'open-drain-shared-reset-versus-push-pull-contention': R => [
    ...near(R, 'open-drain reset while rails are coming up', R.v('RESET_OPEN_DRAIN', 6.5e-3), 0.003, 0.01), ...near(R, 'push-pull reset with one rail good', R.v('RESET_PUSH_PULL', 3.5e-3), 1.1, 0.05), ...near(R, 'push-pull reset with two rails good', R.v('RESET_PUSH_PULL', 6.5e-3), 2.2, 0.05),
    ...near(R, 'open-drain reset after all rails are good', R.v('RESET_OPEN_DRAIN', 10e-3), 3.3, 0.02), ...near(R, 'push-pull reset after all rails are good', R.v('RESET_PUSH_PULL', 10e-3), 3.3, 0.02)],
  'led-current-shared-resistor-versus-one-per-led': R => [
    ...near(R, 'shared resistor, LED 1 (mA)', R.v('I(LA0)', 8e-3) * 1e3, 3.73, 0.2), ...near(R, 'shared resistor, LED 2 (mA)', R.v('I(LA1)', 8e-3) * 1e3, 9.02, 0.3), ...near(R, 'shared resistor, LED 3 (mA)', R.v('I(LA2)', 8e-3) * 1e3, 19.56, 0.4),
    ...near(R, 'own resistors, LED 1 (mA)', R.v('I(LB0)', 8e-3) * 1e3, 10.55, 0.1), ...near(R, 'own resistors, LED 2 (mA)', R.v('I(LB1)', 8e-3) * 1e3, 10.73, 0.1), ...near(R, 'own resistors, LED 3 (mA)', R.v('I(LB2)', 8e-3) * 1e3, 10.92, 0.1)],
};
