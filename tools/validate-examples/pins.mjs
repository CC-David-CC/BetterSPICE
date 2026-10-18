#!/usr/bin/env node
// Prints a symbol's pins (local grid offsets, rotation 0) and body box, for laying out examples.
// Usage: node tools/validate-examples/pins.mjs <type> [variant] [json params]
import { pinNames, geometry } from './lib/devices.mjs';
const [type, variant, pj] = process.argv.slice(2);
const part = { type, variant: variant && variant !== '-' ? variant : undefined, p: pj ? JSON.parse(pj) : {} };
const g = geometry(part);
if (!g) { console.log('unknown type', type); process.exit(1); }
if (g.two) { console.log(type, 'two-pin:', pinNames(part).join(', ')); process.exit(0); }
const names = pinNames(part);
console.log(`${type}${part.variant ? ':' + part.variant : ''} body ${JSON.stringify(g.body)}`);
console.log(names.map((n, i) => `${n}(${g.pins[i].join(',')})`).join('  '));
