// The Analysis plot's traces drawn with WebGL2, the data kept on the graphics card between frames. Canvas2D (WaveView's
// paintOne) stays the way of drawing them whenever this cannot: no WebGL2, a software renderer, a reference trace,
// values that are not finite, a vertical zoom deeper than float32 resolves, more data than the memory budget, or the
// user's choice (View > Plot drawing). The picture is the one Canvas2D draws:
// - zoomed out, one bar per pixel column covering what the line through the samples covers in it: its value at both
//   column edges and every sample inside, found with the same min/max pyramid walk as waveDraw.ts `bands` (the pyramid
//   levels are decimate.ts `pyramid`, uploaded as they are), at least `minH` high, centred on the range;
// - zoomed in, the polyline through the samples, 1.5 px wide, with miter joins (limit 10, else bevel) and butt ends,
//   as Canvas2D strokes it.
// Coverage is computed per pixel from the exact geometry (area of the pixel inside the bar or the line's edges), so the
// edges are anti-aliased as Canvas2D's are. Display only: nothing here feeds a number shown to the user.
//
// Precision: values are stored as float32 offsets from a per-trace centre `c` (f64), the y transform is applied as
// (s + (c - y0)) * k, and the x positions are computed in f64 on the CPU (shared by all traces). A vertical zoom that
// float32 cannot resolve to 1/50 px falls back to Canvas2D for that frame.
import { signal } from '@preact/signals';
import { register } from '@/shell/commands';
import { pyramid } from './decimate';

type Arr = ArrayLike<number>;
export type PlotDrawing = 'auto' | 'gpu' | 'cpu';
const STORE_KEY = 'bs.plotDrawing';

function stored(): PlotDrawing {
  try { const v = localStorage.getItem(STORE_KEY); return v === 'gpu' || v === 'cpu' ? v : 'auto'; } catch { return 'auto'; }
}
/** The user's choice (View > Plot drawing): automatic (graphics card when it is a real one), always the graphics card,
 *  or always the processor (Canvas2D). */
export const plotDrawing = signal<PlotDrawing>(stored());
/** How the last plot frame was drawn and why (diagnostics and the headless checks): "gpu: <renderer>" or "cpu: <reason>". */
export const plotGlStatus = signal('');

function urlMode(): PlotDrawing | null {
  if (typeof location === 'undefined') return null;
  if (/[?&](plotgl|gl)=0/.test(location.search)) return 'cpu';
  if (/[?&]plotgl=1/.test(location.search)) return 'gpu';
  return null;
}
/** The mode in force: a URL switch (?plotgl=0 / 1, the editor's ?gl=0) wins over the menu. */
export const plotMode = (): PlotDrawing => urlMode() ?? plotDrawing.value;
/** Say why a frame is drawn by the processor when this module is not even asked (the menu or a URL switch chose it). */
export const noteCpu = (why: string) => { plotGlStatus.value = 'cpu: ' + why; };

export function setPlotDrawing(m: PlotDrawing) {
  plotDrawing.value = m;
  try { localStorage.setItem(STORE_KEY, m); } catch { /* private mode */ }
  // the context is made again: "graphics card" accepts a renderer that "automatic" refuses
  dropContext();
}

if (typeof window !== 'undefined') {
  const item = (id: PlotDrawing, label: string, menu: string) => register('view.plotDrawing.' + id, label, undefined, () => setPlotDrawing(id), 'View/Plot drawing/' + menu, { group: 3.5, checked: () => plotDrawing.value === id });
  item('auto', 'Plot drawing: automatic (the graphics card when it is a hardware one, else the processor)', 'Automatic');
  item('gpu', 'Plot drawing: graphics card (WebGL2)', 'Graphics card');
  item('cpu', 'Plot drawing: processor (compatible, slower with many traces)', 'Processor');
}

// ---------- shaders ----------
const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DArray; precision highp isampler2D;
`;
// values: float32 (v - c), TW texels a row, one layer per trace; pyramid levels concatenated the same way, (min, max)
const DATA = `
uniform sampler2DArray uVal; uniform sampler2DArray uPyr; uniform sampler2D uInfo;
uniform int uTB; uniform int uLevels; uniform int uOff[16];
float val(int layer, int i) { return texelFetch(uVal, ivec3(i & ((1 << uTB) - 1), i >> uTB, layer), 0).r; }
vec2 pyr(int layer, int lv, int k) { int i = uOff[lv] + k; return texelFetch(uPyr, ivec3(i & ((1 << uTB) - 1), i >> uTB, layer), 0).rg; }
`;
const FULL_VS = `${HEAD}
void main() { vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); gl_Position = vec4(p, 0.0, 1.0); }`;
// one texel per (column, trace): the lowest and highest value the line reaches in the column (bands() in waveDraw.ts)
const REDUCE_FS = `${HEAD}${DATA}
uniform isampler2D uEdgeI; uniform sampler2D uEdgeF;
out vec4 o;
void take(float y, inout float l, inout float h) { l = min(l, y); h = max(h, y); }
void edge(int layer, int e, inout float l, inout float h) {
  vec4 f = texelFetch(uEdgeF, ivec2(e, 0), 0);
  if (f.y == 0.0) return;
  int s = texelFetch(uEdgeI, ivec2(e, 0), 0).g;
  if (f.y == 2.0) { take(val(layer, s), l, h); return; }
  float a = val(layer, s), b = val(layer, s + 1);
  take(a + (b - a) * f.x, l, h);
}
void main() {
  int c = int(gl_FragCoord.x), t = int(gl_FragCoord.y);
  int layer = int(texelFetch(uInfo, ivec2(t, 1), 0).w);
  float l = 3.0e38, h = -3.0e38;
  if (texelFetch(uEdgeF, ivec2(c, 0), 0).z > 0.5) {
    edge(layer, c, l, h); edge(layer, c + 1, l, h);
    int a = texelFetch(uEdgeI, ivec2(c, 0), 0).r, b = texelFetch(uEdgeI, ivec2(c + 1, 0), 0).r;
    if (b - a > 0) {
      if (b - a < 64 || uLevels == 0) { for (int i = a; i < b; i++) take(val(layer, i), l, h); }
      else {
        int i = a, j = b, lv = -1;
        for (int g = 0; g < 24; g++) {
          if (lv < 0) {
            for (; i < j && (i & 7) != 0; i++) take(val(layer, i), l, h);
            for (; i < j && (j & 7) != 0; ) { j--; take(val(layer, j), l, h); }
          } else {
            if (lv == uLevels - 1) { for (int k = i; k < j; k++) { vec2 m = pyr(layer, lv, k); l = min(l, m.x); h = max(h, m.y); } break; }
            for (; i < j && (i & 7) != 0; i++) { vec2 m = pyr(layer, lv, i); l = min(l, m.x); h = max(h, m.y); }
            for (; i < j && (j & 7) != 0; ) { j--; vec2 m = pyr(layer, lv, j); l = min(l, m.x); h = max(h, m.y); }
          }
          if (i >= j) break;
          i >>= 3; j >>= 3; lv++;
        }
      }
    }
  }
  o = vec4(l, h, 0.0, 1.0);
}`;
const COMMON_OUT = `
uniform vec2 uSize; uniform float uDpr; uniform int uTBase;
flat out vec4 vColor;
vec4 clipPos(vec2 p) { return vec4(p.x / uSize.x * 2.0 - 1.0, 1.0 - p.y / uSize.y * 2.0, 0.0, 1.0); }
`;
const BARS_VS = `${HEAD}${DATA}${COMMON_OUT}
uniform sampler2D uCol; uniform int uW; uniform float uLeft; uniform float uMinH;
flat out vec4 vRect;
void main() {
  int tt = gl_InstanceID / uW, c = gl_InstanceID - tt * uW, t = uTBase + tt;
  vec2 lh = texelFetch(uCol, ivec2(c, t), 0).rg;
  vec4 info = texelFetch(uInfo, ivec2(t, 1), 0);
  vColor = texelFetch(uInfo, ivec2(t, 0), 0);
  if (!(lh.x <= lh.y)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vRect = vec4(0.0); return; }
  float y0 = info.z - (lh.y + info.x) * info.y, y1 = info.z - (lh.x + info.x) * info.y;
  float mid = (y0 + y1) * 0.5, hh = max(uMinH, y1 - y0) * 0.5;
  vec4 r = vec4(uLeft + float(c), mid - hh, uLeft + float(c) + 1.0, mid + hh) * uDpr;
  vRect = r;
  int v = gl_VertexID;
  vec2 k = vec2((v == 1 || v == 4 || v == 5) ? 1.0 : 0.0, (v == 2 || v == 3 || v == 5) ? 1.0 : 0.0);
  gl_Position = clipPos(mix(r.xy - 1.0, r.zw + 1.0, k));
}`;
const BARS_FS = `${HEAD}
uniform vec4 uClip; uniform float uH;
flat in vec4 vColor; flat in vec4 vRect;
out vec4 o;
float cov(float lo, float hi, float p) { return clamp(min(hi, p + 0.5) - max(lo, p - 0.5), 0.0, 1.0); }
void main() {
  vec2 p = vec2(gl_FragCoord.x, uH - gl_FragCoord.y);
  float a = cov(vRect.x, vRect.z, p.x) * cov(vRect.y, vRect.w, p.y) * cov(uClip.x, uClip.z, p.x) * cov(uClip.y, uClip.w, p.y);
  if (a <= 0.0) discard;
  a *= vColor.a;
  o = vec4(vColor.rgb * a, a);
}`;
// one instance per segment of the visible polyline: its body (6 vertices) and the join at its end (9 vertices)
const LINE_VS = `${HEAD}${DATA}${COMMON_OUT}
uniform sampler2D uLx; uniform int uSegs; uniform int uK0; uniform float uHw; uniform float uMiter;
flat out vec3 vL0; flat out vec3 vL1; flat out vec3 vL2; flat out vec3 vL3;
float lx(int k) { return texelFetch(uLx, ivec2(k & ((1 << uTB) - 1), k >> uTB), 0).r; }
vec2 pt(int layer, vec4 info, int k) { return vec2(lx(k), info.z - (val(layer, uK0 + k) + info.x) * info.y) * uDpr; }
vec2 perp(vec2 d) { return vec2(-d.y, d.x); }
const vec3 NONE = vec3(0.0, 0.0, 1.0e6);
void hide() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vL0 = NONE; vL1 = NONE; vL2 = NONE; vL3 = NONE; }
vec3 hp(vec2 n, vec2 at) { return vec3(n, dot(n, at)); }
void main() {
  int tt = gl_InstanceID / uSegs, k = gl_InstanceID - tt * uSegs, t = uTBase + tt;
  vec4 info = texelFetch(uInfo, ivec2(t, 1), 0);
  int layer = int(info.w);
  vColor = texelFetch(uInfo, ivec2(t, 0), 0);
  vec2 p0 = pt(layer, info, k), p1 = pt(layer, info, k + 1);
  vec2 d = p1 - p0; float len = length(d);
  if (!(len > 1e-6)) { hide(); return; }
  d /= len;
  vec2 n = perp(d);
  int v = gl_VertexID;
  vL0 = vec3(n, dot(n, p0) + uHw); vL1 = vec3(-n, dot(-n, p0) + uHw); vL2 = NONE; vL3 = NONE;
  if (v < 6) {
    bool first = k == 0, last = k == uSegs - 1;
    if (first) vL2 = hp(-d, p0);
    if (last) vL3 = hp(d, p1);
    vec2 a = p0 - d * (first ? 1.0 : 0.0), b = p1 + d * (last ? 1.0 : 0.0);
    float u = (v == 1 || v == 4 || v == 5) ? 1.0 : 0.0, s = (v == 2 || v == 3 || v == 5) ? 1.0 : -1.0;
    gl_Position = clipPos(mix(a, b, u) + n * s * (uHw + 1.0));
    return;
  }
  // the join at p1 with the next segment (none at the end of the line)
  if (k + 1 >= uSegs) { hide(); return; }
  vec2 p2 = pt(layer, info, k + 2);
  vec2 d2 = p2 - p1; float l2 = length(d2);
  if (!(l2 > 1e-6)) { hide(); return; }
  d2 /= l2;
  float cr = d.x * d2.y - d.y * d2.x;
  if (abs(cr) < 1e-7 && dot(d, d2) > 0.0) { hide(); return; }
  float sg = cr > 0.0 ? -1.0 : 1.0;
  vec2 n1 = n * sg, n2 = perp(d2) * sg;
  vec2 A = p1 + n1 * uHw, B = p1 + n2 * uHw;
  vec2 mm = n1 + n2; float ml = length(mm);
  vec2 m = ml > 1e-9 ? mm / ml : d;
  float cm = dot(m, n1);
  vL0 = vec3(n1, dot(n1, p1) + uHw); vL1 = vec3(n2, dot(n2, p1) + uHw);
  int w = v - 6;
  vec2 q;
  if (cm >= 1.0 / uMiter) {
    // miter: P, A', T', B' as two triangles (the third is empty)
    vec2 Ae = A + n1, Be = B + n2, Te = p1 + m * (uHw + 1.0) / cm;
    q = w == 0 || w == 3 ? p1 : w == 1 ? Ae : w == 2 || w == 4 ? Te : w == 5 ? Be : p1;
  } else {
    // bevel: P, A, B and the strip beyond AB for its edge
    vL2 = vec3(m, dot(m, A));
    vec2 Am = A + m, Bm = B + m;
    q = w == 0 ? p1 : w == 1 ? A : w == 2 ? B : w == 3 ? A : w == 4 ? Am : w == 5 ? Bm : w == 6 ? A : w == 7 ? Bm : B;
  }
  gl_Position = clipPos(q);
}`;
const LINE_FS = `${HEAD}
uniform vec4 uClip; uniform float uH;
flat in vec4 vColor; flat in vec3 vL0; flat in vec3 vL1; flat in vec3 vL2; flat in vec3 vL3;
out vec4 o;
float hp(vec3 L, vec2 p) { return clamp(0.5 + L.z - dot(L.xy, p), 0.0, 1.0); }
float cov(float lo, float hi, float p) { return clamp(min(hi, p + 0.5) - max(lo, p - 0.5), 0.0, 1.0); }
void main() {
  vec2 p = vec2(gl_FragCoord.x, uH - gl_FragCoord.y);
  float a = hp(vL0, p) * hp(vL1, p) * hp(vL2, p) * hp(vL3, p) * cov(uClip.x, uClip.z, p.x) * cov(uClip.y, uClip.w, p.y);
  if (a <= 0.0) discard;
  a *= vColor.a;
  o = vec4(vColor.rgb * a, a);
}`;

// ---------- context ----------
const TB = 12, TW = 1 << TB;
/** Most bytes of trace data kept on the graphics card (beyond it the plot is drawn with Canvas2D). */
const BUDGET = 1024 * 1024 * 1024;
const SOFTWARE = /SwiftShader|llvmpipe|softpipe|Software|WARP|Basic Render|lavapipe/i;

interface Prog { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> }
interface Ctx {
  canvas: HTMLCanvasElement; gl: WebGL2RenderingContext; lost: boolean; renderer: string; maxTex: number; maxLayers: number;
  reduce: Prog; bars: Prog; line: Prog; vao: WebGLVertexArrayObject;
  edgeI: WebGLTexture; edgeF: WebGLTexture; lineX: WebGLTexture; info: WebGLTexture;
  col: WebGLTexture | null; colFb: WebGLFramebuffer | null; colW: number; colH: number;
}
let ctx: Ctx | null = null;
let ctxFail = '';
let ctxMode: PlotDrawing | null = null;

function compile(gl: WebGL2RenderingContext, vs: string, fs: string, names: string[]): Prog {
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('plot shader: ' + gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('plot program: ' + gl.getProgramInfoLog(p));
  const u: Prog['u'] = {};
  for (const n of names) u[n] = gl.getUniformLocation(p, n);
  return { p, u };
}
const tex = (gl: WebGL2RenderingContext) => {
  const t = gl.createTexture()!;
  return t;
};
function params(gl: WebGL2RenderingContext, target: number) {
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}
const DATA_U = ['uVal', 'uPyr', 'uInfo', 'uTB', 'uLevels', 'uOff'];
const OUT_U = ['uSize', 'uDpr', 'uTBase', 'uClip', 'uH'];

function init(c: Ctx) {
  const gl = c.gl;
  // (extensions are switched on per context: a restored context has to ask again or its float targets are incomplete)
  gl.getExtension('EXT_color_buffer_float');
  c.reduce = compile(gl, FULL_VS, REDUCE_FS, [...DATA_U, 'uEdgeI', 'uEdgeF']);
  c.bars = compile(gl, BARS_VS, BARS_FS, [...DATA_U, ...OUT_U, 'uCol', 'uW', 'uLeft', 'uMinH']);
  c.line = compile(gl, LINE_VS, LINE_FS, [...DATA_U, ...OUT_U, 'uLx', 'uSegs', 'uK0', 'uHw', 'uMiter']);
  c.vao = gl.createVertexArray()!;
  c.edgeI = tex(gl); c.edgeF = tex(gl); c.lineX = tex(gl); c.info = tex(gl);
  c.col = null; c.colFb = null; c.colW = 0; c.colH = 0;
  gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
}

function dropContext() {
  if (ctx) { dropData(); ctx.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
  ctx = null; ctxFail = ''; ctxMode = null;
}

/** The shared drawing context, or null (and why) when the plot must use Canvas2D. */
function getCtx(): Ctx | null {
  const mode = plotMode();
  if (mode === 'cpu') { ctxFail = 'processor chosen in View > Plot drawing'; return null; }
  if (ctxMode !== mode) { if (ctx) dropContext(); ctxMode = mode; ctxFail = ''; }
  if (ctx) return ctx.lost ? null : ctx;
  if (ctxFail) return null;
  try {
    if (typeof document === 'undefined') { ctxFail = 'no document'; return null; }
    const canvas = document.createElement('canvas');
    canvas.width = 16; canvas.height = 16;
    // "automatic" refuses a software renderer (Chromium answers null for one with this flag)
    const gl = canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: mode === 'auto', powerPreference: 'high-performance', antialias: false, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true, depth: false, stencil: false }) as WebGL2RenderingContext | null;
    if (!gl) { ctxFail = mode === 'auto' ? 'no hardware WebGL2' : 'no WebGL2'; return null; }
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String((dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
    if (mode === 'auto' && SOFTWARE.test(renderer)) { ctxFail = 'software renderer ' + renderer; gl.getExtension('WEBGL_lose_context')?.loseContext(); return null; }
    if (!gl.getExtension('EXT_color_buffer_float')) { ctxFail = 'no float render targets'; return null; }
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, maxLayers = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS) as number;
    if (maxTex < TW) { ctxFail = 'textures too small'; return null; }
    const c = { canvas, gl, lost: false, renderer, maxTex, maxLayers } as Ctx;
    init(c);
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); c.lost = true; data = null; });
    canvas.addEventListener('webglcontextrestored', () => { try { init(c); c.lost = false; } catch (err) { console.error(err); } });
    ctx = c;
    return c;
  } catch (e) {
    ctxFail = 'WebGL2 setup failed: ' + String((e as Error)?.message ?? e).slice(0, 120);
    return null;
  }
}

// ---------- the data on the card ----------
interface Slot { layer: number; c: number; amp: number; finite: boolean }
interface Data { x: object; n: number; rows: number; prows: number; off: number[]; levels: number; cap: number; val: WebGLTexture; pyr: WebGLTexture; slots: Map<object, Slot>; next: number; bytes: number }
let data: Data | null = null;
let releaseTimer: ReturnType<typeof setTimeout> | null = null;

function dropData() {
  if (data && ctx && !ctx.lost) { ctx.gl.deleteTexture(data.val); ctx.gl.deleteTexture(data.pyr); }
  data = null;
}
/** The plot went away: free the card's copy after a while (it comes back within that time for a switch of view). */
export function releaseSoon(ms = 20000) {
  if (releaseTimer) clearTimeout(releaseTimer);
  releaseTimer = setTimeout(() => { releaseTimer = null; dropData(); }, ms);
}

/** The pyramid levels' lengths (decimate.ts build: while a level has more than 64 entries, one more of 1/8). bands()
 *  uses the pyramid only for 256 samples or more. */
function levelLens(n: number): number[] {
  const out: number[] = [];
  if (n < 256) return out;
  for (let len = n; len > 64;) { len = Math.ceil(len / 8); out.push(len); }
  return out;
}

function makeData(c: Ctx, x: object, n: number, cap: number): Data | string {
  const gl = c.gl;
  const lens = levelLens(n);
  const off: number[] = []; let p = 0;
  for (const l of lens) { off.push(p); p += l; }
  const rows = Math.ceil(n / TW), prows = Math.max(1, Math.ceil(p / TW));
  if (rows > c.maxTex || prows > c.maxTex) return 'too many points for a texture';
  cap = Math.min(cap, c.maxLayers);
  const bytes = cap * TW * (rows * 4 + prows * 8);
  if (bytes > BUDGET) return 'more data than the graphics memory budget';
  while (gl.getError() !== gl.NO_ERROR) { /* clear old errors */ }
  const val = gl.createTexture()!, pyr = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, val); params(gl, gl.TEXTURE_2D_ARRAY);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R32F, TW, rows, cap);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, pyr); params(gl, gl.TEXTURE_2D_ARRAY);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RG32F, TW, prows, cap);
  if (gl.getError() !== gl.NO_ERROR) { gl.deleteTexture(val); gl.deleteTexture(pyr); return 'out of graphics memory'; }
  return { x, n, rows, prows, off, levels: lens.length, cap, val, pyr, slots: new Map(), next: 0, bytes };
}

/** Put trace `v` on the card (once per array): float32 offsets from its centre, and its pyramid. */
function upload(c: Ctx, d: Data, v: Arr): Slot {
  const gl = c.gl;
  const n = d.n;
  // the centre: midway between the lowest and highest finite value
  let lo = Infinity, hi = -Infinity, finite = true;
  for (let i = 0; i < n; i++) { const y = v[i]; if (y - y !== 0) { finite = false; break; } if (y < lo) lo = y; if (y > hi) hi = y; }
  const slot: Slot = { layer: d.next++, c: 0, amp: 0, finite };
  if (!finite) return slot;
  const cc = (lo + hi) / 2;
  slot.c = cc; slot.amp = Math.max(hi - cc, cc - lo);
  const f = new Float32Array(TW * d.rows);
  for (let i = 0; i < n; i++) f[i] = v[i] - cc;
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, d.val);
  gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, slot.layer, TW, d.rows, 1, gl.RED, gl.FLOAT, f);
  if (d.levels) {
    const levels = pyramid(v).levels;
    const pf = new Float32Array(TW * d.prows * 2);
    levels.forEach((L, li) => { const o = d.off[li] * 2; for (let k = 0; k < L.min.length; k++) { pf[o + 2 * k] = L.min[k] - cc; pf[o + 2 * k + 1] = L.max[k] - cc; } });
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, d.pyr);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, slot.layer, TW, d.prows, 1, gl.RG, gl.FLOAT, pf);
  }
  return slot;
}

/** The slots of `list` on the card (made or grown as needed), or why they cannot be. */
function slotsFor(c: Ctx, x: object, n: number, list: Arr[]): Slot[] | string {
  if (releaseTimer) { clearTimeout(releaseTimer); releaseTimer = null; }
  if (data && (data.x !== x || data.n !== n)) dropData();
  const fresh = list.filter((v, i) => list.indexOf(v) === i && !data?.slots.has(v as object)).length;
  if (!data || data.next + fresh > data.cap) {
    const need = new Set(list).size;
    const cap = Math.max(8, need, data ? Math.ceil(data.cap * 1.5) : 0);
    if (need > c.maxLayers) return 'more traces than texture layers';
    dropData();
    const d = makeData(c, x, n, Math.min(cap, c.maxLayers));
    if (typeof d === 'string') {
      // the grown size does not fit: try exactly what this frame needs
      if (cap > need) { const d2 = makeData(c, x, n, need); if (typeof d2 === 'string') return d2; data = d2; } else return d;
    } else data = d;
  }
  const d = data!;
  return list.map(v => {
    let s = d.slots.get(v as object);
    if (!s) { s = upload(c, d, v); d.slots.set(v as object, s); }
    return s;
  });
}

// ---------- a frame ----------
export interface GlTrace { values: Arr; color: string; y0: number; y1: number; top: number; h: number }
export interface GlPane { clip: [number, number, number, number]; traces: GlTrace[] }
export interface GlFrame {
  x: Arr; n: number; cw: number; ch: number; dpr: number; panes: GlPane[]; lw: number; minH: number;
  /** zoomed out: column edges (W + 1, in x), the first sample at or after each, the plot's left edge in px */
  bars?: { xe: ArrayLike<number>; idx: Int32Array; left: number };
  /** zoomed in: samples k0 .. i1 - 1 at these x positions (px) */
  line?: { k0: number; i1: number; px: Float64Array };
}

const rgbaCache = new Map<string, [number, number, number, number]>();
let probe: CanvasRenderingContext2D | null = null;
function rgba(css: string): [number, number, number, number] {
  let r = rgbaCache.get(css);
  if (r) return r;
  probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  r = [0.5, 0.5, 0.5, 1];
  if (probe) {
    probe.clearRect(0, 0, 1, 1); probe.fillStyle = '#000'; probe.fillStyle = css; probe.fillRect(0, 0, 1, 1);
    const d = probe.getImageData(0, 0, 1, 1).data;
    // premultiplied colour, as the shaders blend it
    const a = d[3] / 255;
    r = a > 0 ? [d[0] / 255 / a, d[1] / 255 / a, d[2] / 255 / a, a] : [0, 0, 0, 0];
  }
  rgbaCache.set(css, r);
  return r;
}

let scratch = { ei: new Int32Array(0), ef: new Float32Array(0), info: new Float32Array(0), lx: new Float32Array(0) };
function grow<T extends Int32Array | Float32Array>(a: T, n: number, make: (n: number) => T): T { return a.length >= n ? a : make(Math.max(n, a.length * 2)); }

/** Draw the traces of one frame into the shared WebGL canvas (device pixels cw x ch, transparent elsewhere) and return
 *  it for the caller to copy into its picture, or null when this frame must be drawn with Canvas2D (plotGlStatus says
 *  why). */
export function drawTraces(f: GlFrame): HTMLCanvasElement | null {
  const fail = (why: string) => { plotGlStatus.value = 'cpu: ' + why; return null; };
  const c = getCtx();
  if (!c) return fail(ctxFail || 'context lost');
  const gl = c.gl;
  if (f.n < 2) return fail('fewer than 2 points');
  // the traces in drawing order, with the pane each belongs to
  const all: { t: GlTrace; pane: number }[] = [];
  f.panes.forEach((p, pi) => p.traces.forEach(t => all.push({ t, pane: pi })));
  const slots = slotsFor(c, f.x as object, f.n, all.map(e => e.t.values));
  if (typeof slots === 'string') return fail(slots);
  // per trace: colour, and (c - y0, px per unit, bottom px, layer); traces the view does not reach are left out
  const T = all.length;
  scratch.info = grow(scratch.info, T * 8, n => new Float32Array(n));
  const info = scratch.info;
  const keep: number[] = [];
  const count = new Array(f.panes.length).fill(0);
  for (let i = 0; i < T; i++) {
    const { t, pane } = all[i], s = slots[i];
    if (!s.finite) return fail('values that are not finite');
    const span = t.y1 - t.y0, px = span / t.h;
    if (!(span > 0) || !isFinite(px)) return fail('an empty vertical range');
    const margin = 4 * px;
    if (s.c + s.amp < t.y0 - margin || s.c - s.amp > t.y1 + margin) continue;
    // float32 must place this trace to 1/50 px
    if (s.amp * 2.4e-7 > px / 50) return fail('a vertical zoom deeper than float32 resolves');
    const k = keep.length, col = rgba(t.color);
    info.set(col, k * 4);
    info.set([s.c - t.y0, t.h / span, t.top + t.h, s.layer], (T + k) * 4);
    keep.push(i); count[pane]++;
  }
  const K = keep.length;
  // the info texture: K x 2 (row 0 colours, row 1 transforms), rows packed from the same buffer
  const infoTex = new Float32Array(Math.max(1, K) * 8);
  infoTex.set(info.subarray(0, K * 4), 0); infoTex.set(info.subarray(T * 4, T * 4 + K * 4), Math.max(1, K) * 4);
  if (K > c.maxTex) return fail('more traces than a texture row holds');
  if (c.canvas.width !== f.cw || c.canvas.height !== f.ch) { c.canvas.width = f.cw; c.canvas.height = f.ch; }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, f.cw, f.ch);
  gl.disable(gl.SCISSOR_TEST);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  if (!K) { plotGlStatus.value = 'gpu: ' + c.renderer; return c.canvas; }
  gl.bindVertexArray(c.vao);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, c.info); params(gl, gl.TEXTURE_2D);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, Math.max(1, K), 2, 0, gl.RGBA, gl.FLOAT, infoTex);
  const d = data!;
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, d.val);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, d.pyr);
  const offs = new Int32Array(16); d.off.forEach((o, i) => { if (i < 16) offs[i] = o; });
  const setData = (p: Prog) => {
    gl.useProgram(p.p);
    gl.uniform1i(p.u.uVal, 0); gl.uniform1i(p.u.uPyr, 1); gl.uniform1i(p.u.uInfo, 2);
    gl.uniform1i(p.u.uTB, TB); gl.uniform1i(p.u.uLevels, Math.min(16, d.levels)); gl.uniform1iv(p.u.uOff, offs);
  };
  const setOut = (p: Prog) => {
    gl.uniform2f(p.u.uSize, f.cw, f.ch); gl.uniform1f(p.u.uDpr, f.dpr); gl.uniform1f(p.u.uH, f.ch);
  };
  // the panes, each clipped to its plot area (anti-aliased like Canvas2D's clip)
  const eachPane = (p: Prog, draw: (first: number, cnt: number) => void) => {
    let first = 0;
    f.panes.forEach((pane, pi) => {
      const cnt = count[pi];
      if (cnt) {
        const [x, y, w, h] = pane.clip.map(v => v * f.dpr);
        gl.uniform4f(p.u.uClip, x, y, x + w, y + h);
        gl.enable(gl.SCISSOR_TEST);
        const sx = Math.max(0, Math.floor(x)), sy = Math.max(0, Math.floor(y));
        gl.scissor(sx, Math.max(0, f.ch - Math.ceil(y + h)), Math.ceil(x + w) - sx, Math.ceil(y + h) - sy);
        gl.uniform1i(p.u.uTBase, first);
        draw(first, cnt);
      }
      first += cnt;
    });
    gl.disable(gl.SCISSOR_TEST);
  };
  if (f.bars) {
    const { xe, idx } = f.bars, W = xe.length - 1;
    if (W < 1 || W + 1 > c.maxTex) return fail('plot too wide');
    // per column edge: (first sample at or after it, the sample its value comes from) and (fraction, kind, column drawn)
    scratch.ei = grow(scratch.ei, (W + 1) * 2, n => new Int32Array(n));
    scratch.ef = grow(scratch.ef, (W + 1) * 4, n => new Float32Array(n));
    const ei = scratch.ei, ef = scratch.ef, x = f.x, n = f.n;
    const x0 = Number(x[0]), xn = Number(x[n - 1]);
    for (let e = 0; e <= W; e++) {
      const t = xe[e], i = idx[e];
      ei[2 * e] = i;
      let kind = 1, s = 0, fr = 0;
      if (t < x0 || t > xn) kind = 0;
      else if (i <= 0) { kind = 2; s = 0; }
      else if (i >= n) { kind = 2; s = n - 1; }
      else { const a = Number(x[i - 1]), b = Number(x[i]); s = i - 1; fr = b === a ? 0 : (t - a) / (b - a); }
      ei[2 * e + 1] = s;
      ef[4 * e] = fr; ef[4 * e + 1] = kind;
      ef[4 * e + 2] = e < W && xe[e + 1] > t && !(xe[e + 1] < x0) && !(t > xn) ? 1 : 0;
    }
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, c.edgeI); params(gl, gl.TEXTURE_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32I, W + 1, 1, 0, gl.RG_INTEGER, gl.INT, ei.subarray(0, (W + 1) * 2));
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, c.edgeF); params(gl, gl.TEXTURE_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, W + 1, 1, 0, gl.RGBA, gl.FLOAT, ef.subarray(0, (W + 1) * 4));
    // pass 1: (lo, hi) per column and trace into a float texture
    if (!c.col || c.colW < W || c.colH < K) {
      if (c.col) gl.deleteTexture(c.col);
      if (c.colFb) gl.deleteFramebuffer(c.colFb);
      c.colW = Math.max(W, c.colW); c.colH = Math.max(K, c.colH, 16);
      if (c.colW > c.maxTex || c.colH > c.maxTex) return fail('plot too large');
      c.col = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, c.col); params(gl, gl.TEXTURE_2D);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG32F, c.colW, c.colH);
      c.colFb = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, c.colFb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, c.col, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); c.col = null; return fail('float render target incomplete'); }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, c.colFb);
    gl.viewport(0, 0, W, K);
    gl.disable(gl.BLEND);
    setData(c.reduce);
    gl.uniform1i(c.reduce.u.uEdgeI, 3); gl.uniform1i(c.reduce.u.uEdgeF, 4);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND);
    // pass 2: the bars, in trace order, into the canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, f.cw, f.ch);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, c.col);
    const p = c.bars;
    setData(p); setOut(p);
    gl.uniform1i(p.u.uCol, 5); gl.uniform1i(p.u.uW, W); gl.uniform1f(p.u.uLeft, f.bars.left); gl.uniform1f(p.u.uMinH, f.minH);
    eachPane(p, (_, cnt) => gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, cnt * W));
  } else if (f.line) {
    const { k0, i1, px } = f.line, cnt = i1 - k0, segs = cnt - 1;
    if (segs < 1) return fail('a single point');
    const rows = Math.ceil(cnt / TW);
    if (rows > c.maxTex) return fail('too many points in view');
    scratch.lx = grow(scratch.lx, rows * TW, n => new Float32Array(n));
    const lx = scratch.lx;
    for (let k = 0; k < cnt; k++) lx[k] = px[k];
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, c.lineX); params(gl, gl.TEXTURE_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, TW, rows, 0, gl.RED, gl.FLOAT, lx.subarray(0, rows * TW));
    const p = c.line;
    setData(p); setOut(p);
    gl.uniform1i(p.u.uLx, 3); gl.uniform1i(p.u.uSegs, segs); gl.uniform1i(p.u.uK0, k0);
    gl.uniform1f(p.u.uHw, (f.lw * f.dpr) / 2); gl.uniform1f(p.u.uMiter, 10);
    eachPane(p, (_, n) => gl.drawArraysInstanced(gl.TRIANGLES, 0, 15, n * segs));
  } else return fail('nothing to draw');
  gl.bindVertexArray(null);
  if (gl.isContextLost()) return fail('context lost');
  plotGlStatus.value = 'gpu: ' + c.renderer;
  return c.canvas;
}
