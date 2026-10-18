// Parameter sets reused by the examples (values from parts/library/*.bspart or common SPICE models).
export const D1N4007 = { is: 7e-9, n: 1.98, rs: 0.042, bv: 1000, cj0: 2.6e-11 };
export const D1N4148 = { is: 2.52e-9, n: 1.752, rs: 0.568, bv: 100, cj0: 4e-12 };
export const D1N5819 = { is: 1e-5, n: 1.1, rs: 0.05, bv: 40, cj0: 1.1e-10 };
export const zener = (vz, rz = 5) => ({ is: 1e-14, n: 1.5, rs: rz, bv: vz, ibv: 5e-3 });
export const Q2N3904 = { is: 6.734e-15, bf: 200, br: 0.7371, vaf: 74, cje: 4.5e-12, cjc: 3.6e-12 };
export const Q2N3906 = { is: 1.41e-15, bf: 180, br: 4.977, vaf: 18.7, cje: 8.06e-12, cjc: 4.95e-12 };
export const QTIP31 = { is: 1e-12, bf: 50, vaf: 100 };
export const IRLZ44N = { vto: 1.5, kp: 11.4, lambda: 0.01, bodyDiode: 1, cgs: 1.5e-9, cgd: 1.5e-10 };
export const IRF540 = { vto: 3, kp: 8, lambda: 0.01, bodyDiode: 1, cgs: 1.5e-9, cgd: 1.5e-10 };
export const BSS138 = { vto: 1.3, kp: 0.2, lambda: 0.02, cgs: 2.1e-11, cgd: 6e-12 };
export const AO3401 = { vto: -0.9, kp: 6, lambda: 0.02, bodyDiode: 1, cgs: 5.8e-10, cgd: 6e-11 };
export const OPA = { gain: 1e5, gbw: 1e6, slew: 5e5, rail: 0.1 };
export const TL072 = { gain: 2e5, gbw: 3e6, slew: 1.3e7, vos: 0, rail: 1.5, iq: 1.4e-3, rout: 100 };
export const LM358 = { gain: 1e5, gbw: 0.7e6, slew: 3e5, rail: 1.5, iq: 3.5e-4, rout: 50 };
