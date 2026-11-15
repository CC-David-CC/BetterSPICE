// chip: the placeholder IC and its bus variants, crates/bs-engine/src/devices/ext/ic.rs Chip (generic) and chip_mem.rs
// MemChip (eeprom, spi_flash, rtc) line for line.
// - generic: the supply pins (VCC, VDD, V3, VBAT, AVDD, DVDD, VIN, V+ and the like) draw idd tanh(V / 0.3) to the first
//   ground pin, every other pin is a high-impedance input with ESD clamps to the first supply and ground pin, 1 GOhm to
//   ground and an optional 50 kOhm pull-up (pullups). Pin names from pinout, the variant's table or numbers.
// - eeprom (24C02): I2C target at 0x50 | A2 A1 A0, 256 bytes, 8-byte pages, a 5 ms write cycle that NACKs the address,
//   sequential reads, WP high ignores the writes. spi_flash (W25Q16-like, mode 0): 9F JEDEC ID, 03 read, 06 / 04 write
//   enable, 05 status, 02 page program (bits only go 1 to 0, 0.7 ms), 20 sector erase (45 ms), DO driven while it outputs.
//   rtc (DS1307 time registers): I2C target at 0x68, BCD seconds to year counting the simulated time from the last write,
//   CH (bit 7 of the seconds) set at power-up halts the clock, 08 to 3F RAM.
//   Inputs read against 0.3 / 0.7 VCC with hysteresis, every change located as an event. SDA is open drain (50 ohm to GND
//   over a 20 ns edge), DO push-pull from VCC. The pins are models_b.rs Base (j2/mcu-pins.ts).
// usb_uart, i2c_dev and spi_dev are left open (E_MODEL).
import type { BscPart } from '../../types';
import { Dev, Edge, nv, stG, stI, type Ctx, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, str } from '../j1/common';
import { Base, Clamp } from '../j2/mcu-pins';
import { driveA, driveI } from './can';

const VARIANTS = ['generic', 'eeprom', 'spi_flash', 'i2c_dev', 'spi_dev', 'usb_uart', 'rtc'];
const TABLE: Record<string, string[]> = {
  eeprom: ['A0', 'A1', 'A2', 'VSS', 'SDA', 'SCL', 'WP', 'VCC'],
  spi_flash: ['nCS', 'DO', 'nWP', 'GND', 'DI', 'CLK', 'nHOLD', 'VCC'],
  i2c_dev: ['VDD', 'GND', 'SCL', 'SDA', 'INT', 'ADDR'],
  spi_dev: ['VDD', 'GND', 'SCK', 'MOSI', 'MISO', 'CS', 'INT'],
  usb_uart: ['GND', 'TXD', 'RXD', 'V3', 'UD+', 'UD-', 'NC1', 'NC2', 'CTS', 'DSR', 'RI', 'DCD', 'DTR', 'RTS', 'R232', 'VCC'],
  rtc: ['32K', 'VCC', 'INT', 'RST', 'GND', 'VBAT', 'SDA', 'SCL'],
};

/** ic.rs chip_names: the variant's table, pinout ("name:side ...") for generic when it names every pin, or numbers */
function chipNames(p: BscPart): string[] {
  const v = p.variant;
  if (v === undefined || v === 'generic') {
    const po = str(p, 'pinout');
    if (po !== undefined) {
      const names = po.split(/\s+/).filter(t => t !== '').map(t => { const i = t.lastIndexOf(':'); return i >= 0 ? t.slice(0, i) : t; });
      if (names.length === p.pins.length) return names;
    }
  }
  const t = (v !== undefined ? TABLE[v] : undefined) ?? [];
  return p.pins.map((_, k) => t[k] ?? String(k + 1));
}
/** ic.rs base: "VCC_4" -> "VCC" */
function baseName(n: string) { const u = n.toUpperCase(), i = u.lastIndexOf('_'); return i >= 0 && /^[0-9]*$/.test(u.slice(i + 1)) ? u.slice(0, i) : u; }
/** ic.rs is_supply / is_ground (the placeholder's own pin classes) */
function isSup(n: string) {
  const u = baseName(n);
  if (['VM', 'VMOT', 'VS', 'VCC1', 'VCC2', 'VIN+', 'VDDA', 'VCCA', 'VCCB'].includes(u)) return true;
  return ['VCC', 'VDD', 'V3', 'VBAT', 'AVDD', 'DVDD', 'VIN', 'V+', 'VDDIO', 'VCCIO', '3V3', '5V'].includes(u) || u.startsWith('VCC') || u.startsWith('VDD');
}
function isGnd(n: string) {
  const u = baseName(n);
  if (['VSSA', 'VIN-', 'GND1', 'GND2'].includes(u)) return true;
  return ['GND', 'VSS', 'AGND', 'DGND', 'V-', 'PGND', 'EP', 'PAD'].includes(u) || u.startsWith('GND') || u.startsWith('VSS');
}
const modelDiag = (id: string, v: string | undefined) => ({ code: 'E_MODEL', message: `The JS live engine has no model for chip variant ${v} (${id}), so it is left open.`, fix: 'Use the WASM engine or Simulate for this part type.', severity: 'warning' as const });

/** ic.rs Chip (generic) */
class Generic {
  sup: [number, number][] = []; leak: number[] = []; pulls: [number, number][] = [];
  clamps: [Clamp, Clamp, number, number, number][] = [];
  gnd: number | null;
  constructor(public nets: number[], names: string[], public idd: number, pullups: string[]) {
    const sups = names.map((_, k) => k).filter(k => isSup(names[k])), gnds = names.map((_, k) => k).filter(k => isGnd(names[k]));
    this.gnd = gnds.length ? gnds[0] : null;
    const g0 = this.gnd;
    if (g0 !== null) for (const s of sups) this.sup.push([s, g0]);
    for (let k = 0; k < names.length; k++) {
      if (sups.includes(k) || gnds.includes(k)) continue;
      this.leak.push(k);
      if (sups.length && g0 !== null) {
        const s = sups[0];
        this.clamps.push([new Clamp(nets[k], nets[s], 1e-14, 1), new Clamp(nets[g0], nets[k], 1e-14, 1), k, s, g0]);
        if (pullups.includes(names[k])) this.pulls.push([k, s]);
      }
    }
  }
  gnet() { return this.gnd === null ? 0 : this.nets[this.gnd]; }
  stampLin(c: Ctx) {
    for (const k of this.leak) stG(c, this.nets[k], this.gnet(), 1e-9);
    for (const [a, b] of this.pulls) stG(c, this.nets[a], this.nets[b], 1 / 50e3);
  }
  stampNL(c: Ctx) {
    for (const [s, g] of this.sup) {
      const a = this.nets[s], b = this.nets[g], v = nv(c, a) - nv(c, b), th = Math.tanh(v / 0.3), gg = this.idd * (1 - th * th) / 0.3;
      stG(c, a, b, gg); stI(c, a, b, this.idd * th - gg * v);
    }
    for (const [u, d] of this.clamps) { u.stamp(c); d.stamp(c); }
  }
  limit(c: Ctx) { let l = false; for (const [u, d] of this.clamps) { if (u.limit(c)) l = true; if (d.limit(c)) l = true; } return l; }
  converged(c: Ctx) { return this.clamps.every(([u, d]) => u.converged(c) && d.converged(c)); }
  supI(c: Ctx, s: number, g: number) { return this.idd * Math.tanh((nv(c, this.nets[s]) - nv(c, this.nets[g])) / 0.3); }
  pins(c: Ctx, out: number[]) {
    for (const [s, g] of this.sup) { const i = this.supI(c, s, g); out[s] += i; out[g] -= i; }
    for (const k of this.leak) { const i = (nv(c, this.nets[k]) - nv(c, this.gnet())) * 1e-9; out[k] += i; if (this.gnd !== null) out[this.gnd] -= i; }
    for (const [a, b] of this.pulls) { const i = (nv(c, this.nets[a]) - nv(c, this.nets[b])) / 50e3; out[a] += i; out[b] -= i; }
    for (const [u, d, k, s, g] of this.clamps) { const iu = u.current(c), id = d.current(c); out[k] += iu - id; out[s] -= iu; out[g] += id; }
  }
  extra(c: Ctx) {
    let idd = 0;
    for (const [s, g] of this.sup) idd += this.supI(c, s, g);
    const v = this.sup.length ? nv(c, this.nets[this.sup[0][0]]) - nv(c, this.nets[this.sup[0][1]]) : 0;
    return { idd, vdd: v };
  }
}

/** chip_mem.rs I2cT: a bit-level I2C target with a register pointer */
type Ph = 'idle' | 'addr' | 'wr' | 'rd' | 'ign';
type Ev = { k: 'start' } | { k: 'stop' } | { k: 'wrote'; b: number; first: boolean } | { k: 'read' };
class I2cT {
  ph: Ph = 'idle'; bit = 0; sh = 0; out = 0xff; mack = false; low = false; first = true; scl = true; sda = true;
  constructor(public addr: number) {}
  step(scl: boolean, sda: boolean, ready: boolean, ev: Ev[]) {
    const scl0 = this.scl, sda0 = this.sda;
    this.scl = scl; this.sda = sda;
    if (scl && scl0 && sda !== sda0) {
      this.low = false; this.bit = 0; this.sh = 0;
      if (sda) { this.ph = 'idle'; ev.push({ k: 'stop' }); } else { this.ph = 'addr'; ev.push({ k: 'start' }); }
      return;
    }
    if (scl && !scl0) {
      if ((this.ph === 'addr' || this.ph === 'wr') && this.bit < 8) this.sh = ((this.sh << 1) | (sda ? 1 : 0)) & 0xff;
      else if (this.ph === 'rd' && this.bit === 8) this.mack = !sda;
      if (this.ph !== 'idle' && this.ph !== 'ign') this.bit = Math.min(this.bit + 1, 9);
    } else if (!scl && scl0) {
      if (this.ph === 'addr' && this.bit === 8) {
        if (this.sh >> 1 === this.addr && ready) this.low = true; else this.ph = 'ign';
      } else if (this.ph === 'wr' && this.bit === 8) {
        this.low = true;
        ev.push({ k: 'wrote', b: this.sh, first: this.first });
        this.first = false;
      } else if ((this.ph === 'addr' || this.ph === 'wr') && this.bit === 9) {
        this.low = false;
        if (this.ph === 'addr') { this.first = true; this.ph = (this.sh & 1) === 1 ? 'rd' : 'wr'; }
        this.bit = 0; this.sh = 0;
        if (this.ph === 'rd') ev.push({ k: 'read' });
      } else if (this.ph === 'rd' && this.bit < 8) this.low = ((this.out >> (7 - this.bit)) & 1) === 0;
      else if (this.ph === 'rd' && this.bit === 8) this.low = false;
      else if (this.ph === 'rd') {
        this.bit = 0;
        if (this.mack) ev.push({ k: 'read' }); else { this.low = false; this.ph = 'ign'; }
      }
    }
  }
  load(b: number) { this.out = b; this.low = ((b >> 7) & 1) === 0; }
}
const bcd = (v: number) => (((Math.floor(v / 10) << 4) | (v % 10)) & 0xff);
const unbcd = (b: number) => ((b >> 4) & 0xf) * 10 + (b & 0xf);

type Var = 'eeprom' | 'flash' | 'rtc';
class MemState {
  i2c: I2cT; mem = new Array<number>(256).fill(0xff); flash = new Map<number, number>(); ptr = 0; busyUntil = -Infinity; wrote = false;
  cmd: number | null = null; nin = 0; arg = 0; obit = 0; obitIn = 0; obyte = 0; wel = false; pending: [number, number] | null = null; prog: [number, number][] = [];
  regs = [0x80, 0, 0, 1, 1, 1, 0]; setAt = 0;
  edge = new Edge(0, 20e-9); driving = false;
  constructor(addr: number) { this.i2c = new I2cT(addr); }
}

class Chip extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; perStep = true; rust = true;
  kind: 'off' | 'generic' | Var = 'off';
  g: Generic | null = null;
  b: Base | null = null;
  ins: number[] = []; lv: boolean[] = []; out = 0; drv: [number, number, number] = [0, 0, 0];
  idd = 1e-3; t = 0;
  s = new MemState(0x68);
  setup() {
    const p = this.part, v = p.variant;
    if (v !== undefined && !VARIANTS.includes(v) || v === 'usb_uart' || v === 'i2c_dev' || v === 'spi_dev') {
      this.loadDiags = [modelDiag(this.id, v)]; this.open = true; this.kind = 'off'; return;
    }
    const names = chipNames(p);
    this.idd = num(p, 'idd', 1e-3);
    this.t = 0;
    if (v === undefined || v === 'generic') {
      const pu = (str(p, 'pullups') ?? '').split(/[ ,]/).filter(s => s !== '');
      this.g = new Generic(this.n, names, this.idd, pu);
      this.kind = 'generic';
      return;
    }
    const kind: Var = v === 'eeprom' ? 'eeprom' : v === 'spi_flash' ? 'flash' : 'rtc';
    this.kind = kind;
    const idx = (s: string) => { const i = names.indexOf(s); return i >= 0 ? i : 0; };
    const b = new Base(this.n, names);
    this.b = b;
    const vcc = b.vdd ?? 0, gnd = b.gnd ?? 0;
    if (kind === 'eeprom') { this.ins = ['SCL', 'SDA', 'WP', 'A0', 'A1', 'A2'].map(idx); this.out = idx('SDA'); }
    else if (kind === 'rtc') { this.ins = ['SCL', 'SDA'].map(idx); this.out = idx('SDA'); }
    else { this.ins = ['nCS', 'CLK', 'DI'].map(idx); this.out = idx('DO'); }
    this.drv = [this.n[this.out], this.n[vcc], this.n[gnd]];
    this.lv = this.ins.map(() => true);
    this.s = new MemState(kind === 'rtc' ? 0x68 : 0x50);
  }
  /** the drive (g, w) of the output at t */
  gw(t: number): [number, number] {
    const e = this.s.edge.value(t);
    return this.kind === 'flash' ? [this.s.driving ? 1 / 50 : 0, e] : [e / 50, 0];
  }
  stampA(c: Ctx) {
    if (this.kind === 'off') return;
    if (this.g) { this.g.stampLin(c); return; }
    this.b!.stampLin(c);
    const [g, w] = this.gw(c.t);
    if (g > 0) driveA(c, this.drv[0], this.drv[1], this.drv[2], g, w);
  }
  stampNL(c: Ctx) {
    if (this.kind === 'off') return;
    if (this.g) this.g.stampNL(c); else this.b!.stampNL(c, this.idd);
  }
  limitLoad(c: Ctx, _pred: boolean) { return this.kind === 'off' ? false : this.g ? this.g.limit(c) : this.b!.limit(c); }
  converged(c: Ctx) { return this.kind === 'off' ? true : this.g ? this.g.converged(c) : this.b!.converged(c); }
  level(c: Ctx, k: number, was: boolean) {
    const vdd = Math.max(this.b!.vddV(c), 0.5), v = this.b!.v(c, this.ins[k]);
    return was ? v >= 0.3 * vdd : v > 0.7 * vdd;
  }
  event(c: Ctx) {
    if (c.dc || !this.b) return false;
    for (let k = 0; k < Math.min(this.ins.length, 3); k++) if (this.level(c, k, this.lv[k]) !== this.lv[k]) return true;
    return false;
  }
  /** chip_mem.rs rtc_now: the registers with the seconds counted from set_at while CH is clear */
  rtcNow(t: number): number[] {
    const r = this.s.regs;
    if ((r[0] & 0x80) !== 0) return r.slice();
    const el = Math.floor(Math.max(t - this.s.setAt, 0));
    let s = unbcd(r[0] & 0x7f) + el;
    let m = unbcd(r[1]) + Math.floor(s / 60);
    s %= 60;
    let h = unbcd(r[2] & 0x3f) + Math.floor(m / 60);
    m %= 60;
    let days = Math.floor(h / 24);
    h %= 24;
    let dow = unbcd(r[3]), date = unbcd(r[4]), mon = unbcd(r[5]), yr = unbcd(r[6]);
    while (days > 0) {
      days -= 1;
      dow = dow % 7 + 1;
      const dim = mon === 2 ? (yr % 4 === 0 ? 29 : 28) : mon === 4 || mon === 6 || mon === 9 || mon === 11 ? 30 : 31;
      date += 1;
      if (date > dim) { date = 1; mon += 1; if (mon > 12) { mon = 1; yr = (yr + 1) % 100; } }
    }
    return [bcd(s), bcd(m), bcd(h), bcd(dow), bcd(date), bcd(mon), bcd(yr)];
  }
  i2cEvents(ev: Ev[], t: number) {
    const s = this.s;
    for (const e of ev) {
      if (e.k === 'start') continue;
      if (this.kind === 'eeprom') {
        if (e.k === 'stop') { if (s.wrote) { s.wrote = false; s.busyUntil = t + 5e-3; } }
        else if (e.k === 'wrote') {
          if (e.first) s.ptr = e.b;
          else {
            const wp = this.lv[2];
            if (!wp) { s.mem[s.ptr & 0xff] = e.b; s.wrote = true; }
            s.ptr = ((s.ptr & ~7) | ((s.ptr + 1) & 7)) >>> 0;
          }
        } else if (e.k === 'read') { const b = s.mem[s.ptr & 0xff]; s.ptr = (s.ptr + 1) & 0xff; s.i2c.load(b); }
      } else if (this.kind === 'rtc') {
        if (e.k === 'wrote') {
          if (e.first) s.ptr = e.b & 0x3f;
          else {
            const k = s.ptr;
            if (k < 7) { s.regs = this.rtcNow(t); s.regs[k] = e.b; s.setAt = t; }
            else if (k >= 8) s.mem[k] = e.b;
            s.ptr = (s.ptr + 1) & 0x3f;
          }
        } else if (e.k === 'read') {
          const k = s.ptr, b = k < 7 ? this.rtcNow(t)[k] : k === 7 ? 0x03 : s.mem[k];
          s.ptr = (s.ptr + 1) & 0x3f;
          s.i2c.load(b);
        }
      }
    }
  }
  flashGet(a: number) { return this.s.flash.get((a & 0x1fffff) >>> 0) ?? 0xff; }
  obyteLoad(b: number) { const s = this.s; s.obyte = b; s.obit = 0; s.driving = true; }
  /** a complete byte on DI while nCS is low */
  flashByte(b: number, t: number) {
    const s = this.s, busy = t < s.busyUntil;
    if (s.cmd === null) {
      s.cmd = b; s.nin = 0; s.arg = 0;
      if (b === 0x06 && !busy) s.wel = true;
      else if (b === 0x04 && !busy) s.wel = false;
      else if (b === 0x9f) this.obyteLoad(0xef);
      else if (b === 0x05) this.obyteLoad((busy ? 1 : 0) | ((s.wel ? 1 : 0) << 1));
      return;
    }
    const c = s.cmd;
    s.nin += 1;
    if (c === 0x9f) { const ids = [0xef, 0x40, 0x15, 0xff]; this.obyteLoad(ids[Math.min(s.nin, 3)]); }
    else if (c === 0x05) this.obyteLoad((busy ? 1 : 0) | ((s.wel ? 1 : 0) << 1));
    else if ((c === 0x03 || c === 0x02 || c === 0x20) && s.nin <= 3) {
      s.arg = ((s.arg << 8) | b) >>> 0;
      if (s.nin === 3) {
        if (c === 0x03 && !busy) { this.obyteLoad(this.flashGet(s.arg)); s.arg = (s.arg + 1) >>> 0; }
        if (c === 0x20) s.pending = [0x20, s.arg];
      }
    } else if (c === 0x03 && !busy) { this.obyteLoad(this.flashGet(s.arg)); s.arg = (s.arg + 1) >>> 0; }
    else if (c === 0x02) { s.prog.push([s.arg, b]); s.arg = ((s.arg & ~0xff) | ((s.arg + 1) & 0xff)) >>> 0; }
  }
  flashEnd(t: number) {
    const s = this.s, busy = t < s.busyUntil;
    if (!busy && s.wel) {
      if (s.cmd === 0x02 && s.prog.length) {
        for (const [a, b] of s.prog) { const k = (a & 0x1fffff) >>> 0, old = s.flash.get(k) ?? 0xff; s.flash.set(k, old & b); }
        s.busyUntil = t + 0.7e-3; s.wel = false;
      } else if (s.cmd === 0x20 && s.pending) {
        const sec = (s.pending[1] & ~0xfff) >>> 0;
        for (const k of [...s.flash.keys()]) if (((k & ~0xfff) >>> 0) === sec) s.flash.delete(k);
        s.busyUntil = t + 45e-3; s.wel = false;
      }
    }
    s.cmd = null; s.prog = []; s.pending = null; s.driving = false;
  }
  accept(c: Ctx) {
    if (this.kind === 'off') return;
    const t = c.t;
    this.t = t;
    if (this.g) { this.pins(c); return; }
    const s = this.s;
    const nw = this.ins.map((_, k) => this.level(c, k, this.lv[k]));
    const eeAddr = () => { let ad = 0; this.lv.slice(3).forEach((b, k) => { if (b) ad |= 1 << k; }); s.i2c.addr = 0x50 | ad; };
    if (c.dc) {
      this.lv = nw;
      s.i2c.scl = this.lv[0];
      if (this.kind !== 'flash') { s.i2c.sda = this.lv[1]; if (this.kind === 'eeprom') eeAddr(); }
      this.pins(c);
      return;
    }
    const before0 = s.edge.target, before1 = s.driving;
    const old = this.lv;
    this.lv = nw;
    if (this.kind === 'eeprom' || this.kind === 'rtc') {
      if (this.kind === 'eeprom') eeAddr();
      const ev: Ev[] = [], ready = t >= s.busyUntil;
      s.i2c.step(this.lv[0], this.lv[1], ready, ev);
      this.i2cEvents(ev, t);
      const w = s.i2c.low ? 1 : 0;
      if (w !== s.edge.target) s.edge.go(t, w);
    } else {
      const cs = this.lv[0], clk = this.lv[1], di = this.lv[2];
      if (!cs && old[0]) { s.cmd = null; s.nin = 0; s.obit = 0; s.arg = 0; s.driving = false; s.ptr = 0; s.obitIn = 0; }
      if (cs && !old[0]) this.flashEnd(t);
      if (!cs) {
        if (clk && !old[1]) {
          s.ptr = ((s.ptr << 1) | (di ? 1 : 0)) >>> 0;
          s.obitIn += 1;
          if (s.obitIn === 8) { s.obitIn = 0; this.flashByte(s.ptr & 0xff, t); }
        } else if (!clk && old[1] && s.driving) {
          if (s.obit < 8) {
            const v = (s.obyte >> (7 - s.obit)) & 1;
            s.obit += 1;
            if (v !== s.edge.target) s.edge.go(t, v);
          }
        }
      }
    }
    if (before0 !== s.edge.target || before1 !== s.driving) this.changed = true;
    this.pins(c);
  }
  pins(c: Ctx) {
    const out = this.n.map(() => 0);
    if (this.g) { this.g.pins(c, out); this.pinI = out; this.ex = this.g.extra(c); return; }
    const b = this.b!;
    b.pinCurrents(c, this.idd, out);
    const [g, w] = this.gw(this.t);
    if (g > 0) {
      const [i, ih, il] = driveI(c, this.drv[0], this.drv[1], this.drv[2], g, w, 0);
      out[this.out] += i;
      if (b.vdd !== null) out[b.vdd] += ih;
      if (b.gnd !== null) out[b.gnd] += il;
    }
    this.pinI = out;
    const ex: Record<string, number> = { idd: b.isup(c, this.idd), vdd: b.vddV(c), busy: this.t < this.s.busyUntil ? 1 : 0 };
    if (this.kind === 'rtc') { const r = this.rtcNow(this.t); ex.seconds = unbcd(r[0] & 0x7f); ex.minutes = unbcd(r[1]); ex.hours = unbcd(r[2] & 0x3f); }
    this.ex = ex;
  }
  ex: Record<string, number> | null = null;
  nextBreakpoint(t: number) {
    if (this.kind === 'off' || this.g) return Infinity;
    const b = this.s.edge.nextBreakpoint(t);
    return this.s.busyUntil > t ? Math.min(b, this.s.busyUntil) : b;
  }
  extra() { return this.ex; }
}

export const DEVICES: Record<string, DevCtor> = { chip: Chip };
export const DISCRETE = ['chip'];
/** ic.rs placeholder_dc: every pin has its 1 GOhm leak to ground, so all pins join ground at DC */
export function dcGroups(part: BscPart): number[][] | null {
  if (part.type !== 'chip') return null;
  return [[...part.pins.map((_, k) => k), -1]];
}
