// Starting state and presets of the crystal Advanced view: a 16 MHz AT-cut crystal (CL 18 pF, ESR 40 Ω) and a 32.768 kHz
// tuning fork (CL 12.5 pF, ESR 50 kΩ), and the accuracy targets of the interfaces the crystal clocks.
export const XP: Record<string, any> = {
  mhz: { x: { f: 16e6, cl: 18e-12, esr: 40, c0: 3e-12, cm: 7e-15, tol: 20, stab: 20, age: 3, years: 10, dl: 100e-6 }, b: { cs: 3e-12, csu: 1e-12, c1: 30e-12, c2: 30e-12, ctol: 5 }, o: { gm: 5e-3, rext: 0, vpp: 1.0, req: 100, need: 'eth', tmin: -20, tmax: 70 } },
  khz: { x: { f: 32768, cl: 12.5e-12, esr: 50e3, c0: 1.2e-12, cm: 2.5e-15, tol: 20, stab: 0, age: 3, years: 10, dl: 1e-6 }, b: { cs: 2e-12, csu: 1e-12, c1: 20e-12, c2: 20e-12, ctol: 5 }, o: { gm: 10e-6, rext: 0, vpp: 0.6, req: 20, need: 'rtc', tmin: -20, tmax: 70 } },
};
/** accuracy targets in ppm: UART 2 %, USB full speed ±2500 ppm, Ethernet ±100 ppm, BLE ±50 ppm, RTC 20 ppm */
export const NEED: Record<string, number> = { uart: 20000, usbfs: 2500, eth: 100, ble: 50, rtc: 20 };
export const defaultsXtal = (): any => ({
  tab: 'caps',
  head: { kind: 'mhz', caps: 'sug' },
  x: { ...XP.mhz.x }, b: { ...XP.mhz.b, ser: 'E12' }, o: { ...XP.mhz.o },
});
