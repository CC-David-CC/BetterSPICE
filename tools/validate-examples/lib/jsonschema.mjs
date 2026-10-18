// Minimal JSON Schema 2020-12 validator (no dependencies). Supports the keywords our schemas use:
// type, const, enum, required, properties, additionalProperties, items, prefixItems, minItems, maxItems,
// minimum, exclusiveMinimum, maximum, minLength, pattern, allOf, anyOf, oneOf, not, if/then/else, $ref (#/$defs/...).

const typeOf = v => v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v;
const isType = (v, t) => t === 'number' ? typeof v === 'number' : t === 'integer' ? Number.isInteger(v) : typeOf(v) === t;
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function validateSchema(root, value) {
  const errors = [];
  check(root, root, value, '$', errors);
  return errors;
}

function resolve(root, ref) {
  if (!ref.startsWith('#/')) throw new Error('unsupported $ref ' + ref);
  return ref.slice(2).split('/').reduce((o, k) => o[k], root);
}

function check(root, s, v, path, errs) {
  if (s === true || s === undefined) return;
  if (s === false) { errs.push(`${path}: not allowed`); return; }
  if (s.$ref) check(root, resolve(root, s.$ref), v, path, errs);
  if (s.type) {
    const ts = Array.isArray(s.type) ? s.type : [s.type];
    if (!ts.some(t => isType(v, t))) { errs.push(`${path}: expected ${ts.join(' or ')}, got ${typeOf(v)} ${short(v)}`); return; }
  }
  if ('const' in s && !eq(s.const, v)) errs.push(`${path}: must be ${JSON.stringify(s.const)}, got ${short(v)}`);
  if (s.enum && !s.enum.some(e => eq(e, v))) errs.push(`${path}: ${short(v)} is not one of ${s.enum.map(e => JSON.stringify(e)).join(', ')}`);
  if (typeof v === 'number') {
    if (s.minimum !== undefined && v < s.minimum) errs.push(`${path}: ${v} is below the minimum ${s.minimum}`);
    if (s.maximum !== undefined && v > s.maximum) errs.push(`${path}: ${v} is above the maximum ${s.maximum}`);
    if (s.exclusiveMinimum !== undefined && v <= s.exclusiveMinimum) errs.push(`${path}: ${v} must be greater than ${s.exclusiveMinimum}`);
  }
  if (typeof v === 'string') {
    if (s.minLength !== undefined && v.length < s.minLength) errs.push(`${path}: string shorter than ${s.minLength}`);
    if (s.pattern && !new RegExp(s.pattern, 'u').test(v)) errs.push(`${path}: "${v}" does not match ${s.pattern}`);
  }
  if (Array.isArray(v)) {
    if (s.minItems !== undefined && v.length < s.minItems) errs.push(`${path}: has ${v.length} items, needs at least ${s.minItems}`);
    if (s.maxItems !== undefined && v.length > s.maxItems) errs.push(`${path}: has ${v.length} items, allows at most ${s.maxItems}`);
    const pre = s.prefixItems || [];
    v.forEach((item, i) => {
      if (i < pre.length) check(root, pre[i], item, `${path}[${i}]`, errs);
      else if (s.items !== undefined) check(root, s.items, item, `${path}[${i}]`, errs);
    });
  }
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const r of s.required || []) if (!(r in v)) errs.push(`${path}: missing required key "${r}"`);
    const props = s.properties || {};
    for (const [k, val] of Object.entries(v)) {
      if (k in props) check(root, props[k], val, `${path}.${k}`, errs);
      else if (s.additionalProperties !== undefined) check(root, s.additionalProperties, val, `${path}.${k}`, errs);
    }
  }
  if (s.allOf) for (const sub of s.allOf) check(root, sub, v, path, errs);
  if (s.anyOf && !s.anyOf.some(sub => passes(root, sub, v))) errs.push(`${path}: matches none of the allowed forms`);
  if (s.oneOf && s.oneOf.filter(sub => passes(root, sub, v)).length !== 1) errs.push(`${path}: must match exactly one allowed form`);
  if (s.not && passes(root, s.not, v)) errs.push(`${path}: matches a forbidden form`);
  if (s.if) {
    if (passes(root, s.if, v)) { if (s.then) check(root, s.then, v, path, errs); }
    else if (s.else) check(root, s.else, v, path, errs);
  }
}

function passes(root, s, v) {
  const e = [];
  check(root, s, v, '$', e);
  return e.length === 0;
}

function short(v) {
  const s = JSON.stringify(v);
  return s && s.length > 60 ? s.slice(0, 57) + '...' : s;
}
