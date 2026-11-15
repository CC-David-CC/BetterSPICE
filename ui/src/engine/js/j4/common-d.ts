// The shared pieces of J4 group D (servo, stepper, hbridge2, stepdrv): J1's parameter reads and parts (j1/common.ts), and
// diag.rs eng with the Rust text of an infinite value (inf).
import { eng as eng1 } from '../j1/common';
export { num, has, clampf, Contact, CLed } from '../j1/common';

/** diag.rs eng: a value that is not finite is written as Rust's Display writes it (inf, -inf, NaN) */
export const eng = (v: number, unit: string) => (Number.isFinite(v) ? eng1(v, unit) : `${Number.isNaN(v) ? 'NaN' : v > 0 ? 'inf' : '-inf'} ${unit}`);
