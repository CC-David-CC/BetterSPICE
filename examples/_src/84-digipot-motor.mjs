import { withLay2 as withLay } from './_x2.mjs';

// EX2 batch 5: digipot (up/down and SPI variants) and bldc in working circuits.
// digipot updown pins (by name): ninc u_nd vh vss vw vl ncs vcc. spi: ncs sck sdi_sdo vss p0a p0w p0b vdd.
const sim = (stop, speed, dt = 1e-5, vRange = 5) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));

/** PWL for `n` active-low pulses on a 5 V line starting at t0, each `low` long, every `per`. */
const pulses = (n, t0, low, per, end) => {
  const p = [[0, 5]];
  for (let k = 0; k < n; k++) { const t = t0 + k * per; p.push([t, 5], [t + 1e-6, 0], [t + low, 0], [t + low + 1e-6, 5]); }
  p.push([end, 5]); return p;
};

export default function (def0) {
  const def = withLay(def0);

  def({ slug: 'digipot-up-down-bias-trim-pulses', category: 'Digital control', name: 'Digital potentiometer stepped up by pulses: ten clicks raise the wiper ten steps',
    description: 'An up/down digital potentiometer of the X9C103 kind has 100 steps of 100 ohm in a 10 kΩ track. Each falling edge on the increment pin moves the wiper one step in the direction set by U/D while chip select is low. The track is tied across the 5 V supply, so the wiper voltage is a staircase of about 49 mV per pulse: ten pulses starting from the middle of the track (2.46 V) raise it to 2.95 V.',
    sim: sim(0.02, 2e-3, 2e-5) }, L => {
    L.vdc('V5', 3, 4, 5, 'VCC');
    L.vpl('VI', 9, 4, 'INC', pulses(10, 2e-3, 0.5e-3, 1.5e-3, 0.02));
    L.sym('U1', 'digipot', [32, 16], 'r', { r: 10000, code: 50 }, 'updown', { ninc: 'INC', u_nd: 'VCC', vh: 'VCC', vss: 'GND', vw: 'WIPER', vl: 'GND', ncs: 'GND', vcc: 'VCC' });
    L.two('RL', 'res', [46, 14], 'd', 4, { r: 100000 }, undefined, ['WIPER', 'GND']);
    L.two('C1', 'cap', [20, 8], 'd', 4, { c: 100e-9 }, undefined, ['VCC', 'GND']);
    probes(L, 'INC', 'WIPER');
  });

  def({ slug: 'digipot-trimmed-adjustable-regulator', category: 'Digital control', name: 'Adjustable regulator whose output is set by a digital potentiometer',
    description: 'An LM317-style regulator makes 1.25 V between OUT and ADJ, so its output is 1.25 V x (1 + R2 / R1). Here R1 is 2 kΩ and R2 is the lower half of a digital potentiometer from the wiper to ground, so each increment pulse adds 100 ohm to R2 and about 68 mV to the output. Eight pulses from a starting wiper at step 20 take the output from 2.67 V to 3.21 V.',
    sim: sim(0.03, 3e-3, 2e-5, 12) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12'); L.vdc('V5', 9, 4, 5, 'VCC');
    L.vpl('VI', 15, 4, 'INC', pulses(8, 5e-3, 1e-3, 2e-3, 0.03));
    L.sym('U1', 'ldo', [32, 14], 'r', { vset: 5, vdo: 2, ilim: 1.5, vref: 1.25, iadj: 50e-6 }, 'adj3', ['ADJ', 'VOUT', 'V12']);
    L.two('R1', 'res', [40, 6], 'd', 4, { r: 2000 }, undefined, ['VOUT', 'ADJ']);
    L.sym('U2', 'digipot', [32, 34], 'r', { r: 10000, code: 20 }, 'updown', { ninc: 'INC', u_nd: 'VCC', vh: 'ADJ', vss: 'GND', vw: 'ADJ', vl: 'GND', ncs: 'GND', vcc: 'VCC' });
    L.two('RL', 'res', [52, 14], 'd', 4, { r: 470 }, undefined, ['VOUT', 'GND']);
    L.two('C1', 'cap', [46, 14], 'd', 4, { c: 10e-6 }, undefined, ['VOUT', 'GND']);
    probes(L, 'INC', 'ADJ', 'VOUT');
  });

  // 16-bit MCP4131 write of the wiper: address 0000, command 00, 10 data bits
  const spiWord = (code) => { const bits = []; for (let i = 15; i >= 0; i--) bits.push(((code & 0x3ff) << 0) >> i & 1); return bits; };
  def({ slug: 'digipot-spi-write-wiper-half-scale', category: 'Digital control', name: 'SPI digital potentiometer: a 16-bit write moves the wiper to half scale',
    description: 'An SPI digital potentiometer of the MCP4131 kind has 129 wiper positions across a 10 kΩ track. A write is 16 bits with chip select low: four address bits, two command bits (00 is write) and ten data bits, clocked in on the rising edge of SCK with the most significant bit first. The track is tied across 5 V. The wiper starts at step 50 (1.91 V) and the command 64 moves it to half scale, 2.44 V with the 100 kΩ load (2.5 V unloaded).',
    sim: sim(0.2e-3, 2e-5, 2e-8) }, L => {
    const bits = spiWord(64), t0 = 20e-6, tb = 4e-6;
    const clk = [[0, 0]], dat = [[0, 0]], cs = [[0, 5], [t0 - 2e-6, 5], [t0 - 2e-6 + 1e-9, 0]];
    bits.forEach((b, i) => { const t = t0 + i * tb; dat.push([t, dat[dat.length - 1][1]], [t + 1e-9, b ? 5 : 0]); clk.push([t + 1.2e-6, 0], [t + 1.2e-6 + 1e-9, 5], [t + 2.8e-6, 5], [t + 2.8e-6 + 1e-9, 0]); });
    const tend = t0 + 16 * tb; cs.push([tend + 1e-6, 0], [tend + 1e-6 + 1e-9, 5], [0.2e-3, 5]);
    L.vdc('V5', 3, 4, 5, 'VCC');
    L.vpl('VC', 9, 4, 'CSN', cs); L.vpl('VK', 15, 4, 'SCK', [...clk, [0.2e-3, 0]]); L.vpl('VD', 21, 4, 'SDI', [...dat, [0.2e-3, 0]]);
    L.sym('U1', 'digipot', [40, 18], 'r', { r: 10000, code: 50 }, 'spi', { ncs: 'CSN', sck: 'SCK', sdi_sdo: 'SDI', vss: 'GND', p0a: 'VCC', p0w: 'WIPER', p0b: 'GND', vdd: 'VCC' });
    L.two('RL', 'res', [56, 16], 'd', 4, { r: 100000 }, undefined, ['WIPER', 'GND']);
    L.two('C1', 'cap', [28, 8], 'd', 4, { c: 100e-9 }, undefined, ['VCC', 'GND']);
    probes(L, 'CSN', 'SCK', 'SDI', 'WIPER');
  });
}
