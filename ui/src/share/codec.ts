// Share-link codec: a circuit (the .bsc JSON) <-> a short text that fits in a URL fragment (#c=...).
// Nothing here touches the page or a server. The text is
//     base64url( crc32(json) [4 bytes, big endian]  +  deflate-raw(json) )          the usual form
//     "~" + base64url( crc32(json) + json )                                          when this browser cannot compress
// The CRC makes a link that was cut or edited by a chat app fail with a clear message instead of opening a changed circuit.
// Decoding needs no browser support at all: when DecompressionStream('deflate-raw') is missing, a small inflate below runs.
// Plain TypeScript with no imports so the node tests load it as it is.

export class ShareError extends Error {
  constructor(message: string) { super(message); this.name = 'ShareError'; }
}

// ---------- bytes ----------
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export function toB64Url(b: Uint8Array): string {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < b.length; i += CH) s += String.fromCharCode(...b.subarray(i, i + CH));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromB64Url(t: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(t)) throw new ShareError('The link has characters that are not part of a BetterSPICE share link. It was probably changed or cut when it was copied.');
  const pad = t.length % 4 === 0 ? '' : '='.repeat(4 - (t.length % 4));
  if (t.length % 4 === 1) throw new ShareError('The link ends in the middle of a character. It was probably cut when it was copied.');
  const s = atob(t.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

let crcTable: Uint32Array | null = null;
export function crc32(b: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---------- deflate-raw ----------
/** The most a link may unpack to. A real circuit is under a few MB; a link made to swell (a "zip bomb") stops here. */
export const MAX_UNPACKED = 32 * 1024 * 1024;
const TOO_BIG = 'The link unpacks to more than 32 MB, which is too much for a circuit. It was probably not made by BetterSPICE.';

async function pump(stream: { writable: WritableStream<Uint8Array>; readable: ReadableStream<Uint8Array> }, data: Uint8Array, limit = Infinity): Promise<Uint8Array> {
  const w = stream.writable.getWriter();
  // the read below reports a failure: these promises would only repeat it as an unhandled rejection
  w.write(data).catch(() => {});
  w.close().catch(() => {});
  const r = stream.readable.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    n += value.length;
    if (n > limit) { r.cancel().catch(() => {}); throw new ShareError(TOO_BIG); }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const g = globalThis as unknown as { CompressionStream?: new (f: string) => never; DecompressionStream?: new (f: string) => never };

let rawOk: { c: boolean; d: boolean } | null = null;
function support() {
  if (rawOk) return rawOk;
  const test = (k: 'CompressionStream' | 'DecompressionStream') => { try { return !!g[k] && !!new g[k]!('deflate-raw'); } catch { return false; } };
  return (rawOk = { c: test('CompressionStream'), d: test('DecompressionStream') });
}
/** Test hook: act as a browser without the streams API. */
export function forceNoStreams(on: boolean) { rawOk = on ? { c: false, d: false } : null; }

export async function deflateRaw(b: Uint8Array): Promise<Uint8Array | null> {
  if (!support().c) return null;
  return pump(new g.CompressionStream!('deflate-raw'), b);
}
export async function inflateRawAuto(b: Uint8Array): Promise<Uint8Array> {
  if (support().d) {
    try { return await pump(new g.DecompressionStream!('deflate-raw'), b, MAX_UNPACKED); }
    catch (e) { if (e instanceof ShareError) throw e; throw new ShareError('The link is damaged: its data does not unpack. It was probably cut or changed when it was copied.'); }
  }
  try { return inflateRaw(b, MAX_UNPACKED); }
  catch (e) { if (e instanceof ShareError) throw e; throw new ShareError('The link is damaged: its data does not unpack. It was probably cut or changed when it was copied.'); }
}

// A small inflate (RFC 1951) after zlib's "puff": the fallback for browsers without DecompressionStream('deflate-raw').
const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CLORD = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
interface Huff { count: Uint16Array; symbol: Uint16Array }
function huff(lengths: ArrayLike<number>, n: number): Huff {
  const count = new Uint16Array(16), symbol = new Uint16Array(n), offs = new Uint16Array(16);
  for (let i = 0; i < n; i++) count[lengths[i]]++;
  for (let l = 1; l < 15; l++) offs[l + 1] = offs[l] + count[l];
  for (let i = 0; i < n; i++) if (lengths[i]) symbol[offs[lengths[i]]++] = i;
  return { count, symbol };
}
let FIXED: [Huff, Huff] | null = null;
export function inflateRaw(src: Uint8Array, limit = Infinity): Uint8Array {
  let pos = 0, bitbuf = 0, bitcnt = 0;
  let out = new Uint8Array(Math.max(1024, src.length * 4)), n = 0;
  const bits = (need: number): number => {
    while (bitcnt < need) { if (pos >= src.length) throw new Error('truncated'); bitbuf |= src[pos++] << bitcnt; bitcnt += 8; }
    const v = bitbuf & ((1 << need) - 1);
    bitbuf >>>= need; bitcnt -= need;
    return v;
  };
  const sym = (h: Huff): number => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len <= 15; len++) {
      code |= bits(1);
      const c = h.count[len];
      if (code - c < first) return h.symbol[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw new Error('bad code');
  };
  const room = (k: number) => { if (n + k > limit) throw new ShareError(TOO_BIG); if (n + k > out.length) { const o = new Uint8Array(Math.max(out.length * 2, n + k)); o.set(out.subarray(0, n)); out = o; } };
  let last = 0;
  do {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitbuf = 0; bitcnt = 0;
      if (pos + 4 > src.length) throw new Error('truncated');
      const len = src[pos] | (src[pos + 1] << 8), nlen = src[pos + 2] | (src[pos + 3] << 8);
      if ((len ^ 0xffff) !== nlen) throw new Error('bad stored block');
      pos += 4;
      if (pos + len > src.length) throw new Error('truncated');
      room(len); out.set(src.subarray(pos, pos + len), n); n += len; pos += len;
    } else if (type === 1 || type === 2) {
      let lit: Huff, dist: Huff;
      if (type === 1) {
        if (!FIXED) {
          const l = new Uint8Array(288);
          l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280, 288);
          FIXED = [huff(l, 288), huff(new Uint8Array(30).fill(5), 30)];
        }
        [lit, dist] = FIXED;
      } else {
        const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4;
        if (nl > 286 || nd > 30) throw new Error('bad counts');
        const cl = new Uint8Array(19);
        for (let i = 0; i < nc; i++) cl[CLORD[i]] = bits(3);
        const ch = huff(cl, 19);
        const lens = new Uint8Array(nl + nd);
        for (let i = 0; i < nl + nd;) {
          const s = sym(ch);
          if (s < 16) lens[i++] = s;
          else {
            let prev = 0, rep: number;
            if (s === 16) { if (i === 0) throw new Error('bad repeat'); prev = lens[i - 1]; rep = 3 + bits(2); }
            else if (s === 17) rep = 3 + bits(3);
            else rep = 11 + bits(7);
            if (i + rep > nl + nd) throw new Error('bad repeat');
            while (rep--) lens[i++] = prev;
          }
        }
        lit = huff(lens.subarray(0, nl), nl);
        dist = huff(lens.subarray(nl), nd);
      }
      for (;;) {
        const s = sym(lit);
        if (s < 256) { room(1); out[n++] = s; }
        else if (s === 256) break;
        else {
          const k = s - 257;
          if (k >= 29) throw new Error('bad length');
          const len = LBASE[k] + bits(LEXT[k]);
          const d = sym(dist);
          if (d >= 30) throw new Error('bad distance');
          const off = DBASE[d] + bits(DEXT[d]);
          if (off > n) throw new Error('distance too far');
          room(len);
          for (let i = 0; i < len; i++) { out[n] = out[n - off]; n++; }
        }
      }
    } else throw new Error('bad block');
  } while (!last);
  return out.slice(0, n);
}

// ---------- the share text ----------
const u32 = (v: number) => new Uint8Array([v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);

/** The text after `#c=` for a circuit. `compress: false` (or a browser without CompressionStream) gives the plain form. */
export async function encodeDoc(doc: unknown, opts: { compress?: boolean } = {}): Promise<string> {
  const json = enc.encode(JSON.stringify(doc));
  const crc = u32(crc32(json));
  const packed = opts.compress === false ? null : await deflateRaw(json);
  const body = packed ?? json;
  const out = new Uint8Array(4 + body.length);
  out.set(crc, 0); out.set(body, 4);
  return (packed ? '' : '~') + toB64Url(out);
}

/** The circuit in the text after `#c=`. Throws ShareError with a message a person can act on. */
export async function decodeDoc(text: string): Promise<unknown> {
  const t = text.trim();
  if (!t) throw new ShareError('The link has no circuit in it. Ask for the link again, or open a .bsc file in the full app.');
  const plain = t.startsWith('~');
  const raw = fromB64Url(plain ? t.slice(1) : t);
  if (raw.length < 5) throw new ShareError('The link is too short to hold a circuit. It was probably cut when it was copied.');
  const want = ((raw[0] << 24) | (raw[1] << 16) | (raw[2] << 8) | raw[3]) >>> 0;
  const body = raw.subarray(4);
  const json = plain ? body : await inflateRawAuto(body);
  if (crc32(json) !== want) throw new ShareError('The link is damaged: its checksum does not match. It was probably cut or changed when it was copied.');
  let s: string;
  try { s = dec.decode(json); } catch { throw new ShareError('The link is damaged: its text is not valid.'); }
  let doc: unknown;
  try { doc = JSON.parse(s); } catch { throw new ShareError('The link holds data that is not a circuit.'); }
  return checkDoc(doc);
}

/** A parsed circuit is at least an object with the .bsc fields. */
export function checkDoc(d: unknown): unknown {
  const o = d as { bsc?: unknown; parts?: unknown; wires?: unknown } | null;
  if (!o || typeof o !== 'object' || Array.isArray(o) || o.bsc !== 1 || !Array.isArray(o.parts) || !Array.isArray(o.wires))
    throw new ShareError('The link does not hold a BetterSPICE circuit (a .bsc file has "bsc": 1, parts and wires).');
  return o;
}

// ---------- links ----------
export type Fragment = { kind: 'c'; payload: string } | { kind: 'u'; url: string } | null;
/** What a page's location.hash asks for: `#c=<circuit>` or `#u=<address of a .bsc file>`. */
export function parseFragment(hash: string): Fragment {
  const h = hash.replace(/^#/, '');
  const m = /^([cu])=(.*)$/s.exec(h);
  if (!m) return null;
  if (m[1] === 'c') return { kind: 'c', payload: m[2] };
  try { return { kind: 'u', url: decodeURIComponent(m[2]) }; } catch { return { kind: 'u', url: m[2] }; }
}

/** What a person typed as the viewer's address, made into a web address: "example.org/view" is not a link anywhere
 *  (a chat app does not make it clickable and a page reads it as a folder), so it gets https://, or http:// for a
 *  machine of the local network or this one. An address that already has a scheme is kept. */
export function normalizeViewerUrl(text: string): string {
  const t = text.trim();
  if (!t || /^[a-z][a-z0-9+.-]*:\/\//i.test(t)) return t;
  const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+)(?=[:/?#]|$)/i.test(t);
  return (local ? 'http://' : 'https://') + t.replace(/^\/+/, '');
}

/** `base` + `#c=` + payload. A fragment already on `base` is dropped. */
export function linkFor(base: string, payload: string): string {
  return base.replace(/#.*$/, '') + '#c=' + payload;
}

/** How far a link travels: a short link survives chat apps and forum posts, a long one still opens when pasted into the
 *  address bar of a browser, an over-long one should become a file. The limits are in characters of the whole link. */
export const LINK_SHORT = 2000;
export const LINK_MAX = 60000;
export type LinkSize = 'short' | 'long' | 'toobig';
export function linkSize(len: number): LinkSize { return len <= LINK_SHORT ? 'short' : len <= LINK_MAX ? 'long' : 'toobig'; }
