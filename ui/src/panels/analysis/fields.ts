// Simulation setup fields: each with a one-line plain-English explanation.
import type { AnalysisKind, Params } from './types';
import { eng } from '@/shell/format';

export interface Field {
  key: string; label: string; unit?: string; def: string; help: string; options?: string[]; /** placeholder when empty */ ph?: string;
  /** words shown for the option codes (the codes stay the saved values) */ labels?: Record<string, string>;
  /** suggestions from the circuit: its sources, named nets, probes, or part.key values; 'break': a loop break point */ pick?: 'source' | 'node' | 'probe' | 'param' | 'measure' | 'break';
  /** the pick button reads Pick, and the field has no suggestion list */ pickText?: boolean;
  /** shown only when this holds for the setup (the parameter step's fields for a part value, a temperature step or corners) */
  when?: (p: Params) => boolean;
  /** a list to choose from: the circuit's nets as V(NET), with part currents I(PART) for 'vi', or its sources */ choose?: 'v' | 'vi' | 'source';
  /** a value the engine sets: shown, not edited */ fixed?: string;
  /** a second field shown in this row after the first (a window's start and end) */ to?: string;
  /** drawn in the row of the field that names it in `to`, never on a row of its own */ inRow?: boolean;
}

export const KIND_LABEL: Record<AnalysisKind, string> = {
  tran: 'Transient', ac: 'AC sweep', dc: 'DC sweep', op: 'Operating point', step: 'Parameter step', fft: 'FFT', tol: 'Tolerance', fail: 'Failure estimate', derate: 'Derating', noise: 'Noise', pz: 'Pole-zero', loop: 'Loop gain', thd: 'THD', tf: 'Transfer function', sens: 'Sensitivity',
};
/** Label inside a sentence ("Run AC sweep", "Ran transient"): acronyms keep their case. */
export function kindInText(k: AnalysisKind): string {
  const l = KIND_LABEL[k], first = l.split(' ')[0];
  return first === first.toUpperCase() ? l : l[0].toLowerCase() + l.slice(1);
}

export const KIND_HELP: Record<AnalysisKind, string> = {
  tran: 'Runs the circuit through time, like a scope capture.',
  ac: 'Gain and phase over frequency. For filters and loop stability.',
  dc: 'Sweeps one source and records the steady state at each value. For transfer and I-V curves.',
  op: 'Solves the DC steady state once: every node voltage and branch current.',
  step: 'Repeats the chosen analysis per part value, temperature or worst-case corner, all on one plot.',
  fft: 'Turns a transient result into a spectrum.',
  tol: 'Monte Carlo or worst case over the part tolerances. Shows how a measurement spreads and how many runs meet its limits.',
  fail: 'Estimates the chance a measurement leaves its limits during the mission. Faults: open, short and drift, one part at a time.',
  derate: 'Lists the parts near or past a rating.',
  noise: 'Noise at an output over frequency: the density, each part\'s share, the input-referred noise and the total over a band.',
  tf: 'Gain and resistances at the operating point.',
  sens: 'Ranks the parts by how much they move the output.',
  pz: 'Finds the poles and zeros of the transfer function from an input source to an output node at the operating point: their frequency, damping and Q, on the s-plane and in a table.',
  loop: 'Loop gain of a feedback loop and its stability: crossover, phase margin and gain margin. Opened at a point you mark, the circuit stays as it is.',
  thd: 'Distortion of one signal over whole periods. THD counts harmonics, THD+N everything else in the band.',
};

export const FIELDS: Record<AnalysisKind, Field[]> = {
  tran: [
    { key: 'stop', label: 'Stop time', unit: 's', def: '200m', help: 'How long the simulated capture lasts.' },
    { key: 'start', label: 'Start saving at', unit: 's', def: '0', help: 'Results before this time are computed but not kept, useful to skip start-up.' },
    { key: 'maxStep', label: 'Maximum timestep', unit: 's', def: '', ph: 'Auto', help: 'Longest solver step. Smaller is more accurate and slower. Empty: Auto.' },
    { key: 'method', label: 'Integration method', def: 'trap', options: ['trap', 'gear', 'be'], labels: { trap: 'Trapezoidal (accurate)', gear: 'Gear-2 (damps ringing)', be: 'Backward Euler (most stable)' }, help: 'Trapezoidal: the most accurate, the default. Gear-2 damps ringing in stiff circuits. Backward Euler is the most stable.' },
    { key: 'uic', label: 'Start from initial conditions', def: 'no', options: ['no', 'yes'], labels: { no: 'No (DC operating point)', yes: 'Yes (ic values)' }, help: 'Yes skips the DC operating point and starts capacitors and inductors at their ic values.' },
  ],
  ac: [
    { key: 'source', label: 'Input source', def: 'V1', pick: 'source', help: 'The source that gets the 1 V small-signal stimulus. The plot is relative to it.' },
    { key: 'fStart', label: 'Start frequency', unit: 'Hz', def: '1', help: 'Lowest frequency in the sweep.' },
    { key: 'fStop', label: 'Stop frequency', unit: 'Hz', def: '1Meg', help: 'Highest frequency in the sweep.' },
    { key: 'ppd', label: 'Points per decade', def: '50', help: 'How many frequencies are computed per factor of ten. More points give smoother curves.' },
    { key: 'out', label: 'Output node', def: '', pick: 'node', help: 'Also plot this net, VOUT or V(VOUT). Probes are always plotted.' },
  ],
  dc: [
    { key: 'source', label: 'Swept source', def: 'V1', pick: 'source', help: 'The voltage or current source whose value is stepped.' },
    { key: 'start', label: 'Start value', unit: 'V', def: '0', help: 'First value of the sweep.' },
    { key: 'stop', label: 'Stop value', unit: 'V', def: '12', help: 'Last value of the sweep.' },
    { key: 'step', label: 'Increment', unit: 'V', def: '10m', help: 'Distance between two sweep points. Smaller gives finer curves.' },
  ],
  op: [
    { key: 'gmin', label: 'Gmin stepping', def: 'auto', options: ['auto', 'off'], labels: { auto: 'Automatic', off: 'Off' }, help: 'Adds tiny conductances to ground and removes them gradually if the first attempt does not converge.' },
    { key: 'srcStep', label: 'Source stepping', def: 'auto', options: ['auto', 'off'], labels: { auto: 'Automatic', off: 'Off' }, help: 'Ramps all sources up from zero if gmin stepping alone does not converge.' },
  ],
  step: [
    { key: 'mode', label: 'Step', def: 'param', options: ['param', 'temp', 'corners'], labels: { param: 'A part value', temp: 'Temperature', corners: 'Corners: supply and temperature' }, help: 'What changes per run: a part value, the temperature, or the worst-case supply and temperature corners.' },
    { key: 'param', label: 'Parameter', def: '', pick: 'param', ph: 'part.key, for example R1.r', when: p => !p.mode || p.mode === 'param', help: 'The part value to vary, as part.key: R1.r or C1.c. Default: the first resistor.' },
    { key: 'values', label: 'Values', def: '100, 220, 470, 1k, 2.2k', when: p => !p.mode || p.mode === 'param', help: 'Up to 12 values, separated by commas, one run each.' },
    { key: 'supply', label: 'Supply source', def: '', pick: 'source', ph: 'empty: the first DC source', when: p => p.mode === 'corners', help: 'The supply source, such as VIN. It takes each supply value below.' },
    { key: 'supplyValues', label: 'Supply values', def: '', ph: 'min, nominal, max', when: p => p.mode === 'corners', help: 'Supply low, nominal and high: 10.8, 12, 13.2. Empty: its own value ±10 %.' },
    { key: 'temps', label: 'Temperatures (°C)', def: '-40, 25, 85', when: p => p.mode === 'temp' || p.mode === 'corners', help: 'A list such as -40, 25, 85 or a range such as -40 to 125 step 25. Up to 12 runs.' },
    { key: 'base', label: 'Analysis to repeat', def: 'tran', options: ['tran', 'ac', 'dc', 'op'], labels: { tran: 'Transient', ac: 'AC sweep', dc: 'DC sweep', op: 'Operating point' }, help: 'The analysis that runs once per value with its own settings from its tab.' },
    { key: 'signal', label: 'Probe to plot', def: '', pick: 'probe', ph: 'empty: every probe', help: 'The probe to compare across the values. Empty: every probe.' },
  ],
  tol: [
    { key: 'base', label: 'Analysis to repeat', def: 'tran', options: ['tran', 'ac', 'dc', 'op'], labels: { tran: 'Transient', ac: 'AC sweep', dc: 'DC sweep', op: 'Operating point' }, help: 'Runs with its own tab\'s settings. Its probes and saved measurements judge the runs.' },
    { key: 'mode', label: 'Method', def: 'mc', options: ['mc', 'worst'], labels: { mc: 'Monte Carlo (random values)', worst: 'Worst case (extreme values)' }, help: 'Monte Carlo: random values within tolerance. Worst case: every part at its low or high end.' },
    { key: 'runs', label: 'Runs', unit: '', def: '200', help: 'Monte Carlo runs, 1 to 20000. Worst case ignores it.' },
    { key: 'seed', label: 'Seed', unit: '', def: '1', help: 'The same seed gives the same runs, here and in the bspice command line.' },
    { key: 'metric', label: 'Order corners by', def: '', pick: 'measure', ph: 'empty: the first measurement', help: 'Over 8 toleranced parts, worst case ranks the parts by how much they move this measurement.' },
  ],
  fail: [
    { key: 'prop', label: 'Property', def: '', help: 'A measurement with limits. The estimate is the chance it leaves them.' },
    { key: 'years', label: 'Mission time', unit: 'years', def: '10', help: 'How long the circuit is in use.' },
    { key: 'temp', label: 'Temperature', unit: '°C', def: '', ph: 'Circuit temperature', help: 'Rates grow with heat. Empty: the circuit temperature.' },
    { key: 'cascades', label: 'Cascades', def: 'on', options: ['on', 'off'], labels: { on: 'On', off: 'Off' }, help: 'A part pushed past its rating fails too, then the circuit is checked again.' },
    { key: 'failsAt', label: 'Fails at', unit: '× rating', def: '1.0', help: 'Use 0.8 to count a part as failed before its rating.' },
    { key: 'spread', label: 'Rate spread', unit: '×', def: '1.2', help: 'Each rate may be this much higher or lower. It sets the interval.' },
    { key: 'base', label: 'Analysis to repeat', def: 'op', options: ['op', 'tran'], labels: { op: 'Operating point', tran: 'Transient' }, help: 'Each fault reruns this analysis and checks the circuit measurements against their limits.' },
  ],
  derate: [
    { key: 'limit', label: 'Allowed share of rating', unit: '%', def: '80', help: 'Parts above this are marked.' },
    { key: 'temp', label: 'Temperature around the parts', unit: '°C', def: '', help: 'Empty: the circuit temperature.' },
    { key: 'power', label: 'Power', def: 'on', options: ['on', 'off'], labels: { on: 'On', off: 'Off' }, help: '' },
    { key: 'voltage', label: 'Voltage', def: 'on', options: ['on', 'off'], labels: { on: 'On', off: 'Off' }, help: '' },
    { key: 'current', label: 'Current', def: 'on', options: ['on', 'off'], labels: { on: 'On', off: 'Off' }, help: '' },
    { key: 'temperature', label: 'Temperature', def: 'on', options: ['on', 'off'], labels: { on: 'On', off: 'Off' }, help: 'Needs Tj max and thermal resistance on the part.' },
    { key: 'start', label: 'Window', unit: 's', def: '', ph: '0', to: 'stop', help: 'Empty: the whole run.' },
    { key: 'stop', label: 'Window end', unit: 's', def: '', ph: 'Stop time', inRow: true, help: 'Empty: the whole run.' },
  ],
  noise: [
    { key: 'out', label: 'Output node', def: '', pick: 'node', ph: 'for example OUT', help: 'The net whose noise is measured: OUT, or V(OUT,REF) between two nets.' },
    { key: 'source', label: 'Input source', def: 'V1', pick: 'source', help: 'The source the input noise is referred to.' },
    { key: 'fStart', label: 'Start frequency', unit: 'Hz', def: '1', help: 'Lowest frequency in the sweep. The totals are integrated from here.' },
    { key: 'fStop', label: 'Stop frequency', unit: 'Hz', def: '1Meg', help: 'Highest frequency in the sweep. The totals are integrated up to here.' },
    { key: 'ppd', label: 'Points per decade', def: '20', help: 'How many frequencies are computed per factor of ten.' },
  ],
  loop: [
    { key: 'at', label: 'Break point', def: '', pick: 'break', ph: 'for example U1.in- or VINJ', help: 'Where the loop is opened: a loop wire, a pin such as U1.in-, a net joining two pins, or a 0 V source in series.' },
    { key: 'fStart', label: 'Start frequency', unit: 'Hz', def: '10', help: 'Lowest frequency in the sweep. The loop gain here is shown as the low-frequency gain.' },
    { key: 'fStop', label: 'Stop frequency', unit: 'Hz', def: '10Meg', help: 'Highest frequency in the sweep. It should lie well above the crossover.' },
    { key: 'ppd', label: 'Points per decade', def: '20', help: 'Frequencies plotted per factor of ten. Margins are solved exactly between points.' },
  ],
  tf: [
    { key: 'out', label: 'Output', def: '', choose: 'v', help: 'The net to measure.' },
    { key: 'source', label: 'Input source', def: 'V1', choose: 'source', help: 'The source the gain starts from.' },
  ],
  sens: [
    { key: 'output', label: 'Output', def: '', choose: 'vi', help: 'The signal to follow.' },
    { key: 'scope', label: 'Parts', def: 'all', options: ['all', 'r', 'c', 'pick'], labels: { all: 'All parts', r: 'Resistors only', c: 'Capacitors only', pick: 'Parts I pick' }, help: 'Moved one at a time.' },
    { key: 'param', label: 'Picked parts', def: '', ph: 'R1, R2', help: 'Part names, commas between.', when: p => p.scope === 'pick' },
    { key: 'step', label: 'Step', def: '', fixed: '0.02', unit: '%', help: 'How far each value moves.' },
    { key: 'wtol', label: 'Tolerance for worst case', def: 'parts', options: ['parts', '1', '5'], labels: { parts: 'From the parts', '1': '1 %', '5': '5 %' }, help: 'For the worst case.' },
  ],
  pz: [
    { key: 'out', label: 'Output node', def: '', pick: 'node', ph: 'for example OUT', help: 'The output of the transfer function: OUT, or V(OUT,REF) for a difference.' },
    { key: 'source', label: 'Input source', def: 'V1', pick: 'source', help: 'The input of the transfer function: a voltage source gives a voltage gain, a current source a transimpedance.' },
  ],
  fft: [
    { key: 'signal', label: 'Signal', def: '', pick: 'probe', ph: 'empty: the first probe', help: 'The probe (its label) whose transient waveform is analysed.' },
    { key: 'window', label: 'Window', def: 'hann', options: ['hann', 'blackman', 'rect'], labels: { hann: 'Hann', blackman: 'Blackman', rect: 'Rectangular (none)' }, help: 'Tapers the capture edges to reduce leakage. Hann is a good default. Rect keeps exact amplitudes of periodic signals.' },
    { key: 'points', label: 'Points', def: '65536', options: ['4096', '16384', '65536', '262144'], labels: { 4096: '4,096', 16384: '16,384', 65536: '65,536', 262144: '262,144' }, help: 'Least number of points taken from the waveform. More points show higher frequencies.' },
    { key: 'from', label: 'Use data from', unit: 's', def: '100m', help: 'Skips start-up transients: only data after this time is analysed.' },
  ],
  thd: [
    { key: 'signal', label: 'Signal', def: '', pick: 'probe', pickText: true, ph: 'empty: the first probe', help: 'The net to measure. Pick a probed net or type one.' },
    { key: 'f0mode', label: 'Fundamental', def: 'source', options: ['source', 'given'], labels: { source: 'From the source', given: 'Given' }, help: 'Auto uses the source frequency. Given takes a value below. Never guessed.' },
    { key: 'f0', label: 'Frequency', unit: 'Hz', def: '', help: 'The fundamental.', when: p => p.f0mode === 'given' },
    { key: 'harmonics', label: 'Harmonics', def: '9', help: 'Counted from H2. 1 to 50.' },
    { key: 'settleP', label: 'Settle periods', def: '5', help: 'Whole periods skipped before the measurement starts.' },
    { key: 'periods', label: 'Analysed periods', def: '20', help: 'Whole periods measured. No window, so no leakage.' },
    { key: 'bw', label: 'THD+N bandwidth', unit: 'Hz', def: '20k', ph: 'empty: whole spectrum', help: 'THD+N counts everything from 22 Hz up to here, minus the fundamental.' },
    { key: 'show', label: 'Show', def: 'both', options: ['both', 'db', 'pct'], labels: { both: 'dB and %', db: 'dB', pct: '%' }, help: 'Both units appear together. A limit can be typed in either.' },
    { key: 'max', label: 'Highest THD', unit: 'dB', def: '-40', ph: 'empty: no limit', help: 'The THD limit in dB. Set in the result.', when: () => false },
  ],
};

/** A setup number as the fields show it, in engineering notation the fields read back ("1M", "10", "100µ", "1.59155k"). */
export function engText(x: number): string {
  return eng(x, '', 6).replace(/[\u2060\u2009]/g, '');
}

export function defaults(kind: AnalysisKind): Params {
  return Object.fromEntries(FIELDS[kind].map(f => [f.key, f.def]));
}
