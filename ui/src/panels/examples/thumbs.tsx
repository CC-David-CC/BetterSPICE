// Tiny example thumbnails (52x34), chosen by keywords in the name / category.
import type { ExampleEntry } from './data';

const EXS: Record<string, string> = {
  buck: 'M2 8 L12 8 L16 4 L20 8 L24 8 M24 8 L24 28 M22 18 L26 18 L24 14 Z M24 8 L28 8 Q30 4 32 8 Q34 4 36 8 L50 8 M42 8 L42 14 M38 14 L46 14 M38 16 L46 16 M42 16 L42 28 M2 28 L50 28',
  boost: 'M2 8 L8 8 Q10 4 12 8 Q14 4 16 8 L22 8 M22 8 L22 28 M22 8 L28 8 M28 4 L28 12 L34 8 Z M34 4 L34 12 M34 8 L50 8 M42 8 L42 14 M38 14 L46 14 M38 16 L46 16 M42 16 L42 28 M2 28 L50 28',
  sepic: 'M2 8 L6 8 Q8 4 10 8 Q12 4 14 8 L18 8 M18 8 L18 28 M18 8 L24 8 M24 4 L24 12 M27 4 L27 12 M27 8 L36 8 M30 8 L30 14 Q26 16 30 18 Q34 20 30 22 L30 28 M36 4 L36 12 L42 8 Z M42 4 L42 12 M42 8 L50 8 M2 28 L50 28',
  fly: 'M2 6 L14 6 L14 10 Q10 12 14 14 Q10 16 14 18 L14 22 L14 28 M22 10 Q26 12 22 14 Q26 16 22 18 M18 6 L18 28 M19 6 L19 28 M22 10 L22 6 L32 6 L36 2 L36 10 L32 6 M22 18 L22 28 M36 6 L50 6 M2 28 L50 28',
  rc: 'M2 10 L10 10 L12 6 L16 14 L20 6 L24 14 L26 10 L36 10 M36 10 L36 16 M31 16 L41 16 M31 19 L41 19 M36 19 L36 28 M36 10 L50 10 M2 28 L50 28',
  diode: 'M2 8 L14 8 M14 3 L24 8 L14 13 Z M24 3 L24 13 M24 8 L50 8 M36 8 L36 14 M31 14 L41 14 M31 17 L41 17 M36 17 L36 28 M2 28 L50 28',
  opamp: 'M16 6 L36 17 L16 28 Z M2 11 L16 11 M2 23 L16 23 M36 17 L50 17 M42 17 L42 4 L8 4 L8 11',
  osc: 'M2 26 L8 26 L8 8 L16 8 L16 26 L24 26 L24 8 L32 8 L32 26 L40 26 L40 8 L48 8 L48 26',
  amp: 'M2 18 L14 18 M14 10 L14 26 M14 14 L26 6 L26 2 M14 22 L26 30 L26 33 M26 4 L50 4 M22 28 L26 30 L24 26',
  reg: 'M2 10 L14 10 M14 4 L36 4 L36 22 L14 22 Z M36 10 L50 10 M25 22 L25 30 M2 30 L50 30',
  logic: 'M8 6 L20 6 A11 11 0 0 1 20 28 L8 28 Z M2 11 L8 11 M2 23 L8 23 M31 17 L50 17',
  ctrl: 'M10 4 L34 4 L34 30 L10 30 Z M2 10 L10 10 M2 18 L10 18 M34 10 L38 10 L38 6 L42 6 L42 10 L46 10 L46 6 L50 6 M34 22 L50 22 M15 12 L20 12 M15 17 L26 17 M15 22 L22 22',
  battery: 'M2 17 L14 17 M14 7 L14 27 M19 11 L19 23 M24 7 L24 27 M29 11 L29 23 M29 17 L50 17',
  line: 'M2 12 L10 12 M10 8 L42 8 L42 16 L10 16 Z M42 12 L50 12 M2 26 L50 26',
  sensor: 'M2 17 L10 17 M10 10 L22 10 L22 24 L10 24 Z M10 24 L22 10 M22 17 L50 17',
  basic: 'M2 8 L12 8 L14 4 L18 12 L22 4 L26 12 L28 8 L50 8 M2 28 L50 28 M2 8 L2 28 M50 8 L50 28',
};

function pick(e: ExampleEntry): string {
  const s = `${e.name} ${e.category}`.toLowerCase();
  const rules: [RegExp, string][] = [
    [/sepic|ćuk|cuk/, 'sepic'], [/flyback|forward|push-pull|isolated|transformer/, 'fly'], [/boost|pfc/, 'boost'], [/buck|converter/, 'buck'],
    [/control|digital control|mcu|pid|rhai|ctrl/, 'ctrl'], [/filter|rc |low-pass|high-pass|notch|rl /, 'rc'], [/oscillat|555|astable|clock/, 'osc'],
    [/op-amp|opamp|amplifier, inv|integrator|sallen|comparator/, 'opamp'], [/transistor|amplifier/, 'amp'], [/ldo|regulator|lm317|reference/, 'reg'],
    [/diode|rectifier|zener|charge pump|doubler/, 'diode'], [/logic|digital|flip|counter|gate/, 'logic'], [/batter|charg/, 'battery'],
    [/transmission|line/, 'line'], [/sensor|thermistor|bridge/, 'sensor'],
  ];
  for (const [re, k] of rules) if (re.test(s)) return k;
  return 'basic';
}

export function Thumb({ e }: { e: ExampleEntry }) {
  return (
    <svg width="52" height="34" viewBox="0 0 52 34" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square" aria-hidden="true">
      <path d={EXS[pick(e)]} />
    </svg>
  );
}
