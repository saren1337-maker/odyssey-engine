/* Small WebGL 2 core for the 3D stage: math, a mesh batch builder and one lit shader.
   No external 3D library is used. All geometry is generated procedurally. */

export type Vec3 = [number, number, number];
export type Vec4 = [number, number, number, number];
export type Mat4 = number[];

export const v3 = (x = 0, y = 0, z = 0): Vec3 => [x, y, z];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export function norm(a: Vec3): Vec3 {
  const l = len(a);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
}

/* ------------------------------- matrices ------------------------------- */

export function ident(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}
export function matMul(a: Mat4, b: Mat4): Mat4 {
  const o = new Array<number>(16);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      o[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + a[r * 4 + 3] * b[12 + c];
    }
  }
  return o;
}
export function matTranslate(x: number, y: number, z: number): Mat4 {
  const m = ident(); m[3] = x; m[7] = y; m[11] = z; return m;
}
export function matScale(s: number): Mat4 {
  const m = ident(); m[0] = s; m[5] = s; m[10] = s; return m;
}
export function matRotX(a: number): Mat4 {
  const c = Math.cos(a), s = Math.sin(a);
  return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1];
}
export function matRotY(a: number): Mat4 {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1];
}
export function matRotZ(a: number): Mat4 {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}
export function applyMat(m: Mat4, p: Vec3): Vec3 {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}
export function applyDir(m: Mat4, p: Vec3): Vec3 {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2],
  ];
}
/** Right-handed perspective projection (column-vector convention, row-major storage). */
export function perspective(fovY: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  return [
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, 2 * far * near * nf,
    0, 0, -1, 0,
  ];
}
export function lookAt(eye: Vec3, target: Vec3, up: Vec3): Mat4 {
  const f = norm(sub(target, eye));
  const s = norm(cross(f, up));
  const u = cross(s, f);
  return [
    s[0], s[1], s[2], -dot(s, eye),
    u[0], u[1], u[2], -dot(u, eye),
    -f[0], -f[1], -f[2], dot(f, eye),
    0, 0, 0, 1,
  ];
}

/* -------------------------------- colors -------------------------------- */

export function rgb(hex: string, a = 1, f = 1): Vec4 {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = Math.max(0, Math.min(1, (((n >> 16) & 255) / 255) * f));
  const g = Math.max(0, Math.min(1, (((n >> 8) & 255) / 255) * f));
  const b = Math.max(0, Math.min(1, ((n & 255) / 255) * f));
  return [r, g, b, a];
}
export function mixHex(a: string, b: string, t: number, alpha = 1): Vec4 {
  const ca = rgb(a), cb = rgb(b);
  return [ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, ca[2] + (cb[2] - ca[2]) * t, alpha];
}
export function withAlpha(c: Vec4, a: number): Vec4 { return [c[0], c[1], c[2], a]; }
export function scaleCol(c: Vec4, f: number): Vec4 { return [c[0] * f, c[1] * f, c[2] * f, c[3]]; }

/* ------------------------------ mesh batch ------------------------------ */

export interface BoxOpts { mode?: number; top?: Vec4; bottom?: boolean; }
export interface CylOpts { mode?: number; top?: Vec4; bottom?: boolean; rot?: number; }
export interface ShapeOpts { mode?: number; }

/** Collects triangles in world space. A transform stack places local primitives. */
export class Batch {
  pos: number[] = [];
  nrm: number[] = [];
  col: number[] = [];
  mode: number[] = [];
  idx: number[] = [];
  m: Mat4 = ident();
  private stack: Mat4[] = [];

  /** Push a transform. Local axes: x = world X, y = up, z = world tile Y. */
  push(x = 0, y = 0, z = 0, rotY = 0, scale = 1, rotX = 0, rotZ = 0): void {
    this.stack.push(this.m);
    let local = matTranslate(x, y, z);
    if (rotY) local = matMul(local, matRotY(rotY));
    if (rotX) local = matMul(local, matRotX(rotX));
    if (rotZ) local = matMul(local, matRotZ(rotZ));
    if (scale !== 1) local = matMul(local, matScale(scale));
    this.m = matMul(this.m, local);
  }
  pop(): void { this.m = this.stack.pop() ?? ident(); }

  vert(p: Vec3, n: Vec3, c: Vec4, mode: number): number {
    const wp = applyMat(this.m, p);
    const wn = norm(applyDir(this.m, n));
    const i = this.pos.length / 3;
    this.pos.push(wp[0], wp[1], wp[2]);
    this.nrm.push(wn[0], wn[1], wn[2]);
    this.col.push(c[0], c[1], c[2], c[3]);
    this.mode.push(mode);
    return i;
  }
  tri(a: Vec3, b: Vec3, c: Vec3, color: Vec4, mode = 0, n?: Vec3): void {
    const nn = n ?? norm(cross(sub(b, a), sub(c, a)));
    const i0 = this.vert(a, nn, color, mode), i1 = this.vert(b, nn, color, mode), i2 = this.vert(c, nn, color, mode);
    this.idx.push(i0, i1, i2);
  }
  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, color: Vec4, mode = 0, n?: Vec3): void {
    const nn = n ?? norm(cross(sub(b, a), sub(c, a)));
    const i0 = this.vert(a, nn, color, mode), i1 = this.vert(b, nn, color, mode), i2 = this.vert(c, nn, color, mode), i3 = this.vert(d, nn, color, mode);
    this.idx.push(i0, i1, i2, i0, i2, i3);
  }
  triOut(a: Vec3, b: Vec3, c: Vec3, color: Vec4, mode: number, center: Vec3): void {
    let n = norm(cross(sub(b, a), sub(c, a)));
    const mid = mul(add(add(a, b), c), 1 / 3);
    if (dot(n, sub(mid, center)) < 0) n = mul(n, -1);
    this.tri(a, b, c, color, mode, n);
  }

  /** Axis-aligned box. cx/cz are the centre on the ground plane, y0 is the bottom. */
  box(cx: number, cz: number, y0: number, w: number, h: number, d: number, color: Vec4, opts: BoxOpts = {}): void {
    const mode = opts.mode ?? 0;
    const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, y1 = y0 + h;
    const top = opts.top ?? color;
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color, mode, [0, 0, 1]);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color, mode, [0, 0, -1]);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color, mode, [1, 0, 0]);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color, mode, [-1, 0, 0]);
    this.quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], top, mode, [0, 1, 0]);
    if (opts.bottom) this.quad([x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], color, mode, [0, -1, 0]);
  }

  /** Vertical cylinder or cone (rTop = 0). */
  cyl(cx: number, cz: number, y0: number, rB: number, rT: number, h: number, color: Vec4, seg = 8, opts: CylOpts = {}): void {
    const mode = opts.mode ?? 0;
    const rot = opts.rot ?? 0;
    const y1 = y0 + h;
    for (let i = 0; i < seg; i++) {
      const a0 = rot + (i / seg) * Math.PI * 2, a1 = rot + ((i + 1) / seg) * Math.PI * 2, am = (a0 + a1) / 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const p0B: Vec3 = [cx + c0 * rB, y0, cz + s0 * rB], p1B: Vec3 = [cx + c1 * rB, y0, cz + s1 * rB];
      const p1T: Vec3 = [cx + c1 * rT, y1, cz + s1 * rT], p0T: Vec3 = [cx + c0 * rT, y1, cz + s0 * rT];
      this.quad(p0B, p1B, p1T, p0T, color, mode, [Math.cos(am), 0, Math.sin(am)]);
    }
    if (rT > 0.0001) {
      const top = opts.top ?? color;
      for (let i = 0; i < seg; i++) {
        const a0 = rot + (i / seg) * Math.PI * 2, a1 = rot + ((i + 1) / seg) * Math.PI * 2;
        this.tri([cx, y1, cz], [cx + Math.cos(a0) * rT, y1, cz + Math.sin(a0) * rT], [cx + Math.cos(a1) * rT, y1, cz + Math.sin(a1) * rT], top, mode, [0, 1, 0]);
      }
    }
    if (opts.bottom) {
      for (let i = 0; i < seg; i++) {
        const a0 = rot + (i / seg) * Math.PI * 2, a1 = rot + ((i + 1) / seg) * Math.PI * 2;
        this.tri([cx, y0, cz], [cx + Math.cos(a1) * rB, y0, cz + Math.sin(a1) * rB], [cx + Math.cos(a0) * rB, y0, cz + Math.sin(a0) * rB], color, mode, [0, -1, 0]);
      }
    }
  }

  /** Ellipsoid with smooth per-vertex normals. */
  sphere(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, color: Vec4, seg = 8, rings = 5, opts: ShapeOpts = {}): void {
    const mode = opts.mode ?? 0;
    const pt = (lat: number, lon: number): Vec3 => [cx + Math.cos(lat) * Math.cos(lon) * rx, cy + Math.sin(lat) * ry, cz + Math.cos(lat) * Math.sin(lon) * rz];
    const nr = (lat: number, lon: number): Vec3 => norm([Math.cos(lat) * Math.cos(lon) / Math.max(rx, 1e-4), Math.sin(lat) / Math.max(ry, 1e-4), Math.cos(lat) * Math.sin(lon) / Math.max(rz, 1e-4)]);
    for (let r = 0; r < rings; r++) {
      const l0 = -Math.PI / 2 + (r / rings) * Math.PI, l1 = -Math.PI / 2 + ((r + 1) / rings) * Math.PI;
      for (let s = 0; s < seg; s++) {
        const o0 = (s / seg) * Math.PI * 2, o1 = ((s + 1) / seg) * Math.PI * 2;
        const i0 = this.vert(pt(l0, o0), nr(l0, o0), color, mode);
        const i1 = this.vert(pt(l1, o0), nr(l1, o0), color, mode);
        const i2 = this.vert(pt(l1, o1), nr(l1, o1), color, mode);
        const i3 = this.vert(pt(l0, o1), nr(l0, o1), color, mode);
        this.idx.push(i0, i1, i2, i0, i2, i3);
      }
    }
  }

  /** Faceted crystal / diamond shape. */
  octa(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, color: Vec4, opts: ShapeOpts = {}): void {
    const mode = opts.mode ?? 0;
    const top: Vec3 = [cx, cy + ry, cz], bot: Vec3 = [cx, cy - ry, cz];
    const mid: Vec3[] = [[cx + rx, cy, cz], [cx, cy, cz + rz], [cx - rx, cy, cz], [cx, cy, cz - rz]];
    const ctr: Vec3 = [cx, cy, cz];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.triOut(top, mid[i], mid[j], color, mode, ctr);
      this.triOut(bot, mid[j], mid[i], color, mode, ctr);
    }
  }

  /** Flat horizontal ring (annulus). Used for selection markers and orbit rings. */
  flatRing(cx: number, cz: number, y: number, r: number, th: number, color: Vec4, mode = 3, seg = 28, dash = false): void {
    const r0 = Math.max(0.001, r - th / 2), r1 = r + th / 2;
    for (let i = 0; i < seg; i++) {
      if (dash && i % 2 === 1) continue;
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      this.quad(
        [cx + c0 * r1, y, cz + s0 * r1], [cx + c1 * r1, y, cz + s1 * r1],
        [cx + c1 * r0, y, cz + s1 * r0], [cx + c0 * r0, y, cz + s0 * r0],
        color, mode, [0, 1, 0],
      );
    }
  }

  /** Flat horizontal disc. */
  discY(cx: number, cz: number, y: number, r: number, color: Vec4, mode = 3, seg = 22): void {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      this.tri([cx, y, cz], [cx + Math.cos(a0) * r, y, cz + Math.sin(a0) * r], [cx + Math.cos(a1) * r, y, cz + Math.sin(a1) * r], color, mode, [0, 1, 0]);
    }
  }

  /** Thin horizontal strip between two ground points. */
  strip(ax: number, az: number, bx: number, bz: number, y: number, width: number, color: Vec4, mode = 3): void {
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1;
    const px = (-dz / l) * (width / 2), pz = (dx / l) * (width / 2);
    this.quad([ax - px, y, az - pz], [bx - px, y, bz - pz], [bx + px, y, bz + pz], [ax + px, y, az + pz], color, mode, [0, 1, 0]);
  }
}

/* ------------------------------ GL renderer ----------------------------- */

export interface AmbientPreset {
  sky: Vec3; fog: Vec3; fogStart: number; fogEnd: number;
  sunDir: Vec3; sunColor: Vec3; ambient: Vec3; lightScale: number;
}
export interface GLLight { pos: Vec3; color: Vec3; range: number; }

const MAX_LIGHTS = 10;

const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec4 aCol;
layout(location=3) in float aMode;
uniform mat4 uVP;
uniform float uTime;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform float uFogStart;
uniform float uFogEnd;
uniform vec3 uLightPos[${MAX_LIGHTS}];
uniform vec3 uLightColor[${MAX_LIGHTS}];
uniform float uLightRange[${MAX_LIGHTS}];
uniform int uLightCount;
out vec3 vWorld;
out vec4 vCol;
out vec3 vLight;
out float vMode;
out float vFog;
void main() {
  vec3 p = aPos;
  if (aMode > 1.5 && aMode < 2.5) {
    p.y += sin(p.x * 2.1 + uTime * 1.7 + p.z * 1.3) * 0.045 + sin(p.x * 4.3 - uTime * 1.1 + p.z * 3.1) * 0.018;
  }
  vWorld = p;
  vCol = aCol;
  vMode = aMode;
  vec3 N = normalize(aNrm);
  vec3 light = uAmbient + uSunColor * max(dot(N, uSunDir), 0.0);
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (i >= uLightCount) break;
    vec3 L = uLightPos[i] - p;
    float d = length(L);
    float a = clamp(1.0 - d / uLightRange[i], 0.0, 1.0);
    a *= a;
    float nl = max(dot(N, L / max(d, 0.001)), 0.0) * 0.78 + 0.22;
    light += uLightColor[i] * a * nl;
  }
  vLight = light;
  vFog = smoothstep(uFogStart, uFogEnd, length(p - uCamPos));
  gl_Position = uVP * vec4(p, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec4 vCol;
in vec3 vLight;
in float vMode;
in float vFog;
uniform vec3 uFogColor;
uniform float uTime;
out vec4 outColor;
void main() {
  float alpha = vCol.a;
  if (vMode > 2.5) {
    outColor = vec4(vCol.rgb, alpha);
    return;
  }
  vec3 col;
  if (vMode > 1.5) {
    float w1 = sin(vWorld.x * 2.6 + uTime * 1.9 + vWorld.z * 1.7);
    float w2 = sin(vWorld.x * 5.1 - uTime * 1.3 + vWorld.z * 3.4);
    float ripple = smoothstep(0.55, 0.95, w1 * 0.6 + w2 * 0.4);
    vec3 base = vCol.rgb * (0.86 + 0.14 * w1);
    col = base * vLight * 0.95 + vec3(0.55, 0.78, 0.86) * ripple * 0.42;
    col = mix(col, uFogColor, vFog * 0.55);
  } else if (vMode > 0.5) {
    col = mix(vCol.rgb * 1.12, uFogColor, vFog * 0.55);
  } else {
    col = mix(vCol.rgb * vLight, uFogColor, vFog * 0.9);
  }
  outColor = vec4(col, alpha);
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`Shader compile failed: ${log}`);
  }
  return sh;
}

export class GLRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext | null;
  private prog: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private bufPos: WebGLBuffer | null = null;
  private bufNrm: WebGLBuffer | null = null;
  private bufCol: WebGLBuffer | null = null;
  private bufMode: WebGLBuffer | null = null;
  private bufIdx: WebGLBuffer | null = null;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private renderScale = 1;
  private frameMs = 16;
  private lastDraw = 0;
  private sampleN = 0;
  private lastW = 0;
  private lastH = 0;
  private lastDpr = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    let gl: WebGL2RenderingContext | null = null;
    try { gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' }); }
    catch { gl = null; }
    this.gl = gl;
    if (!gl) return;
    try {
      const vs = compile(gl, gl.VERTEX_SHADER, VERT), fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
      const prog = gl.createProgram()!;
      gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link failed');
      gl.deleteShader(vs); gl.deleteShader(fs);
      this.prog = prog;
      for (const n of ['uVP', 'uTime', 'uCamPos', 'uSunDir', 'uSunColor', 'uAmbient', 'uFogColor', 'uFogStart', 'uFogEnd', 'uLightPos', 'uLightColor', 'uLightRange', 'uLightCount']) {
        this.u[n] = gl.getUniformLocation(prog, n);
      }
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      this.bufPos = gl.createBuffer(); this.bufNrm = gl.createBuffer(); this.bufCol = gl.createBuffer(); this.bufMode = gl.createBuffer(); this.bufIdx = gl.createBuffer();
      const bind = (buf: WebGLBuffer | null, loc: number, size: number) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      };
      bind(this.bufPos, 0, 3); bind(this.bufNrm, 1, 3); bind(this.bufCol, 2, 4); bind(this.bufMode, 3, 1);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufIdx);
      gl.bindVertexArray(null);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    } catch (err) {
      console.error('Odyssey 3D renderer failed to start:', err);
      this.prog = null;
    }
  }

  resize(w: number, h: number, dpr: number): void {
    if (w !== this.lastW || h !== this.lastH || dpr !== this.lastDpr) {
      this.lastW = w; this.lastH = h; this.lastDpr = dpr;
      this.renderScale = 1; this.frameMs = 16; this.sampleN = 0;
    }
    const eff = Math.min(dpr, 1.5) * this.renderScale;
    const cw = Math.max(1, Math.floor(w * eff)), ch = Math.max(1, Math.floor(h * eff));
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
  }

  draw(batch: Batch, viewProj: Mat4, eye: Vec3, preset: AmbientPreset, lights: GLLight[], time: number, w: number, h: number, dpr: number): void {
    const gl = this.gl;
    if (!gl || !this.prog || !this.vao) return;
    // Adaptive scene resolution: when frames are slow (software GL or weak GPUs), lower the
    // WebGL pixel count while the HUD overlay stays sharp. Fast GPUs keep full resolution.
    const now = performance.now();
    if (this.lastDraw > 0) {
      const dt = now - this.lastDraw;
      if (dt > 0 && dt < 200) this.frameMs = this.frameMs * 0.9 + dt * 0.1;
    }
    this.lastDraw = now;
    if (++this.sampleN >= 28) {
      this.sampleN = 0;
      if (this.frameMs > 36 && this.renderScale > 0.7) {
        this.renderScale = Math.max(0.7, this.renderScale - 0.1);
      }
    }
    this.resize(w, h, dpr);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(preset.sky[0], preset.sky[1], preset.sky[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (batch.idx.length === 0) return;

    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);
    // WebGL expects column-major matrices; the math helpers use row-major storage.
    const vpGL = new Float32Array(16);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) vpGL[c * 4 + r] = viewProj[r * 4 + c];
    gl.uniformMatrix4fv(this.u.uVP, false, vpGL);
    gl.uniform1f(this.u.uTime, time);
    gl.uniform3fv(this.u.uCamPos, eye);
    gl.uniform3fv(this.u.uSunDir, preset.sunDir);
    gl.uniform3fv(this.u.uSunColor, preset.sunColor);
    gl.uniform3fv(this.u.uAmbient, preset.ambient);
    gl.uniform3fv(this.u.uFogColor, preset.fog);
    gl.uniform1f(this.u.uFogStart, preset.fogStart);
    gl.uniform1f(this.u.uFogEnd, preset.fogEnd);

    const lp = new Float32Array(MAX_LIGHTS * 3), lc = new Float32Array(MAX_LIGHTS * 3), lr = new Float32Array(MAX_LIGHTS);
    const n = Math.min(MAX_LIGHTS, lights.length);
    for (let i = 0; i < n; i++) {
      lp[i * 3] = lights[i].pos[0]; lp[i * 3 + 1] = lights[i].pos[1]; lp[i * 3 + 2] = lights[i].pos[2];
      lc[i * 3] = lights[i].color[0]; lc[i * 3 + 1] = lights[i].color[1]; lc[i * 3 + 2] = lights[i].color[2];
      lr[i] = lights[i].range;
    }
    gl.uniform3fv(this.u.uLightPos, lp);
    gl.uniform3fv(this.u.uLightColor, lc);
    gl.uniform1fv(this.u.uLightRange, lr);
    gl.uniform1i(this.u.uLightCount, n);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(batch.pos), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufNrm); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(batch.nrm), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufCol); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(batch.col), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufMode); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(batch.mode), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufIdx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(batch.idx), gl.DYNAMIC_DRAW);
    gl.drawElements(gl.TRIANGLES, batch.idx.length, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const gl = this.gl;
    if (!gl) return;
    for (const b of [this.bufPos, this.bufNrm, this.bufCol, this.bufMode, this.bufIdx]) if (b) gl.deleteBuffer(b);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.prog) gl.deleteProgram(this.prog);
    this.prog = null;
  }
}
