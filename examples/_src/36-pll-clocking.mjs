import { withLay } from './_lay.mjs';

// PLL, phase detectors and clock conditioning circuits.
const sim = (stop, speed, dt = 1e-6) => ({ dt, speed, vRange: 5, simulate: { stop, maxStep: dt * 2 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));

export default function (def0) {
  const def = withLay(def0);
  const cat = 'PLL and clocking';

  def({ slug: 'pll-xor-phase-detector', category: cat, name: 'PLL with an XOR phase detector',
    description: 'A phase-locked loop in its simplest form: an XOR gate compares the 10 kHz reference with the VCO output and its average (an RC loop filter) steers the VCO. The VCO free-runs at 8 kHz plus 1 kHz per volt of control. The loop pulls it to exactly 10 kHz by settling at a control voltage of 2 V, with the VCO a fixed phase behind the reference.',
    sim: sim(40e-3, 4e-3, 2e-6) }, L => {
    L.vsq('VR', 3, 4, 'REF', 10000);
    L.gate('X1', 'xor2', [24, 16], ['REF', 'VOUT', 'PD']);
    L.two('R1', 'res', [34, 16], 'r', 6, { r: 10000 }, undefined, ['PD', 'CTRL']);
    L.two('C1', 'cap', [40, 16], 'd', 4, { c: 100e-9 }, undefined, ['CTRL', 'GND']);
    L.sym('U1', 'vco', [56, 16], 'r', { f0: 8000, kvco: 1000, vhi: 5 }, undefined, ['CTRL', 'VOUT', 'GND']);
    L.ledh('D1', 64, 16, 'VOUT', 'green');
    probes(L, 'REF', 'VOUT', 'PD', 'CTRL');
  });

  def({ slug: 'pll-frequency-multiplier-x4', category: cat, name: 'PLL frequency multiplier (x4)',
    description: 'A divide-by-4 block in the feedback path forces the VCO to run at four times the reference: the XOR phase detector locks the divided VCO to the 10 kHz reference, so the VCO output settles at 40 kHz. This is how a clock synthesiser makes a fast, stable clock from a slow reference.',
    sim: sim(40e-3, 4e-3, 1e-6) }, L => {
    L.vsq('VR', 3, 4, 'REF', 10000);
    L.gate('X1', 'xor2', [24, 16], ['REF', 'FB', 'PD']);
    L.two('R1', 'res', [34, 16], 'r', 6, { r: 10000 }, undefined, ['PD', 'CTRL']);
    L.two('C1', 'cap', [40, 16], 'd', 4, { c: 100e-9 }, undefined, ['CTRL', 'GND']);
    L.sym('U1', 'vco', [56, 16], 'r', { f0: 30000, kvco: 5000, vhi: 5 }, undefined, ['CTRL', 'VOUT', 'GND']);
    L.sym('U2', 'divider', [56, 28], 'r', { n: 4, vhi: 5 }, undefined, ['VOUT', 'FB', 'GND']);
    probes(L, 'REF', 'FB', 'VOUT', 'CTRL');
  });

  def({ slug: 'phase-detector-xor-vs-pfd', category: cat, name: 'Phase detectors compared: XOR and PFD',
    description: 'The same two 10 kHz signals, SIG lagging REF by 60 degrees, go into an XOR gate and into a phase-frequency detector. The XOR output is high for a third of each cycle (average 1.67 V = 60/180 of 5 V). The PFD produces UP pulses 60/360 of each cycle (average 0.83 V) and, unlike the XOR, would also tell the loop which signal is faster when the frequencies differ.',
    sim: sim(3e-3, 5e-4, 1e-6) }, L => {
    L.two('VR', 'vfunc', [3, 4], 'd', 4, { wave: 'square', freq: 10000, vpp: 5, levels: 'from0', phase: 0 }, undefined, ['REF', 'GND']);
    L.two('VS', 'vfunc', [9, 4], 'd', 4, { wave: 'square', freq: 10000, vpp: 5, levels: 'from0', phase: -60 }, undefined, ['SIG', 'GND']);
    L.gate('X1', 'xor2', [24, 18], ['REF', 'SIG', 'XOR']);
    L.two('R1', 'res', [34, 18], 'r', 6, { r: 10000 }, undefined, ['XOR', 'XAVG']);
    L.two('C1', 'cap', [40, 18], 'd', 4, { c: 100e-9 }, undefined, ['XAVG', 'GND']);
    L.sym('U1', 'pfd', [24, 32], 'r', { vhi: 5 }, undefined, ['REF', 'SIG', 'UP', 'DN', 'GND']);
    L.two('R2', 'res', [34, 30], 'r', 6, { r: 10000 }, undefined, ['UP', 'UAVG']);
    L.two('C2', 'cap', [40, 30], 'd', 4, { c: 100e-9 }, undefined, ['UAVG', 'GND']);
    probes(L, 'REF', 'SIG', 'XOR', 'UP', 'DN', 'XAVG', 'UAVG');
  });

  def({ slug: 'non-overlapping-two-phase-clock', category: cat, name: 'Two-phase non-overlapping clock generator',
    description: 'Switched-capacitor and dynamic-logic circuits need two clocks that are never high together. Two cross-coupled NOR gates with delay inverters in the feedback paths make PHI1 and PHI2: each can only rise after the other has fallen and its delay has elapsed, leaving a dead time between the phases.',
    sim: sim(200e-6, 2e-5, 2e-9) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 20000);
    L.gate('N0', 'inv', [20, 16], ['CLK', 'NCLK']);
    L.gate('G1', 'nor2', [38, 18], ['NCLK', 'D2', 'PHI1'], { tpd: 5e-9 });
    L.gate('G2', 'nor2', [38, 28], ['CLK', 'D1', 'PHI2'], { tpd: 5e-9 });
    L.gate('B1', 'buf', [54, 12], ['PHI1', 'D1'], { tpd: 5e-7 });
    L.gate('B2', 'buf', [54, 34], ['PHI2', 'D2'], { tpd: 5e-7 });
    L.ledh('L1', 46, 18, 'PHI1', 'green'); L.ledh('L2', 46, 28, 'PHI2', 'yellow');
    probes(L, 'CLK', 'PHI1', 'PHI2');
  });

  def({ slug: 'clock-doubler-xor-delay', category: cat, name: 'Clock doubler from an XOR and a delay',
    description: 'XOR-ing a clock with a copy of itself delayed by a quarter period gives a pulse at every edge, so the output runs at twice the input frequency (10 kHz in, 20 kHz out, 50 % duty). The delay is a pair of buffers set to 25 µs. Delay-based multipliers are cheap but only work over a narrow frequency range.',
    sim: sim(400e-6, 5e-5, 5e-8) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 10000);
    L.gate('B1', 'buf', [20, 16], ['CLK', 'CLKD'], { tpd: 25e-6 });
    L.gate('X1', 'xor2', [36, 18], ['CLK', 'CLKD', 'OUT2X']);
    L.ledh('D1', 42, 18, 'OUT2X', 'green');
    probes(L, 'CLK', 'CLKD', 'OUT2X');
  });

  def({ slug: 'quadrature-clock-generator', category: cat, name: 'Quadrature (I/Q) clock from two flip-flops',
    description: 'Two flip-flops in a twisted ring (Q1 feeds Q0 inverted) divide the 40 kHz master clock by four and give two 10 kHz square waves exactly 90 degrees apart: I and Q. Quadrature clocks drive mixers, phase detectors and image-reject receivers.',
    sim: sim(600e-6, 6e-5, 5e-8) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 40000);
    L.sym('F0', 'dff', [26, 16], 'r', {}, undefined, ['NQ', 'CLK', 'I', undefined]);
    L.sym('F1', 'dff', [44, 16], 'r', {}, undefined, ['I', 'CLK', 'Q', 'NQ']);
    L.ledh('D1', 52, 15, 'I', 'green'); L.ledh('D2', 52, 19, 'Q', 'yellow');
    probes(L, 'CLK', 'I', 'Q');
  });

  def({ slug: 'duty-cycle-restorer-divide-by-2', category: cat, name: 'Duty-cycle corrector (divide by two)',
    description: 'A toggle flip-flop divides by two and, because it only reacts to rising edges, its output is always a 50 % duty square wave whatever the duty cycle of the input: here a 20 kHz clock with 20 % duty becomes a 10 kHz clock with exactly 50 %. Used wherever a clean 50 % clock is required.',
    sim: sim(400e-6, 5e-5, 5e-8) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 20000, { duty: 0.2 });
    L.sym('F0', 'dff', [26, 16], 'r', {}, undefined, ['NQ', 'CLK', 'Q', 'NQ']);
    L.ledh('D1', 34, 15, 'Q', 'green');
    probes(L, 'CLK', 'Q');
  });

  def({ slug: 'edge-detector-xor-delay', category: cat, name: 'Edge detectors (rising, falling, both)',
    description: 'Comparing a signal with a slightly delayed copy of itself finds its edges: AND with the inverted delayed copy pulses on rising edges, AND of the inverted signal with the delayed copy pulses on falling edges, XOR pulses on both. The 1 µs delay sets the pulse width. A 5 kHz square wave is the input.',
    sim: sim(400e-6, 5e-5, 5e-8) }, L => {
    L.vsq('VI', 3, 4, 'IN', 5000, { duty: 0.4 });
    L.gate('B1', 'buf', [20, 16], ['IN', 'IND'], { tpd: 1e-6 });
    L.gate('N1', 'inv', [32, 24], ['IND', 'NIND']);
    L.gate('N2', 'inv', [32, 32], ['IN', 'NIN']);
    L.gate('A1', 'and2', [46, 16], ['IN', 'NIND', 'RISE']);
    L.gate('A2', 'and2', [46, 28], ['NIN', 'IND', 'FALL']);
    L.gate('X1', 'xor2', [46, 40], ['IN', 'IND', 'BOTH']);
    L.ledh('D1', 52, 16, 'RISE', 'green'); L.ledh('D2', 52, 28, 'FALL', 'red'); L.ledh('D3', 52, 40, 'BOTH', 'yellow');
    probes(L, 'IN', 'RISE', 'FALL', 'BOTH');
  });
}

// ---------------------------------------------------------------------------------------------------------------
export const checks = {
  'pll-xor-phase-detector': R => { const f = R.freq('VOUT', 30e-3, 40e-3); const v = R.win('CTRL', 30e-3, 40e-3); return Math.abs(f - 10000) < 150 && Math.abs(v.mean - 2) < 0.4 ? [] : [`VCO ${f.toFixed(0)} Hz, control ${v.mean.toFixed(2)} V (expected 10 kHz, 2 V)`]; },
  'pll-frequency-multiplier-x4': R => { const f = R.freq('VOUT', 30e-3, 40e-3); const fr = R.freq('FB', 30e-3, 40e-3); return Math.abs(f - 40000) < 500 && Math.abs(fr - 10000) < 150 ? [] : [`VCO ${f.toFixed(0)} Hz, divided ${fr.toFixed(0)} Hz`]; },
  'phase-detector-xor-vs-pfd': R => [...R.near('XAVG', 2.9e-3, 1.667, 0.25, 'XOR average'), ...R.near('UAVG', 2.9e-3, 0.833, 0.25, 'PFD UP average')],
  'non-overlapping-two-phase-clock': R => {
    const bad = []; const T = R.time; for (let i = 0; i < T.length; i += 1) { if (T[i] > 5e-6 && R.get('PHI1')[i] > 2.5 && R.get('PHI2')[i] > 2.5) { bad.push(`both phases high at t=${T[i]}`); break; } }
    const f1 = R.freq('PHI1', 20e-6), f2 = R.freq('PHI2', 20e-6); if (Math.abs(f1 - 20000) > 800 || Math.abs(f2 - 20000) > 800) bad.push(`phase frequencies ${f1.toFixed(0)} / ${f2.toFixed(0)} Hz`); return bad;
  },
  'clock-doubler-xor-delay': R => { const f = R.freq('OUT2X', 50e-6); return Math.abs(f - 20000) < 600 ? [] : [`output ${f.toFixed(0)} Hz`]; },
  'quadrature-clock-generator': R => {
    const f = R.freq('I', 100e-6), a = R.edges('I', 'rise').filter(t => t > 100e-6), b = R.edges('Q', 'rise').filter(t => t > 100e-6); if (a.length < 2 || b.length < 2) return ['no edges'];
    const d = b.find(t => t > a[0]) - a[0]; const bad = []; if (Math.abs(f - 10000) > 300) bad.push(`I frequency ${f}`); if (Math.abs(d - 25e-6) > 4e-6) bad.push(`quadrature offset ${(d * 1e6).toFixed(1)} us, expected 25 us`); return bad;
  },
  'duty-cycle-restorer-divide-by-2': R => { const f = R.freq('Q', 50e-6); const w = R.win('Q', 100e-6, 400e-6); const duty = R.get('Q').reduce((s, v, i) => s, 0); const up = R.edges('Q', 'rise').filter(t => t > 100e-6), dn = R.edges('Q', 'fall').filter(t => t > 100e-6); const hi = dn.find(t => t > up[0]) - up[0], per = up[1] - up[0]; return Math.abs(f - 10000) < 300 && Math.abs(hi / per - 0.5) < 0.05 ? [] : [`${f.toFixed(0)} Hz duty ${(hi / per * 100).toFixed(1)} %`]; },
  'edge-detector-xor-delay': R => {
    const r = R.edges('RISE', 'rise').length, f = R.edges('FALL', 'rise').length, b = R.edges('BOTH', 'rise').length; return r >= 1 && f >= 1 && Math.abs(b - (r + f)) <= 1 ? [] : [`rise ${r}, fall ${f}, both ${b}`];
  },
};
