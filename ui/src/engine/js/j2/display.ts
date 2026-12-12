// display modules, ported from crates/bs-engine/src/devices/ext/models_b_display.rs (Display): behavioural controllers on
// real pins. Every variant: supply current from VDD / VCC (state dependent), ESD clamps and 1 GOhm leaks on the logic pins
// (models_b.rs Base), Schmitt inputs sampled at their edges (event locates every crossing), outputs behind a resistance
// with 50 ns enable edges, a backlight LED where the module has one. Below the power-on level the controller sits in
// reset; it powers up in its datasheet reset state.
// - hd44780 (16x2 LCD): RS / RW / E / D0-D7 with 40 k pull-ups, 8- or 4-bit writes latched on E falling, the instruction
//   set with execution times (37 us, 1.52 ms for clear / home; a write while busy is lost and warned once), busy-flag /
//   address and data reads, the 2-line DDRAM map and display shift; V0 10 k to VDD; backlight A-K an LED.
// - oled_i2c / oled_spi (SSD1306): I2C target at addr (0x3C, ACK on SDA, Co / D/C control bytes, 4.7 k pull-ups) or 4-wire
//   SPI (mode 0, DC with the 8th bit, RES); commands with their argument counts, the three addressing modes; supply idd +
//   0.5 mA + 22 mA x lit fraction x contrast with display and charge pump on.
// - tft_spi (ILI9341 240x320): SPI, sleep out / display on, CASET / PASET / RAMWR with RGB565 pixels, MADCTL MV; LED pin:
//   backlight LED behind 10 ohm.
// - epaper (SSD1680 class): SPI, BUSY high during the hardware / software reset (2 ms / 10 ms) and a refresh (0x20,
//   t_refresh); RAM written with 0x24 is shown at each refresh; deep sleep (0x10).
import type { BscPart } from '../../types';
import { Dev, Edge, stG, type Ctx, type ParamSpec } from '../devices';
import { Base, Clamp, VT } from './mcu-pins';
import { stDrive, driveCurrents } from './ws2812';
import type { DevCtor } from './index';

const pnum = (sp: Record<string, any>, k: string, d: number) => { const v = sp[k]; return v === undefined || v === null || v === '' || !isFinite(Number(v)) ? d : Number(v); };
/** tables.rs: the pins of each variant */
const PINS: Record<string, string[]> = {
  hd44780: ['VSS', 'VDD', 'V0', 'RS', 'RW', 'E', 'D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'A', 'K'],
  oled_i2c: ['GND', 'VCC', 'SCL', 'SDA'],
  oled_spi: ['GND', 'VCC', 'D0', 'D1', 'RES', 'DC', 'CS'],
  tft_spi: ['VCC', 'GND', 'CS', 'RESET', 'DC', 'SDI', 'SCK', 'LED', 'SDO'],
  epaper: ['VCC', 'GND', 'DIN', 'CLK', 'CS', 'DC', 'RST', 'BUSY'],
};
const VARS = ['hd44780', 'oled_i2c', 'oled_spi', 'tft_spi', 'epaper'];
const NONE = -1;
const popcount = (x: number) => { let n = 0; while (x) { n += x & 1; x >>>= 1; } return n; };
/** i64::rem_euclid */
const remE = (a: number, m: number) => ((a % m) + m) % m;

/** output pin: a Norton drive between the supply and ground pins; en ramps the drive, od drives low only */
class Out {
  en = new Edge(0, 50e-9); val = false;
  constructor(public pin: number, public od: boolean, public rout: number) {}
  gw(t: number): [number, number] { return [this.en.value(t) / this.rout, this.od ? 0 : this.val ? 1 : 0]; }
  /** drive (en) at value val from time t; true = changed */
  set(t: number, dc: boolean, en: boolean, val: boolean): boolean {
    const e = en ? 1 : 0;
    if (!(e !== this.en.target || (en && val !== this.val))) return false;
    this.val = val;
    if (dc) this.en = new Edge(e, this.en.tr); else this.en.go(t, e);
    return true;
  }
}

// ---------------------------------------------------------------- HD44780
class Lcd {
  dd = new Uint8Array(80).fill(0x20); ac = 0; cg = false; inc = true; shiftW = false; on = false; cursor = false; dl8 = true; lines2 = false;
  dshift = 0; nib: number | null = null; rdLo = false; busyUntil = -1; lost = false;
  idx(a0: number) { if (this.lines2) { const a = a0 & 0x7f; return a >= 0x40 ? 40 + ((a - 0x40) % 40) : a % 40; } return (a0 & 0x7f) % 80; }
  stepAc(up: boolean) {
    const a = this.ac;
    if (this.lines2) this.ac = up ? (a === 0x27 ? 0x40 : a === 0x67 ? 0 : a + 1) : (a === 0x40 ? 0x27 : a === 0 ? 0x67 : a - 1);
    else this.ac = up ? (a === 0x4f ? 0 : a + 1) : (a === 0 ? 0x4f : a - 1);
    this.ac &= 0xff;
  }
  span() { return this.lines2 ? 40 : 80; }
  /** an instruction (rs false) or a data byte; returns the execution time */
  exec(rs: boolean, b: number): number {
    if (rs) {
      if (this.cg) this.ac = (this.ac + 1) & 0x3f;
      else {
        this.dd[this.idx(this.ac)] = b;
        this.stepAc(this.inc);
        if (this.shiftW) this.dshift = remE(this.dshift + (this.inc ? 1 : -1), this.span());
      }
      return 41e-6;
    }
    if (b & 0x80) { this.ac = b & 0x7f; this.cg = false; }
    else if (b & 0x40) { this.ac = b & 0x3f; this.cg = true; }
    else if (b & 0x20) { const dl8 = (b & 0x10) !== 0; if (this.dl8 !== dl8) this.nib = null; this.dl8 = dl8; this.lines2 = (b & 0x08) !== 0; }
    else if (b & 0x10) { const right = (b & 0x04) !== 0; if (b & 0x08) this.dshift = remE(this.dshift + (right ? -1 : 1), this.span()); else this.stepAc(right); }
    else if (b & 0x08) { this.on = (b & 0x04) !== 0; this.cursor = (b & 0x03) !== 0; }
    else if (b & 0x04) { this.inc = (b & 0x02) !== 0; this.shiftW = (b & 0x01) !== 0; }
    else if (b & 0x02) { this.ac = 0; this.cg = false; this.dshift = 0; return 1.52e-3; }
    else if (b & 0x01) { this.dd.fill(0x20); this.ac = 0; this.cg = false; this.inc = true; this.dshift = 0; return 1.52e-3; }
    return 37e-6;
  }
  /** visible character k (0..31: row 1 then row 2) */
  visible(k: number) {
    const r = Math.floor(k / 16), c = k % 16;
    if (this.lines2) return this.dd[r * 40 + remE(c + this.dshift, 40)];
    return r === 0 ? this.dd[remE(c + this.dshift, 80)] : 0x20;
  }
  /** the cursor's place on the glass (0..31) or -1 off screen / hidden */
  cursorAt() {
    if (!this.cursor || this.cg) return -1;
    const i = this.idx(this.ac);
    const [row, col] = this.lines2 ? [Math.floor(i / 40), remE(i % 40 - this.dshift, 40)] : [0, remE(i - this.dshift, 80)];
    return col < 16 ? row * 16 + col : -1;
  }
}

// ---------------------------------------------------------------- SSD1306
class Oled {
  ram = new Uint8Array(1024); on = false; cp = false; contrast = 0x7f; allOn = false; invert = false; mode = 2;
  col = 0; page = 0; c0 = 0; c1 = 127; p0 = 0; p1 = 7; cmd = 0; need = 0; args = [0, 0, 0, 0, 0, 0]; got = 0; bytes = 0;
  reset() { const ram = this.ram; Object.assign(this, new Oled()); this.ram = ram; }
  static nargs(c: number) { return [0x81, 0x8d, 0x20, 0xa8, 0xd3, 0xda, 0xd5, 0xd9, 0xdb].includes(c) ? 1 : [0x21, 0x22, 0xa3].includes(c) ? 2 : c === 0x29 || c === 0x2a ? 5 : c === 0x26 || c === 0x27 ? 6 : 0; }
  command(b: number) {
    if (this.need > 0) {
      this.args[this.got++] = b;
      this.need--;
      if (this.need === 0) {
        const a = this.args;
        if (this.cmd === 0x81) this.contrast = a[0];
        else if (this.cmd === 0x8d) this.cp = (a[0] & 0x04) !== 0;
        else if (this.cmd === 0x20) this.mode = a[0] & 3;
        else if (this.cmd === 0x21) { this.c0 = a[0] & 0x7f; this.c1 = a[1] & 0x7f; this.col = this.c0; }
        else if (this.cmd === 0x22) { this.p0 = a[0] & 7; this.p1 = a[1] & 7; this.page = this.p0; }
      }
      return;
    }
    const n = Oled.nargs(b);
    if (n > 0) { this.cmd = b; this.need = n; this.got = 0; return; }
    if (b === 0xae) this.on = false;
    else if (b === 0xaf) this.on = true;
    else if (b === 0xa4) this.allOn = false;
    else if (b === 0xa5) this.allOn = true;
    else if (b === 0xa6) this.invert = false;
    else if (b === 0xa7) this.invert = true;
    else if (b <= 0x0f) this.col = (this.col & 0xf0) | b;
    else if (b >= 0x10 && b <= 0x1f) this.col = ((b & 0x07) << 4) | (this.col & 0x0f);
    else if (b >= 0xb0 && b <= 0xb7) this.page = b & 7;
  }
  data(b: number) {
    this.bytes++;
    this.ram[(this.page & 7) * 128 + (this.col & 127)] = b;
    if (this.mode === 0) { if (this.col >= this.c1) { this.col = this.c0; this.page = this.page >= this.p1 ? this.p0 : this.page + 1; } else this.col++; }
    else if (this.mode === 1) { if (this.page >= this.p1) { this.page = this.p0; this.col = this.col >= this.c1 ? this.c0 : this.col + 1; } else this.page++; }
    else this.col = this.col >= 127 ? 0 : this.col + 1;
  }
  lit() {
    if (!(this.on && this.cp)) return 0;
    if (this.allOn) return 1;
    let ones = 0;
    for (const b of this.ram) ones += popcount(b);
    const f = ones / 8192;
    return this.invert ? 1 - f : f;
  }
  isup() { return this.on && this.cp ? 0.5e-3 + 22e-3 * this.lit() * this.contrast / 255 : 0; }
}

// ---------------------------------------------------------------- ILI9341
class Tft {
  fb = new Uint16Array(240 * 320); sum = [0, 0, 0]; sleep = true; on = false; cmd = 0; args = [0, 0, 0, 0]; got = 0; ramwr = false; mv = false;
  xs = 0; xe = 239; ys = 0; ye = 319; x = 0; y = 0; hi: number | null = null; pixels = 0;
  w() { return this.mv ? 320 : 240; }
  /** software / hardware reset: registers to defaults, the frame memory kept */
  reset() { this.sleep = true; this.on = false; this.cmd = 0; this.got = 0; this.ramwr = false; this.mv = false; this.hi = null; this.xs = 0; this.xe = 239; this.ys = 0; this.ye = 319; this.x = 0; this.y = 0; }
  command(b: number) {
    this.cmd = b; this.got = 0; this.ramwr = false; this.hi = null;
    if (b === 0x01) this.reset();
    else if (b === 0x10) this.sleep = true;
    else if (b === 0x11) this.sleep = false;
    else if (b === 0x28) this.on = false;
    else if (b === 0x29) this.on = true;
    else if (b === 0x2c) { this.ramwr = true; this.x = this.xs; this.y = this.ys; }
  }
  put(c: number) {
    const w = this.w(), h = this.mv ? 240 : 320, x = this.x, y = this.y;
    if (x < w && y < h) {
      const k = y * w + x, old = this.fb[k];
      const rgb = (v: number) => [(v >> 11) & 31, (v >> 5) & 63, v & 31];
      const o = rgb(old), n = rgb(c);
      for (let j = 0; j < 3; j++) this.sum[j] = this.sum[j] + n[j] - o[j];
      this.fb[k] = c;
    }
    this.pixels++;
    if (this.x >= this.xe) { this.x = this.xs; this.y = this.y >= this.ye ? this.ys : (this.y + 1) & 0xffff; }
    else this.x = (this.x + 1) & 0xffff;
  }
  data(b: number) {
    if (this.ramwr) { const h = this.hi; this.hi = null; if (h === null) this.hi = b; else this.put(((h << 8) | b) & 0xffff); return; }
    if (this.got < 4) this.args[this.got] = b;
    this.got = Math.min(this.got + 1, 255);
    const a = this.args;
    if (this.cmd === 0x2a && this.got === 4) { this.xs = (a[0] << 8) | a[1]; this.xe = (a[2] << 8) | a[3]; }
    else if (this.cmd === 0x2b && this.got === 4) { this.ys = (a[0] << 8) | a[1]; this.ye = (a[2] << 8) | a[3]; }
    else if (this.cmd === 0x36 && this.got === 1) this.mv = (a[0] & 0x20) !== 0;
  }
  mean(j: number) { return this.sum[j] / ([31, 63, 31][j] * (240 * 320)); }
}

// ---------------------------------------------------------------- e-paper
const EPD_BYTES = 16 * 250; // 122 (128) x 250 pixels, 1 bit each
class Epd {
  ram = new Uint8Array(EPD_BYTES).fill(0xff); black = 0; busyUntil = -1; sleep = false; cmd = 0; ptr = 0; refreshes = 0;
  constructor(public tRefresh: number) {}
  command(b: number, t: number) {
    this.cmd = b; this.ptr = 0;
    if (b === 0x12) { this.sleep = false; this.busyUntil = t + 10e-3; }
    else if (b === 0x20) {
      let zeros = 0;
      for (const x of this.ram) zeros += 8 - popcount(x);
      this.black = zeros / (EPD_BYTES * 8);
      this.refreshes++;
      this.busyUntil = t + this.tRefresh;
    }
  }
  data(b: number) {
    if (this.cmd === 0x24) { if (this.ptr < EPD_BYTES) this.ram[this.ptr] = b; this.ptr++; }
    else if (this.cmd === 0x10) this.sleep = (b & 0x03) !== 0;
  }
}

interface I2cT { started: boolean; nbits: number; sr: number; first: boolean; addressed: boolean; ackNext: boolean; inAck: boolean; expectCtrl: boolean; single: boolean; dc: boolean }
const i2cDefault = (): I2cT => ({ started: false, nbits: 0, sr: 0, first: false, addressed: false, ackNext: false, inAck: false, expectCtrl: false, single: false, dc: false });
type Ctl = { k: 'lcd'; c: Lcd } | { k: 'oled'; c: Oled } | { k: 'tft'; c: Tft } | { k: 'epd'; c: Epd };
interface Roles { rs: number; rw: number; e: number; d: number[]; v0: number; scl: number; sda: number; sck: number; mosi: number; cs: number; dc: number; res: number; busy: number }
type DiagOut = { code: string; message: string; fix: string; severity?: 'error' | 'warning'; time?: number };
const CH = Array.from({ length: 32 }, (_, k) => `c${k}`);

class Display extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; rust = true; perStep = true;
  v = 0;
  b!: Base;
  r!: Roles;
  ins: { pin: number; lv: boolean }[] = [];
  outs: Out[] = [];
  ctl!: Ctl;
  i2c = i2cDefault();
  spi = { nbits: 0, sr: 0 };
  /** the backlight LED (common.rs Led) and its pins; for the LED pin the 10 ohm to an internal node */
  bl: { led: Clamp; a: number; k: number } | null = null;
  blR: { l: number; g: number; r: number } | null = null;
  idd = 0; isupV = 0; run = true; addr = 0x3c; tAcc = 0;
  diags: DiagOut[] = [];
  ro: Record<string, number> | null = null;
  setup() {
    const p = this.part, sp = p.p ?? {};
    this.loadDiags = []; this.diags = [];
    const vname = p.variant ?? 'hd44780', v = VARS.indexOf(vname);
    if (v < 0) { this.loadDiags = [{ code: 'E_PARAM', message: `${this.id} (display) variant ${p.variant ?? ''} is unknown. Allowed values: ${VARS.join(', ')}.`, fix: `Set ${this.id} variant to one of ${VARS.join(', ')}.` }]; return; }
    this.v = v;
    // models_b.rs names_of: the variant's pins, numbers past the table
    const t = PINS[vname], names = this.n.map((_, k) => t[k] ?? String(k + 1));
    const pos = (s: string) => names.indexOf(s);
    const r: Roles = { rs: NONE, rw: NONE, e: NONE, d: new Array(8).fill(NONE), v0: NONE, scl: NONE, sda: NONE, sck: NONE, mosi: NONE, cs: NONE, dc: NONE, res: NONE, busy: NONE };
    if (v === 0) { r.rs = pos('RS'); r.rw = pos('RW'); r.e = pos('E'); r.v0 = pos('V0'); for (let k = 0; k < 8; k++) r.d[k] = pos(`D${k}`); }
    else if (v === 1) { r.scl = pos('SCL'); r.sda = pos('SDA'); }
    else if (v === 2) { r.sck = pos('D0'); r.mosi = pos('D1'); r.res = pos('RES'); r.dc = pos('DC'); r.cs = pos('CS'); }
    else if (v === 3) { r.cs = pos('CS'); r.res = pos('RESET'); r.dc = pos('DC'); r.mosi = pos('SDI'); r.sck = pos('SCK'); }
    else { r.mosi = pos('DIN'); r.sck = pos('CLK'); r.cs = pos('CS'); r.dc = pos('DC'); r.res = pos('RST'); r.busy = pos('BUSY'); }
    this.r = r;
    const blPins = ['A', 'K', 'LED'].map(pos).filter(k => k !== NONE);
    const noclamp = r.v0 !== NONE ? [...blPins, r.v0] : blPins;
    const b = new Base(this.n, names, noclamp);
    this.b = b;
    const vdd = b.vdd ?? 0, gnd = b.gnd ?? 0;
    this.ins = []; this.outs = [];
    if (v === 0) {
      for (const k of [r.rs, r.rw, r.e, ...r.d]) this.ins.push({ pin: k, lv: false });
      // datasheet pull-up MOS on DB0-DB7, RS, R/W (125 uA at 5 V)
      for (const k of [r.rs, r.rw, ...r.d]) b.pull(k, vdd, 40e3);
      b.pull(r.v0, vdd, 10e3);
      for (const k of r.d) this.outs.push(new Out(k, false, 300));
    } else if (v === 1) {
      this.ins.push({ pin: r.scl, lv: true }, { pin: r.sda, lv: true });
      const rp = pnum(sp, 'r_pull', 4.7e3);
      b.pull(r.scl, vdd, rp); b.pull(r.sda, vdd, rp);
      this.outs.push(new Out(r.sda, true, 50));
    } else {
      for (const k of [r.sck, r.mosi, r.cs, r.dc, r.res]) this.ins.push({ pin: k, lv: false });
      if (r.busy !== NONE) this.outs.push(new Out(r.busy, false, 100));
    }
    const vf = pnum(sp, 'vf_bl', 3.1), vte = 2 * VT, is = 20e-3 / Math.exp(vf / vte);
    const a = pos('A'), k = pos('K'), l = pos('LED');
    this.bl = null; this.blR = null; this.nInternal = 0;
    if (a !== NONE && k !== NONE) this.bl = { led: new Clamp(this.n[a], this.n[k], is, 2), a, k };
    else if (l !== NONE) { this.bl = { led: new Clamp(0, this.n[gnd], is, 2), a: l, k: gnd }; this.blR = { l, g: gnd, r: 10 }; this.nInternal = 1; }
    this.ctl = v === 0 ? { k: 'lcd', c: new Lcd() } : v <= 2 ? { k: 'oled', c: new Oled() } : v === 3 ? { k: 'tft', c: new Tft() } : { k: 'epd', c: new Epd(pnum(sp, 't_refresh', 2)) };
    this.idd = pnum(sp, 'idd', [1.5e-3, 0.4e-3, 0.4e-3, 6e-3, 0.1e-3][v]);
    // `as u8`: saturating, NaN 0
    const ad = pnum(sp, 'addr', 0x3c);
    this.addr = Number.isNaN(ad) ? 0 : Math.min(Math.max(Math.trunc(ad), 0), 255);
    this.run = true; this.tAcc = 0; this.i2c = i2cDefault(); this.spi = { nbits: 0, sr: 0 };
    this.isupV = this.supply();
    this.ro = null;
  }
  ok() { return !this.open && !this.loadDiags.length; }
  /** the backlight node behind the LED pin's 10 ohm */
  blNode() { return this.internal[0]; }
  vl(c: Ctx) { const v = this.b.vddV(c); return this.v === 0 ? v : Math.min(v, 3.3); }
  th(): [number, number] { return this.v === 0 ? [0.42, 0.2] : [0.6, 0.4]; }
  runNow(c: Ctx) { return this.vl(c) > (this.v === 0 ? 2.7 : 2.0); }
  level(c: Ctx, i: { pin: number; lv: boolean }) { const vl = this.vl(c), [up, dn] = this.th(), v = this.b.v(c, i.pin); return i.lv ? v > dn * vl : v > up * vl; }
  lv(pin: number) { return this.ins.find(i => i.pin === pin)?.lv ?? false; }
  supply() {
    if (!this.run) return 0;
    const c = this.ctl;
    const extra = c.k === 'lcd' ? 0 : c.k === 'oled' ? c.c.isup() : c.k === 'tft' ? (c.c.sleep ? -0.98 * this.idd : 0) : c.c.sleep ? -0.99 * this.idd : this.tAcc < c.c.busyUntil ? 8e-3 : 0;
    return this.idd + extra;
  }
  powerReset() {
    this.i2c = i2cDefault(); this.spi = { nbits: 0, sr: 0 };
    const c = this.ctl;
    if (c.k === 'lcd') c.c = new Lcd(); else if (c.k === 'oled') c.c.reset(); else if (c.k === 'tft') c.c.reset(); else c.c = new Epd(c.c.tRefresh);
  }
  byte(dc: boolean, b: number, t: number) {
    const c = this.ctl;
    if (c.k === 'oled' || c.k === 'tft') { if (dc) c.c.data(b); else c.c.command(b); }
    else if (c.k === 'epd') { if (dc) c.c.data(b); else c.c.command(b, t); }
  }
  /** an input's level at the previous point (just before the edge), with its hysteresis */
  prevBit(c: Ctx, pin: number) {
    const xp = c.xp!, at = (n: number) => (n > 0 ? xp[n - 1] : 0);
    const [up, dn] = this.th();
    const vs = this.b.vdd !== null && this.b.gnd !== null ? at(this.n[this.b.vdd]) - at(this.n[this.b.gnd]) : 0;
    const vl = this.v === 0 ? vs : Math.min(vs, 3.3);
    const v = at(this.n[pin]) - (this.b.gnd === null ? 0 : at(this.n[this.b.gnd]));
    return this.lv(pin) ? v > dn * vl : v > up * vl;
  }
  lcdEdge(c: Ctx, rise: boolean): boolean {
    const t = c.t, dc = !!c.dc, r = this.r;
    const rs = this.prevBit(c, r.rs), rw = this.prevBit(c, r.rw);
    let v = 0;
    for (let k = 0; k < 8; k++) if (this.prevBit(c, r.d[k])) v |= 1 << k;
    if (this.ctl.k !== 'lcd') return false;
    const l = this.ctl.c, busy = t < l.busyUntil;
    if (rw) {
      if (rise) {
        const full = rs ? l.dd[l.idx(l.ac)] : ((busy ? 1 : 0) << 7) | (l.ac & 0x7f);
        const w = l.dl8 ? full : l.rdLo ? ((full & 0x0f) << 4) & 0xff : full & 0xf0;
        let ch = false;
        for (let k = 0; k < 8; k++) if (this.outs[k].set(t, dc, l.dl8 || k >= 4, ((w >> k) & 1) === 1)) ch = true;
        return ch;
      }
      // E falling: release; a completed data read advances the address counter
      const done = l.dl8 || l.rdLo;
      if (!l.dl8) l.rdLo = !l.rdLo;
      if (done && rs && !busy) l.stepAc(l.inc);
      let ch = false;
      for (const o of this.outs) if (o.set(t, dc, false, false)) ch = true;
      return ch;
    }
    if (rise) return false;
    // write: latch on E falling
    let b: number | null;
    if (l.dl8) b = v;
    else if (l.nib === null) { l.nib = v & 0xf0; b = null; }
    else { b = l.nib | (v >> 4); l.nib = null; }
    l.rdLo = false;
    if (b !== null) {
      if (busy) {
        if (!l.lost) {
          l.lost = true;
          this.diags.push({ code: 'W_TIMING', message: `${this.id} (HD44780) received a ${rs ? 'data write' : 'command'} while busy. The LCD ignores it. Instructions take 37 µs, clear or home 1.52 ms.`, fix: `Wait for the busy flag or delay longer between writes to ${this.id}.`, severity: 'warning', time: t });
        }
      } else l.busyUntil = t + l.exec(rs, b);
    }
    return true;
  }
  i2cEdge(c: Ctx, sclCh: boolean, sdaCh: boolean): boolean {
    const scl = this.lv(this.r.scl), sda = this.lv(this.r.sda), t = c.t, dc = !!c.dc;
    let ch = false;
    if (!sclCh && sdaCh && scl) {
      // START (SDA falls) / STOP (SDA rises) while SCL is high
      if (!sda) this.i2c = { ...i2cDefault(), started: true, first: true };
      else {
        this.i2c = i2cDefault();
        if (this.outs[0].set(t, dc, false, false)) ch = true;
        const isup = this.supply();
        if (Math.abs(isup - this.isupV) > 1e-6) { this.isupV = isup; ch = true; }
      }
      return ch;
    }
    if (!sclCh || !this.i2c.started) return false;
    const s = this.i2c;
    if (scl) {
      if (s.inAck) return false;
      s.sr = ((s.sr << 1) | (sda ? 1 : 0)) & 0xff;
      s.nbits++;
      if (s.nbits === 8) {
        const b = s.sr;
        if (s.first) { s.first = false; s.addressed = b >> 1 === this.addr && (b & 1) === 0; s.expectCtrl = true; s.ackNext = s.addressed; }
        else if (s.addressed) {
          s.ackNext = true;
          if (s.expectCtrl) { s.single = (b & 0x80) !== 0; s.dc = (b & 0x40) !== 0; s.expectCtrl = false; }
          else { const d = s.dc; if (s.single) s.expectCtrl = true; this.byte(d, b, t); }
        }
      }
      return false;
    }
    if (s.inAck) { s.inAck = false; s.nbits = 0; s.sr = 0; return this.outs[0].set(t, dc, false, false); }
    if (s.nbits === 8) { s.inAck = true; const ack = s.ackNext; s.ackNext = false; return this.outs[0].set(t, dc, ack, false); }
    return false;
  }
  spiEdge(c: Ctx, changed: boolean[]): boolean {
    // roles in ins: sck, mosi, cs, dc, res
    const t = c.t, [sck, mosi, cs, dc, res] = this.ins.map(i => i.lv);
    let ch = false;
    const hasRes = this.r.res !== NONE;
    if (hasRes && changed[4]) {
      if (!res) this.powerReset();
      else if (this.ctl.k === 'epd') this.ctl.c.busyUntil = t + 2e-3;
      ch = true;
    }
    if (hasRes && !res) return ch;
    if (changed[2] && cs) {
      this.spi = { nbits: 0, sr: 0 };
      const isup = this.supply();
      if (Math.abs(isup - this.isupV) > 1e-6) { this.isupV = isup; ch = true; }
    }
    if (changed[0] && sck && !cs) {
      const s = this.spi;
      s.sr = ((s.sr << 1) | (mosi ? 1 : 0)) & 0xff;
      s.nbits++;
      if (s.nbits === 8) { const b = s.sr; s.nbits = 0; s.sr = 0; this.byte(dc, b, t); }
    }
    return ch;
  }
  // -------------------------------------------------------------- the device
  stampA(c: Ctx) {
    if (!this.ok()) return;
    this.b.stampLin(c);
    const s = this.n[this.b.vdd ?? 0], g = this.n[this.b.gnd ?? 0];
    for (const o of this.outs) { const [gg, w] = o.gw(c.t); if (gg > 0) stDrive(c, this.n[o.pin], s, g, gg, w); }
    if (this.blR) stG(c, this.n[this.blR.l], this.blNode(), 1 / this.blR.r);
  }
  limitLoad(c: Ctx) {
    if (!this.ok()) return false;
    if (this.blR && this.bl) this.bl.led.a = this.blNode();
    let l = this.b.limit(c);
    if (this.bl && this.bl.led.limit(c)) l = true;
    return l;
  }
  stampNL(c: Ctx) { if (!this.ok()) return; this.b.stampNL(c, this.isupV); if (this.bl) this.bl.led.stamp(c); }
  converged(c: Ctx) { return this.ok() ? this.b.converged(c) && (!this.bl || this.bl.led.converged(c)) : true; }
  event(c: Ctx) { if (c.dc || !this.ok()) return false; return this.runNow(c) !== this.run || (this.run && this.ins.some(i => i.pin !== NONE && this.level(c, i) !== i.lv)); }
  accept(c: Ctx) {
    if (!this.ok()) return;
    const t = c.t, dc = !!c.dc;
    this.tAcc = t;
    if (this.blR && this.bl) this.bl.led.a = this.blNode();
    let ch = false;
    const run = this.runNow(c);
    if (run !== this.run) {
      this.run = run;
      if (run) {
        this.powerReset();
        // internal reset after power-up: busy for 10 ms
        if (!dc && this.ctl.k === 'lcd') this.ctl.c.busyUntil = t + 10e-3;
      } else for (const o of this.outs) o.set(t, dc, false, false);
      ch = true;
    }
    const changed = new Array(11).fill(false);
    this.ins.forEach((i, k) => { if (i.pin === NONE) return; const l = this.level(c, i); if (l !== i.lv) { changed[k] = true; i.lv = l; } });
    if (this.run && !dc) {
      if (this.v === 0) {
        // ins: rs, rw, e, d0..d7
        if (changed[2]) { if (this.lcdEdge(c, this.ins[2].lv)) ch = true; }
        else if (changed[1] && !this.ins[1].lv) for (const o of this.outs) if (o.set(t, false, false, false)) ch = true;
      } else if (this.v === 1) { if (this.i2cEdge(c, changed[0], changed[1])) ch = true; }
      else if (this.spiEdge(c, changed)) ch = true;
    }
    if (this.ctl.k === 'epd' && this.outs.length) {
      const busy = this.run && t < this.ctl.c.busyUntil - 1e-12;
      if (this.outs[0].set(t, dc, this.run, busy)) ch = true;
    }
    const isup = this.supply();
    if (this.ctl.k !== 'oled' && Math.abs(isup - this.isupV) > 1e-9) { this.isupV = isup; ch = true; }
    if (dc) this.isupV = isup;
    if (ch) this.changed = true;
    // models_b_display.rs pin_currents and readouts at the accepted point
    const out = this.pinI;
    out.fill(0);
    this.b.pinCurrents(c, this.isupV, out);
    const s = this.b.vdd, g = this.b.gnd;
    for (const o of this.outs) {
      const [gg, w] = o.gw(this.tAcc);
      if (gg > 0) { const [i, ih, il] = driveCurrents(c, this.n[o.pin], this.n[s ?? 0], this.n[g ?? 0], gg, w); out[o.pin] += i; if (s !== null) out[s] += ih; if (g !== null) out[g] += il; }
    }
    let ibl = 0;
    if (this.bl) { ibl = this.bl.led.current(c); out[this.bl.a] += ibl; out[this.bl.k] -= ibl; }
    this.ro = this.readouts(c, ibl);
  }
  readouts(c: Ctx, ibl: number): Record<string, number> {
    const e: Record<string, number> = {}, bl = this.bl ? Math.min(Math.max(ibl / 20e-3, 0), 1) : 0, k = this.ctl;
    if (k.k === 'lcd') {
      const l = k.c, vlcd = this.b.vddV(c) - this.b.v(c, this.r.v0);
      e.on = this.run && l.on ? 1 : 0; e.contrast = Math.min(Math.max((vlcd - 2.5) / 1.5, 0), 1); e.backlight = bl; e.busy = this.tAcc < l.busyUntil ? 1 : 0; e.cursor = l.cursorAt();
      CH.forEach((n, j) => { e[n] = l.visible(j); });
    } else if (k.k === 'oled') { const o = k.c; e.on = this.run && o.on && o.cp ? 1 : 0; e.lit = o.lit(); e.contrast = o.contrast / 255; e.bytes = o.bytes; }
    else if (k.k === 'tft') { const f = k.c; e.on = this.run && f.on && !f.sleep ? 1 : 0; e.r = f.mean(0); e.g = f.mean(1); e.b = f.mean(2); e.pixels = f.pixels; e.backlight = bl; }
    else { const p = k.c; e.busy = this.run && this.tAcc < p.busyUntil ? 1 : 0; e.black = p.black; e.refreshes = p.refreshes; e.sleep = p.sleep ? 1 : 0; }
    e.idd = this.b.isup(c, this.isupV);
    return e;
  }
  nextBreakpoint(t: number) {
    if (!this.ok()) return Infinity;
    let b = Infinity;
    for (const o of this.outs) b = Math.min(b, o.en.nextBreakpoint(t));
    if (this.ctl.k === 'epd' && this.ctl.c.busyUntil > t) b = Math.min(b, this.ctl.c.busyUntil);
    return b;
  }
  extra() { return this.ok() ? this.ro : null; }
  /** models_b_display.rs digital: the e-paper's BUSY output */
  digital(out: [string, number, number][]) { if (this.ok() && this.ctl.k === 'epd' && this.outs.length) out.push(['BUSY', 1, this.outs[0].val ? 1 : 0]); }
  takeDiags() { const d = this.diags; this.diags = []; return d; }
  /** the frame memory and controller state (the panel the Inspector would draw) */
  framebuffer(): Uint8Array | Uint16Array | null { const k = this.ctl; return k.k === 'oled' ? k.c.ram : k.k === 'tft' ? k.c.fb : k.k === 'epd' ? k.c.ram : k.k === 'lcd' ? k.c.dd : null; }
}

export const DEVICES: Record<string, DevCtor> = { display: Display };
export const DISCRETE: string[] = ['display'];
/** models_b.rs dc_info (ic placeholder_dc): every pin has its 1 GOhm leak to ground */
export function dcGroups(part: BscPart): number[][] | null {
  if (part.type !== 'display') return null;
  return [[...part.pins.map((_, k) => k), -1]];
}
