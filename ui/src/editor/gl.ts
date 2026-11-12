// WebGL2 layer under the Canvas2D schematic: background, grid, wires coloured by node voltage and junction dots.
// These are the parts of the picture that change with every simulation frame on every wire; on the GPU they cost a
// buffer upload of one float per wire per frame, so big circuits keep the display rate while the Canvas2D layer above
// (symbols, labels, current dots, overlays) is cached. Works on NVIDIA / AMD / Intel through ANGLE (D3D11 in
// WebView2); asks for the high-performance GPU. Returns null (Canvas2D draws everything) when WebGL2 is missing.

/** packed: the wire values are colours, 0xRRGGBB (View > Live look New: the editor maps the voltage, as on Canvas2D) */
export interface GlColors { bg: number[]; grid: number[]; vneg: number[]; vzero: number[]; vpos: number[]; packed?: boolean }
export interface GlView { scale: number; ox: number; oy: number; dpr: number }

const LINE_VS = `#version 300 es
layout(location=0) in vec2 corner;
layout(location=1) in vec4 seg;
layout(location=2) in float val;
uniform vec3 view;      // scale (device px per world px), ox, oy (device px)
uniform vec2 res;
uniform float halfw;    // half line width, world px
out float vd; out float vl; out float vlen; out float vh; out float vv;
void main() {
  vec2 p0 = seg.xy * view.x + view.yz, p1 = seg.zw * view.x + view.yz;
  vec2 d = p1 - p0; float len = length(d);
  vec2 t = len > 1e-6 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-t.y, t.x);
  float h = halfw * view.x, e = h, pad = 1.0;
  float along = mix(-e - pad, len + e + pad, corner.x);
  float across = corner.y * (max(h, 0.5) + pad);
  vec2 p = p0 + t * along + n * across;
  vd = across; vl = along; vlen = len; vh = h; vv = val;
  gl_Position = vec4(p.x / res.x * 2.0 - 1.0, 1.0 - p.y / res.y * 2.0, 0.0, 1.0);
}`;

const COLOR_FN = `
uniform vec3 vneg; uniform vec3 vzero; uniform vec3 vpos;
uniform float pmode;
vec3 vcolor(float v) {
  // |v| > 1e8 = unknown (NaN)
  if (abs(v) > 1e8) return vzero;
  if (pmode > 0.5) {
    // v is the colour, 0xRRGGBB (exact in a float up to 2^24; rounded first, the varying may carry rounding noise)
    float p = floor(v + 0.5), r = floor(p / 65536.0), g = floor((p - r * 65536.0) / 256.0);
    return vec3(r, g, p - r * 65536.0 - g * 256.0) / 255.0;
  }
  // same quantisation as the Canvas2D renderer (129 steps from -vRange to +vRange)
  float q = floor((clamp(v, -1.0, 1.0) + 1.0) * 64.0 + 0.5);
  float r = q / 64.0 - 1.0;
  vec3 to = r >= 0.0 ? vpos : vneg;
  return floor(vzero + (to - vzero) * abs(r) + 0.5) / 255.0;
}`;

const LINE_FS = `#version 300 es
precision highp float;
in float vd; in float vl; in float vlen; in float vh; in float vv;
out vec4 o;
${COLOR_FN}
void main() {
  // coverage: lines thinner than a pixel draw one pixel wide with alpha = width (as Canvas2D antialiasing looks)
  float h = max(vh, 0.5), thin = min(1.0, vh * 2.0);
  float a = clamp(h + 0.5 - abs(vd), 0.0, 1.0) * clamp(min(vl + vh, vlen + vh - vl) + 0.5, 0.0, 1.0) * thin;
  if (a <= 0.0) discard;
  o = vec4(vcolor(vv) * a, a);
}`;

const DOT_VS = `#version 300 es
layout(location=0) in vec2 corner;
layout(location=1) in vec2 at;
layout(location=2) in float val;
uniform vec3 view; uniform vec2 res; uniform float radius;
out vec2 vp; out float vr; out float vv;
void main() {
  float r = radius * view.x, s = max(r, 0.5) + 1.0;
  vec2 c = at * view.x + view.yz;
  vp = (corner * 2.0 - 1.0) * s; vr = r; vv = val;
  vec2 p = c + vp;
  gl_Position = vec4(p.x / res.x * 2.0 - 1.0, 1.0 - p.y / res.y * 2.0, 0.0, 1.0);
}`;

const DOT_FS = `#version 300 es
precision highp float;
in vec2 vp; in float vr; in float vv;
out vec4 o;
${COLOR_FN}
void main() {
  float a = clamp(max(vr, 0.5) + 0.5 - length(vp), 0.0, 1.0) * min(1.0, vr * 2.0);
  if (a <= 0.0) discard;
  o = vec4(vcolor(vv) * a, a);
}`;

const GRID_VS = `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() { gl_Position = vec4(P[gl_VertexID], 0.0, 1.0); }`;

const GRID_FS = `#version 300 es
precision highp float;
uniform vec3 gridv;    // pitch (device px between drawn grid points), origin x, y (device px)
uniform float gsize;   // square size, device px
uniform vec2 res;
uniform vec3 gcolor;
out vec4 o;
void main() {
  vec2 p = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y);
  vec2 k = floor((p - gridv.yz) / gridv.x + 0.5);
  vec2 d = abs(p - (gridv.yz + k * gridv.x));
  vec2 c = clamp(gsize * 0.5 + 0.5 - d, 0.0, 1.0);
  float a = c.x * c.y;
  if (a <= 0.0) discard;
  o = vec4(gcolor * a, a);
}`;

export function shader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('WebGL shader: ' + gl.getShaderInfoLog(s));
  return s;
}
export function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, shader(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, shader(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('WebGL program: ' + gl.getProgramInfoLog(p));
  return p;
}

interface Batch { vao: WebGLVertexArrayObject; geo: WebGLBuffer; val: WebGLBuffer; n: number; key: unknown; cap: number }

export class SchematicGL {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private line!: WebGLProgram;
  private dot!: WebGLProgram;
  private grid!: WebGLProgram;
  private quad!: WebGLBuffer;
  private wires!: Batch;
  private juncs!: Batch;
  private gridVao!: WebGLVertexArrayObject;
  private u = new Map<string, WebGLUniformLocation | null>();
  private colors: GlColors = { bg: [13, 13, 13], grid: [36, 36, 36], vneg: [239, 68, 68], vzero: [122, 122, 122], vpos: [34, 197, 94] };
  lost = false;
  /** GPU name (WEBGL_debug_renderer_info), for diagnostics */
  renderer = '';

  static create(host: HTMLElement, before: Element | null, onLost: () => void): SchematicGL | null {
    if (typeof location !== 'undefined' && /[?&]gl=0/.test(location.search)) return null;
    const c = document.createElement('canvas');
    c.className = 'bs-gl';
    c.setAttribute('aria-hidden', 'true');
    c.style.pointerEvents = 'none';
    // the discrete GPU on hybrid laptops; no MSAA (the shaders antialias), opaque, no depth
    const gl = c.getContext('webgl2', { powerPreference: 'high-performance', antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false });
    if (!gl) return null;
    try {
      const s = new SchematicGL(c, gl, onLost);
      host.insertBefore(c, before);
      return s;
    } catch (e) {
      console.error('WebGL2 schematic layer disabled:', e);
      return null;
    }
  }

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, onLost: () => void) {
    this.canvas = canvas;
    this.gl = gl;
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; onLost(); });
    canvas.addEventListener('webglcontextrestored', () => { try { this.init(); this.lost = false; onLost(); } catch (e) { console.error(e); } });
    this.init();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    this.renderer = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  }

  private init() {
    const gl = this.gl;
    this.line = program(gl, LINE_VS, LINE_FS);
    this.dot = program(gl, DOT_VS, DOT_FS);
    this.grid = program(gl, GRID_VS, GRID_FS);
    this.u.clear();
    this.quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), gl.STATIC_DRAW);
    this.wires = this.batch(4);
    this.juncs = this.batch(2, true);
    this.gridVao = gl.createVertexArray()!;
  }

  private batch(geoSize: number, dotCorner = false): Batch {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    if (dotCorner) {
      const q = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, q);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    } else gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const geo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, geo);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, geoSize, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    const val = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, val);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);
    return { vao, geo, val, n: 0, key: null, cap: 0 };
  }

  private loc(p: WebGLProgram, name: string) {
    const k = (p === this.line ? 'l' : p === this.dot ? 'd' : 'g') + name;
    if (!this.u.has(k)) this.u.set(k, this.gl.getUniformLocation(p, name));
    return this.u.get(k)!;
  }

  setColors(c: GlColors) { this.colors = c; }

  resize(w: number, h: number) {
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }

  private upload(b: Batch, key: unknown, geo: () => Float32Array) {
    if (b.key === key) return;
    const gl = this.gl;
    const g = geo();
    gl.bindBuffer(gl.ARRAY_BUFFER, b.geo);
    gl.bufferData(gl.ARRAY_BUFFER, g, gl.STATIC_DRAW);
    b.n = g.length / (b === this.wires ? 4 : 2);
    gl.bindBuffer(gl.ARRAY_BUFFER, b.val);
    if (b.cap < b.n) { b.cap = b.n; gl.bufferData(gl.ARRAY_BUFFER, b.cap * 4, gl.DYNAMIC_DRAW); }
    b.key = key;
  }

  /** Wire segments (world px: x0, y0, x1, y1 per wire); uploaded only when `key` changes. */
  setWires(key: unknown, geo: () => Float32Array) { this.upload(this.wires, key, geo); }
  /** Junction centres (world px: x, y); uploaded only when `key` changes. */
  setJunctions(key: unknown, geo: () => Float32Array) { this.upload(this.juncs, key, geo); }

  /** Draw a frame. vals: voltage / vRange per wire and per junction, or the packed colour (colors.packed); |x| > 1e8 = unknown. grid: null = none. */
  draw(view: GlView, wireVals: Float32Array, juncVals: Float32Array | null, grid: { pitch: number; size: number } | null) {
    if (this.lost) return;
    const gl = this.gl, c = this.colors, W = this.canvas.width, H = this.canvas.height;
    gl.viewport(0, 0, W, H);
    gl.clearColor(c.bg[0] / 255, c.bg[1] / 255, c.bg[2] / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const S = view.scale * view.dpr, ox = view.ox * view.dpr, oy = view.oy * view.dpr;
    if (grid) {
      gl.useProgram(this.grid);
      gl.uniform3f(this.loc(this.grid, 'gridv'), grid.pitch * view.dpr, ox, oy);
      gl.uniform1f(this.loc(this.grid, 'gsize'), grid.size * view.dpr);
      gl.uniform2f(this.loc(this.grid, 'res'), W, H);
      gl.uniform3f(this.loc(this.grid, 'gcolor'), c.grid[0] / 255, c.grid[1] / 255, c.grid[2] / 255);
      gl.bindVertexArray(this.gridVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    const common = (p: WebGLProgram) => {
      gl.useProgram(p);
      gl.uniform3f(this.loc(p, 'view'), S, ox, oy);
      gl.uniform2f(this.loc(p, 'res'), W, H);
      gl.uniform3f(this.loc(p, 'vneg'), c.vneg[0], c.vneg[1], c.vneg[2]);
      gl.uniform3f(this.loc(p, 'vzero'), c.vzero[0], c.vzero[1], c.vzero[2]);
      gl.uniform3f(this.loc(p, 'vpos'), c.vpos[0], c.vpos[1], c.vpos[2]);
      gl.uniform1f(this.loc(p, 'pmode'), c.packed ? 1 : 0);
    };
    const w = this.wires;
    if (w.n) {
      common(this.line);
      gl.uniform1f(this.loc(this.line, 'halfw'), 1.25);
      gl.bindBuffer(gl.ARRAY_BUFFER, w.val);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, wireVals, 0, Math.min(w.n, wireVals.length));
      gl.bindVertexArray(w.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, w.n);
    }
    const j = this.juncs;
    if (j.n && juncVals) {
      common(this.dot);
      gl.uniform1f(this.loc(this.dot, 'radius'), 3.5);
      gl.bindBuffer(gl.ARRAY_BUFFER, j.val);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, juncVals, 0, Math.min(j.n, juncVals.length));
      gl.bindVertexArray(j.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, j.n);
    }
    gl.bindVertexArray(null);
  }

  destroy() {
    const ext = this.gl.getExtension('WEBGL_lose_context');
    this.canvas.remove();
    try { ext?.loseContext(); } catch { /* gone */ }
  }
}
