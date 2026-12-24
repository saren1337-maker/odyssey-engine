/* 3D stage: camera, picking, procedural models, scene assembly and HUD overlay.
   The world uses X = east, Y = up, Z = south (tile Y). One tile is 1 world unit. */
import type {
  Ambient, AreaDef, CreatureLook, ModuleData, PlaceableKind, Tile, TileKind,
} from './types';
import {
  getBlueprint, getPlaceableBlueprint, getTriggerBlueprint, tileAt,
} from './helpers';
import {
  CAM_FOV, CAM_PITCH, CAM_YAW, seeded, tileHash, type Camera, type Pt,
} from './iso';
import {
  Batch, GLRenderer, add, cross, dot, lookAt, matMul, mul, norm, perspective, rgb, scaleCol, sub, withAlpha,
  type AmbientPreset, type GLLight, type Vec3, type Vec4,
} from './glcore';
import type { GameRuntime, RtCreature, RtObject } from './runtime';

export const LEVEL_H = 1.15;
const BASE_Z = 0.3;
const WATER_Z = 0.18;
const BOTTOM_Z = -1.75;
const MAX_LIGHTS = 10;

export function tileTopZ(t: Tile): number {
  return t.k === 'water' ? WATER_Z : BASE_Z + t.h * LEVEL_H;
}
export function groundZ(area: AreaDef, x: number, y: number): number {
  const t = tileAt(area, Math.round(x), Math.round(y));
  return t ? tileTopZ(t) : BASE_Z;
}

export function creatureHeight(style: string, scale = 1): number {
  const base: Record<string, number> = { hero: 2.42, rogue: 2.3, mage: 2.55, trooper: 2.42, brute: 2.62, villager: 2.35, construct: 2.05 };
  return (base[style] ?? 2.35) * scale;
}
export function placeableHeight(kind: PlaceableKind): number {
  const map: Record<PlaceableKind, number> = { crate: 1.05, chest: 1.0, brazier: 2.35, crystal: 2.05, terminal: 1.8, pillar: 3.7, banner: 3.65, gate: 4.65, beacon_core: 3.5 };
  return map[kind] ?? 1.5;
}

/* ------------------------------- camera -------------------------------- */

export interface ViewInfo {
  eye: Vec3; target: Vec3; forward: Vec3; right: Vec3; up: Vec3;
  dist: number; aspect: number; tanV: number; viewProj: number[];
}

export function fitDistance(area: AreaDef, cam: Camera, width: number, height: number): number {
  const aspect = Math.max(0.2, width / Math.max(1, height));
  const tanV = Math.tan(CAM_FOV / 2);
  const sinP = Math.max(0.3, Math.sin(cam.pitch));
  const dw = (area.width * 0.6) / (tanV * aspect);
  const dd = (area.height * 0.55 * sinP) / tanV + 4.5;
  return Math.max(dw, dd, 7) / Math.max(0.15, cam.zoom);
}

export function computeView(area: AreaDef, cam: Camera, width: number, height: number): ViewInfo {
  const aspect = Math.max(0.2, width / Math.max(1, height));
  const tanV = Math.tan(CAM_FOV / 2);
  const dist = fitDistance(area, cam, width, height);
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  const target: Vec3 = [cam.x, groundZ(area, cam.x, cam.y) + 0.85, cam.y];
  const eye: Vec3 = [target[0] + Math.sin(cam.yaw) * cp * dist, target[1] + sp * dist, target[2] + Math.cos(cam.yaw) * cp * dist];
  const forward = norm(sub(target, eye));
  const up0: Vec3 = [0, 1, 0];
  const right = norm(cross(forward, up0));
  const up = cross(right, forward);
  const view = lookAt(eye, target, up0);
  const proj = perspective(CAM_FOV, aspect, 0.1, 410);
  const viewProj = matMul(proj, view);
  return { eye, target, forward, right, up, dist, aspect, tanV, viewProj };
}

export interface ScreenPoint { x: number; y: number; visible: boolean; }

/** Project a world point. Arguments after the camera are world X, up Y and world Z (tile Y). */
export function projectWorld(cam: Camera, area: AreaDef, X: number, Y: number, Z: number, width: number, height: number): ScreenPoint {
  const v = computeView(area, cam, width, height);
  const m = v.viewProj;
  const cx = m[0] * X + m[1] * Y + m[2] * Z + m[3];
  const cy = m[4] * X + m[5] * Y + m[6] * Z + m[7];
  const cw = m[12] * X + m[13] * Y + m[14] * Z + m[15];
  if (cw <= 0.0001) return { x: -9999, y: -9999, visible: false };
  return { x: (cx / cw * 0.5 + 0.5) * width, y: (1 - (cy / cw * 0.5 + 0.5)) * height, visible: true };
}

/** Screen position of a tile point, lifted by extraHeight above the tile top. */
export function projectPoint(area: AreaDef, cam: Camera, tileX: number, tileY: number, extraHeight: number, width: number, height: number): ScreenPoint {
  return projectWorld(cam, area, tileX, groundZ(area, tileX, tileY) + extraHeight, tileY, width, height);
}

function rayFromScreen(area: AreaDef, cam: Camera, sx: number, sy: number, w: number, h: number, v = computeView(area, cam, w, h)): { origin: Vec3; dir: Vec3 } {
  const nx = (sx / w) * 2 - 1, ny = 1 - (sy / h) * 2;
  const dir = norm(add(add(v.forward, mul(v.right, nx * v.tanV * v.aspect)), mul(v.up, ny * v.tanV)));
  return { origin: v.eye, dir };
}

function raySlab(o: number, d: number, lo: number, hi: number, tmin: number, tmax: number): [number, number] | null {
  if (Math.abs(d) < 1e-9) return (o < lo || o > hi) ? null : [tmin, tmax];
  let a = (lo - o) / d, b = (hi - o) / d;
  if (a > b) { const t = a; a = b; b = t; }
  const nmin = Math.max(tmin, a), nmax = Math.min(tmax, b);
  return nmin > nmax ? null : [nmin, nmax];
}

function rayAabb(o: Vec3, d: Vec3, mn: Vec3, mx: Vec3): number | null {
  let tmin = -Infinity, tmax = Infinity;
  for (let i = 0; i < 3; i++) {
    const r = raySlab(o[i], d[i], mn[i], mx[i], tmin, tmax);
    if (!r) return null;
    tmin = r[0]; tmax = r[1];
  }
  if (tmax < 0) return null;
  return tmin >= 0 ? tmin : tmax;
}

/** Pick the terrain tile under a screen point by intersecting the ray with 3D tile columns. */
export function pickTile3D(area: AreaDef, cam: Camera, sx: number, sy: number, w: number, h: number): Pt | null {
  if (w <= 0 || h <= 0) return null;
  const v = computeView(area, cam, w, h);
  const { origin, dir } = rayFromScreen(area, cam, sx, sy, w, h, v);
  let best: { x: number; y: number; t: number } | null = null;
  for (let y = 0; y < area.height; y++) {
    for (let x = 0; x < area.width; x++) {
      const t = area.tiles[y * area.width + x];
      if (!t) continue;
      const top = tileTopZ(t);
      const hit = rayAabb(origin, dir, [x - 0.5, BOTTOM_Z, y - 0.5], [x + 0.5, top, y + 0.5]);
      if (hit !== null && hit > 0 && (!best || hit < best.t)) best = { x, y, t: hit };
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}

export interface PickBox { x: number; y: number; radius: number; height: number; }

/** Pick the nearest 3D bounding column (creature or prop) under a screen point. */
export function pickEntity3D(area: AreaDef, cam: Camera, sx: number, sy: number, w: number, h: number, items: PickBox[]): number {
  if (w <= 0 || h <= 0 || items.length === 0) return -1;
  const v = computeView(area, cam, w, h);
  const { origin, dir } = rayFromScreen(area, cam, sx, sy, w, h, v);
  let best = -1, bestT = Infinity;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const g = groundZ(area, it.x, it.y);
    const hit = rayAabb(origin, dir, [it.x - it.radius, g - 0.05, it.y - it.radius], [it.x + it.radius, g + it.height, it.y + it.radius]);
    if (hit !== null && hit > 0 && hit < bestT) { bestT = hit; best = i; }
  }
  return best;
}

export function orbitCamera(cam: Camera, dxPx: number, dyPx: number): void {
  cam.yaw -= dxPx * 0.006;
  cam.pitch = Math.max(0.28, Math.min(1.32, cam.pitch + dyPx * 0.004));
}

/** Pan the camera target so the ground follows a screen-space drag. */
export function panCamera(area: AreaDef, cam: Camera, dxPx: number, dyPx: number, width: number, height: number): void {
  const dist = fitDistance(area, cam, width, height);
  const wpp = (2 * dist * Math.tan(CAM_FOV / 2)) / Math.max(1, height);
  const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw);
  const rx = cy, rz = -sy;                 // screen right on the ground
  const fx = -sy, fz = -cy;                // screen up (forward) on the ground
  const vf = 1 / Math.max(0.35, Math.sin(cam.pitch));
  cam.x += (-rx * dxPx + fx * dyPx * vf) * wpp;
  cam.y += (-rz * dxPx + fz * dyPx * vf) * wpp;
}

/* ------------------------------- palettes ------------------------------- */

const TILE_COLORS: Record<TileKind, string> = {
  grass: '#4f8256', moss: '#416e4c', dirt: '#8b6d4e', sand: '#b79b6c', stone: '#878680',
  wood: '#8b623e', marble: '#c6c2b8', obsidian: '#3a3654', carpet: '#8c3034', water: '#1f6a86',
};

const PRESETS: Record<Ambient, AmbientPreset> = {
  day: {
    sky: [0.24, 0.35, 0.47], fog: [0.24, 0.35, 0.47], fogStart: 34, fogEnd: 105,
    sunDir: norm([-0.42, 0.82, 0.38]), sunColor: [0.78, 0.72, 0.62], ambient: [0.42, 0.46, 0.52], lightScale: 0.75,
  },
  dusk: {
    sky: [0.10, 0.095, 0.17], fog: [0.14, 0.12, 0.21], fogStart: 26, fogEnd: 86,
    sunDir: norm([-0.78, 0.3, 0.45]), sunColor: [0.86, 0.44, 0.3], ambient: [0.32, 0.3, 0.43], lightScale: 1.15,
  },
  night: {
    sky: [0.025, 0.035, 0.08], fog: [0.035, 0.05, 0.11], fogStart: 20, fogEnd: 66,
    sunDir: norm([-0.3, 0.78, 0.4]), sunColor: [0.22, 0.3, 0.58], ambient: [0.15, 0.18, 0.3], lightScale: 1.35,
  },
  interior: {
    sky: [0.035, 0.03, 0.055], fog: [0.04, 0.034, 0.06], fogStart: 17, fogEnd: 58,
    sunDir: norm([0.3, 0.82, 0.25]), sunColor: [0.26, 0.24, 0.38], ambient: [0.25, 0.23, 0.33], lightScale: 1.3,
  },
};

function presetFor(ambient: Ambient, toolset: boolean): AmbientPreset {
  const p = PRESETS[ambient] ?? PRESETS.day;
  if (!toolset) return p;
  return { ...p, ambient: [p.ambient[0] + 0.07, p.ambient[1] + 0.07, p.ambient[2] + 0.08] as Vec3 };
}

interface Light3D { pos: Vec3; color: Vec3; range: number; }

function placeableLight(kind: PlaceableKind, x: number, gy: number, y: number): Light3D | null {
  switch (kind) {
    case 'brazier': return { pos: [x, gy + 1.85, y], color: [1.0, 0.52, 0.22], range: 7.4 };
    case 'crystal': return { pos: [x, gy + 1.05, y], color: [0.3, 0.8, 1.0], range: 5.0 };
    case 'beacon_core': return { pos: [x, gy + 2.35, y], color: [0.32, 0.86, 1.0], range: 9.5 };
    case 'terminal': return { pos: [x, gy + 1.35, y], color: [0.3, 0.85, 1.0], range: 3.6 };
    case 'gate': return { pos: [x, gy + 2.2, y], color: [0.28, 0.82, 0.95], range: 5.0 };
    default: return null;
  }
}

/* ------------------------------- terrain -------------------------------- */

function buildTerrain(b: Batch, area: AreaDef, time: number, showGrid: boolean): void {
  void time;
  for (let y = 0; y < area.height; y++) {
    for (let x = 0; x < area.width; x++) {
      const t = area.tiles[y * area.width + x];
      if (!t) continue;
      const top = tileTopZ(t);
      const x0 = x - 0.5, x1 = x + 0.5, z0 = y - 0.5, z1 = y + 0.5;
      const hsh = tileHash(x, y, 17);
      const vary = 0.92 + ((hsh % 100) / 100) * 0.16;
      const rng = seeded(tileHash(x, y, 31));
      const baseHex = TILE_COLORS[t.k] ?? '#777777';
      const base = rgb(baseHex, 1, vary);
      const topQuad = (ax: number, az: number, bx: number, bz: number, c: Vec4, mode = 0): void => {
        b.quad([ax, top, az], [ax, top, bz], [bx, top, bz], [bx, top, az], c, mode, [0, 1, 0]);
      };

      if (t.k === 'water') {
        const n = 3, step = 1 / n;
        for (let i = 0; i < n; i++) {
          for (let j = 0; j < n; j++) {
            const ax = x0 + i * step, bx = ax + step, az = z0 + j * step, bz = az + step;
            const tint = 0.86 + (((tileHash(x * 7 + i, y * 5 + j, 3) % 100) / 100) * 0.28);
            topQuad(ax, az, bx, bz, rgb(baseHex, 1, tint), 2);
          }
        }
        continue;
      }

      if (t.k === 'stone' || t.k === 'marble') {
        topQuad(x0, z0, x1, z1, scaleCol(base, 0.66));
        const g = 0.038;
        for (let i = 0; i < 2; i++) {
          for (let j = 0; j < 2; j++) {
            const ax = x0 + g + i * 0.5 + (i === 0 ? 0.008 : 0), bx = x0 + i * 0.5 + 0.5 - g + (i === 0 ? 0.008 : 0);
            const az = z0 + g + j * 0.5, bz = z0 + j * 0.5 + 0.5 - g;
            const f = 0.95 + (((tileHash(x * 3 + i, y * 3 + j, 9) % 100) / 100) * 0.12);
            topQuad(ax, az, bx, bz, scaleCol(base, f));
          }
        }
      } else if (t.k === 'carpet') {
        topQuad(x0, z0, x1, z1, base);
        const gold = rgb('#d9b25f', 0.82);
        const inset = 0.085, wdt = 0.05, yy = 0.012;
        b.quad([x0 + inset, top + yy, z0 + inset], [x0 + inset, top + yy, z1 - inset], [x0 + inset + wdt, top + yy, z1 - inset], [x0 + inset + wdt, top + yy, z0 + inset], gold, 0, [0, 1, 0]);
        b.quad([x1 - inset - wdt, top + yy, z0 + inset], [x1 - inset - wdt, top + yy, z1 - inset], [x1 - inset, top + yy, z1 - inset], [x1 - inset, top + yy, z0 + inset], gold, 0, [0, 1, 0]);
        b.quad([x0 + inset, top + yy, z0 + inset], [x1 - inset, top + yy, z0 + inset], [x1 - inset, top + yy, z0 + inset + wdt], [x0 + inset, top + yy, z0 + inset + wdt], gold, 0, [0, 1, 0]);
        b.quad([x0 + inset, top + yy, z1 - inset - wdt], [x1 - inset, top + yy, z1 - inset - wdt], [x1 - inset, top + yy, z1 - inset], [x0 + inset, top + yy, z1 - inset], gold, 0, [0, 1, 0]);
        const dg = rgb('#e3bd6c', 0.9), d = 0.2;
        const n: Vec3 = [0, 1, 0];
        b.tri([x, top + yy, y - d], [x + d, top + yy, y], [x, top + yy, y], dg, 0, n);
        b.tri([x + d, top + yy, y], [x, top + yy, y + d], [x, top + yy, y], dg, 0, n);
        b.tri([x, top + yy, y + d], [x - d, top + yy, y], [x, top + yy, y], dg, 0, n);
        b.tri([x - d, top + yy, y], [x, top + yy, y - d], [x, top + yy, y], dg, 0, n);
      } else if (t.k === 'wood') {
        for (let i = 0; i < 4; i++) {
          const az = z0 + i * 0.25, bz = az + 0.25;
          const f = 0.9 + (((tileHash(x, y * 5 + i, 4) % 100) / 100) * 0.2);
          topQuad(x0, az, x1, bz, scaleCol(base, f));
        }
        const seam = rgb('#3a2718', 0.7);
        for (let i = 1; i < 4; i++) b.strip(x0, z0 + i * 0.25, x1, z0 + i * 0.25, top + 0.012, 0.028, seam, 0);
      } else if (t.k === 'obsidian') {
        for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
          const f = 0.94 + (((tileHash(x * 2 + i, y * 2 + j, 6) % 100) / 100) * 0.13);
          topQuad(x0 + i * 0.5, z0 + j * 0.5, x0 + i * 0.5 + 0.5, z0 + j * 0.5 + 0.5, scaleCol(base, f));
        }
        const vein = rgb('#8d82c9', 0.45);
        const ax = x0 + 0.12 + rng() * 0.25, az = z0 + 0.15 + rng() * 0.3;
        b.strip(ax, az, ax + 0.28 + rng() * 0.22, az + 0.4 + rng() * 0.2, top + 0.012, 0.036, vein, 0);
        const bx = x0 + 0.55 + rng() * 0.25, bz = z0 + 0.15 + rng() * 0.2;
        b.strip(bx, bz, bx + 0.12, bz + 0.3 + rng() * 0.2, top + 0.012, 0.028, vein, 0);
      } else {
        for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
          const f = 0.94 + (((tileHash(x * 2 + i, y * 2 + j, 6) % 100) / 100) * 0.12);
          topQuad(x0 + i * 0.5, z0 + j * 0.5, x0 + i * 0.5 + 0.5, z0 + j * 0.5 + 0.5, scaleCol(base, f));
        }
        if (t.k === 'grass' || t.k === 'moss') {
          const tuft = rgb(t.k === 'moss' ? '#6fa07a' : '#7cb067');
          const count = 3;
          for (let i = 0; i < count; i++) {
            const tx = x + (rng() - 0.5) * 0.68, tz = y + (rng() - 0.5) * 0.68;
            b.cyl(tx, tz, top, 0.07, 0, 0.24 + rng() * 0.12, tuft, 4, { rot: rng() * 3 });
          }
        } else if (t.k === 'dirt' || t.k === 'sand') {
          const peb = rgb(t.k === 'sand' ? '#cbb386' : '#6e5842');
          for (let i = 0; i < 2; i++) {
            const tx = x + (rng() - 0.5) * 0.6, tz = y + (rng() - 0.5) * 0.6;
            b.box(tx, tz, top, 0.13 + rng() * 0.08, 0.045, 0.1, peb);
          }
        }
      }

      // cliff / terrace sides where a neighbour is lower
      const sideHex = (t.k === 'stone' || t.k === 'marble' || t.k === 'obsidian') ? '#4b4854' : '#6a5340';
      const sideCol = rgb(sideHex, 1, 0.82 + vary * 0.18);
      const nbr = (dx: number, dy: number): Tile | undefined => (dx < 0 || dy < 0 || dx >= area.width || dy >= area.height) ? undefined : area.tiles[dy * area.width + dx];
      const bottomOf = (nt: Tile | undefined): number => nt ? (nt.k === 'water' ? WATER_Z - 0.4 : tileTopZ(nt)) : BOTTOM_Z;
      const nPX = nbr(x + 1, y), nNX = nbr(x - 1, y), nPZ = nbr(x, y + 1), nNZ = nbr(x, y - 1);
      const bPX = bottomOf(nPX), bNX = bottomOf(nNX), bPZ = bottomOf(nPZ), bNZ = bottomOf(nNZ);
      if (top > bPX + 0.002) b.quad([x1, bPX, z1], [x1, bPX, z0], [x1, top, z0], [x1, top, z1], sideCol, 0, [1, 0, 0]);
      if (top > bNX + 0.002) b.quad([x0, bNX, z0], [x0, bNX, z1], [x0, top, z1], [x0, top, z0], sideCol, 0, [-1, 0, 0]);
      if (top > bPZ + 0.002) b.quad([x0, bPZ, z1], [x1, bPZ, z1], [x1, top, z1], [x0, top, z1], sideCol, 0, [0, 0, 1]);
      if (top > bNZ + 0.002) b.quad([x1, bNZ, z0], [x0, bNZ, z0], [x0, top, z0], [x1, top, z0], sideCol, 0, [0, 0, -1]);
    }
  }

  if (showGrid) {
    const gc = rgb('#0b1118', 0.55);
    for (let y = 0; y < area.height; y++) for (let x = 0; x < area.width; x++) {
      const t = area.tiles[y * area.width + x];
      if (!t) continue;
      const yy = tileTopZ(t) + 0.022;
      b.strip(x - 0.5, y - 0.5, x + 0.5, y - 0.5, yy, 0.03, gc, 3);
      b.strip(x - 0.5, y + 0.5, x + 0.5, y + 0.5, yy, 0.03, gc, 3);
      b.strip(x - 0.5, y - 0.5, x - 0.5, y + 0.5, yy, 0.03, gc, 3);
      b.strip(x + 0.5, y - 0.5, x + 0.5, y + 0.5, yy, 0.03, gc, 3);
    }
  }
}

function drawHoverTile(b: Batch, area: AreaDef, hover: Pt, invalid: boolean): void {
  const t = tileAt(area, hover.x, hover.y);
  if (!t) return;
  const y = tileTopZ(t) + 0.045, x = hover.x, z = hover.y, h = 0.5;
  const col = invalid ? rgb('#ff5a50') : rgb('#f6c96d');
  b.quad([x - h, y, z - h], [x - h, y, z + h], [x + h, y, z + h], [x + h, y, z - h], withAlpha(col, 0.2), 3, [0, 1, 0]);
  const lw = 0.065;
  b.strip(x - h, z - h, x + h, z - h, y + 0.01, lw, withAlpha(col, 0.95), 3);
  b.strip(x - h, z + h, x + h, z + h, y + 0.01, lw, withAlpha(col, 0.95), 3);
  b.strip(x - h, z - h, x - h, z + h, y + 0.01, lw, withAlpha(col, 0.95), 3);
  b.strip(x + h, z - h, x + h, z + h, y + 0.01, lw, withAlpha(col, 0.95), 3);
}

function drawTriggerZone(b: Batch, area: AreaDef, shape: { kind: 'circle' | 'rect'; radius?: number; width?: number; height?: number; x: number; y: number }, selected: boolean, hovered: boolean): void {
  const tx = Math.max(0, Math.min(area.width - 1, Math.round(shape.x)));
  const ty = Math.max(0, Math.min(area.height - 1, Math.round(shape.y)));
  const gy = (tileAt(area, tx, ty) ? tileTopZ(tileAt(area, tx, ty)!) : BASE_Z) + 0.04;
  const pts: [number, number][] = [];
  if (shape.kind === 'circle') {
    const r = shape.radius ?? 2;
    for (let i = 0; i < 32; i++) { const a = (i / 32) * Math.PI * 2; pts.push([shape.x + Math.cos(a) * r, shape.y + Math.sin(a) * r]); }
  } else {
    const hw = (shape.width ?? 3) / 2, hh = (shape.height ?? 3) / 2;
    pts.push([shape.x - hw, shape.y - hh], [shape.x + hw, shape.y - hh], [shape.x + hw, shape.y + hh], [shape.x - hw, shape.y + hh]);
  }
  const col = selected ? rgb('#f4cc72') : rgb('#48c9c2');
  const fillA = selected ? 0.24 : hovered ? 0.17 : 0.1;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], c = pts[(i + 1) % pts.length];
    b.tri([shape.x, gy, shape.y], [a[0], gy, a[1]], [c[0], gy, c[1]], withAlpha(col, fillA), 3, [0, 1, 0]);
  }
  const borderA = selected ? 0.95 : hovered ? 0.78 : 0.52;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], c = pts[(i + 1) % pts.length];
    b.strip(a[0], a[1], c[0], c[1], gy + 0.015, selected ? 0.085 : 0.055, withAlpha(col, borderA), 3);
  }
  if (selected) {
    // soft inner pulse ring at the centre
    b.flatRing(shape.x, shape.y, gy + 0.02, 0.42, 0.06, withAlpha(col, 0.8), 3, 20);
  }
}

/* ------------------------------- creatures ------------------------------ */

function buildCreature(b: Batch, look: CreatureLook, time: number, phase: number, moving: boolean, swing: number, flash = 0): void {
  const P = look.primary, S = look.secondary, A = look.accent;
  const skin = '#d6b08e', hair = '#3c2b21';
  const legSwing = moving ? Math.sin(time * 9 + phase) * 0.55 : 0;
  const bob = moving ? Math.abs(Math.sin(time * 9 + phase)) * 0.05 : Math.sin(time * 1.9 + phase) * 0.025;
  const sw = swing;
  const armAngle = sw > 0 ? -2.2 + sw * 2.5 : 0.08;
  const style = look.style;

  if (style === 'construct') {
    const hover = 1.15 + Math.sin(time * 2.2 + phase) * 0.12;
    b.push(0, hover, 0, Math.sin(time * 0.6 + phase) * 0.12);
    b.octa(0, 0, 0, 0.42, 0.62, 0.42, rgb(S, 1, 0.92));
    b.octa(0, 0.02, 0, 0.27, 0.43, 0.27, rgb(P, 1, 1.12));
    b.sphere(0, 0.06, 0.25, 0.14, 0.14, 0.1, rgb(A), 8, 4, { mode: 1 });
    for (let i = 0; i < 3; i++) {
      const ang = time * 1.4 + phase + i * 2.094;
      b.push(Math.cos(ang) * 0.78, Math.sin(time * 2 + i) * 0.12, Math.sin(ang) * 0.78, ang);
      b.octa(0, 0, 0, 0.1, 0.2, 0.1, rgb(i === 1 ? A : S, 1, 1.12), { mode: i === 1 ? 1 : 0 });
      b.pop();
    }
    b.pop();
    return;
  }

  const leg = (lx: number, ang: number, colorHex: string, w = 0.26, len = 0.9, boot = '#1f1c1b'): void => {
    b.push(lx, 0.96, 0);
    b.push(0, 0, 0, 0, 1, ang);
    b.box(0, 0, -len, w, len, 0.28, rgb(colorHex));
    b.box(0, 0.06, -len, w + 0.06, 0.21, 0.37, rgb(boot));
    b.pop();
    b.pop();
  };
  const arm = (side: -1 | 1, ang: number, colorHex: string, splay = 0.06, thickness = 0.2, length = 0.6, handCol = skin): void => {
    b.push(side * 0.5, 1.64, 0, 0, 1, ang, side * splay);
    b.box(0, 0, -length, thickness, length, thickness + 0.04, rgb(colorHex));
    b.sphere(0, -length - 0.03, 0.02, 0.11, 0.11, 0.11, rgb(handCol), 6, 4);
    b.pop();
  };

  b.push(0, bob, 0);
  if (style === 'hero') {
    b.box(0, -0.3, 0.42, 0.86, 1.22, 0.12, rgb(P, 1, 0.68));
    b.box(0, -0.2, 0.55, 0.55, 0.9, 0.05, rgb(P, 1, 0.9));
    leg(-0.2, legSwing, '#2e2a28'); leg(0.2, -legSwing, '#2e2a28');
    b.box(0, 0, 0.8, 0.82, 0.36, 0.5, rgb(P));
    b.box(0, 0, 1.1, 0.86, 0.66, 0.5, rgb(S));
    b.box(0, 0.27, 1.2, 0.56, 0.46, 0.08, rgb(S, 1, 1.14));
    b.box(0, 0.32, 1.23, 0.09, 0.42, 0.06, rgb(A)); b.box(0, 0.32, 1.4, 0.32, 0.08, 0.06, rgb(A));
    b.box(0, 0, 1.02, 0.9, 0.13, 0.54, rgb('#2a2522')); b.box(0, 0.29, 1.04, 0.17, 0.16, 0.08, rgb(A));
    b.sphere(-0.52, 1.66, 0, 0.25, 0.2, 0.27, rgb(S, 1, 1.1), 8, 4);
    b.sphere(0.52, 1.66, 0, 0.25, 0.2, 0.27, rgb(S, 1, 1.1), 8, 4);
    b.box(-0.52, 0, 1.7, 0.32, 0.06, 0.34, rgb(A));
    b.box(0.52, 0, 1.7, 0.32, 0.06, 0.34, rgb(A));
    b.sphere(0, 1.93, 0.02, 0.25, 0.27, 0.25, rgb(skin), 8, 5);
    b.sphere(0, 2.08, -0.04, 0.27, 0.17, 0.27, rgb(hair), 8, 4);
    b.box(0, 0.13, 2.0, 0.5, 0.07, 0.18, rgb(hair));
    b.box(0, 0.235, 1.98, 0.48, 0.075, 0.06, rgb(A, 0.95, 0.95));
    arm(-1, moving ? -legSwing * 0.55 : 0, S, 0.1);
    b.push(0.52, 1.64, 0, 0, 1, armAngle);
    b.box(0, 0, -0.6, 0.2, 0.6, 0.24, rgb(S));
    b.sphere(0, -0.63, 0.03, 0.11, 0.11, 0.11, rgb(skin), 6, 4);
    b.box(0, 0.04, -0.68, 0.075, 0.3, 0.075, rgb('#5b3b26'));
    b.box(0, 0.04, -0.46, 0.44, 0.07, 0.12, rgb(A));
    b.box(0, 0.04, -0.43, 0.12, 1.15, 0.05, rgb('#e2ebf3'));
    b.box(0, 0.04, -0.2, 0.035, 0.9, 0.06, rgb('#ffffff', 1, 1));
    b.cyl(0, 0.04, 0.72, 0.085, 0, 0.24, rgb('#e2ebf3'), 4, { rot: Math.PI / 4 });
    b.pop();
  } else if (style === 'rogue') {
    b.box(0, -0.29, 0.46, 0.82, 1.18, 0.1, rgb(P, 1, 0.68));
    b.box(0, -0.19, 0.6, 0.5, 0.86, 0.05, rgb(P, 1, 0.88));
    leg(-0.19, legSwing, '#302c2f', 0.24, 0.9, '#1b191b'); leg(0.19, -legSwing, '#302c2f', 0.24, 0.9, '#1b191b');
    b.box(0, 0, 0.85, 0.76, 0.35, 0.46, rgb(P, 1, 0.86));
    b.box(0, 0, 1.1, 0.76, 0.64, 0.46, rgb(P));
    b.box(0, 0.25, 1.24, 0.46, 0.34, 0.06, rgb(S));
    b.box(0, 0.29, 1.22, 0.1, 0.7, 0.05, rgb(A, 0.9, 0.85));
    b.box(0, 0, 1.02, 0.8, 0.12, 0.5, rgb('#262327')); b.box(0.22, 0.275, 1.04, 0.12, 0.13, 0.06, rgb(A));
    b.sphere(0, 1.95, -0.03, 0.34, 0.36, 0.34, rgb(P, 1, 0.76), 8, 5);
    b.sphere(0, 1.92, 0.19, 0.215, 0.235, 0.17, rgb(skin), 8, 4);
    b.box(0, 0.18, 2.02, 0.42, 0.075, 0.08, rgb(A));
    b.box(0, 0.3, 2.02, 0.08, 0.2, 0.05, rgb(A));
    arm(-1, moving ? -legSwing * 0.5 : -0.25, P, 0.1, 0.18, 0.58);
    b.push(0.46, 1.64, 0.04, 0, 1, -0.85 - (sw > 0 ? Math.sin(sw * Math.PI) * 0.12 : 0));
    b.box(0, 0, -0.58, 0.18, 0.56, 0.22, rgb(P, 1, 0.82));
    b.sphere(0, -0.61, 0.02, 0.1, 0.1, 0.1, rgb(skin), 6, 4);
    b.pop();
    const kick = sw > 0 ? Math.sin(sw * Math.PI) * 0.13 : 0;
    b.box(0.3, 0.12 - kick, 1.12, 0.1, 0.13, 0.56, rgb('#4a3527'));
    b.box(0.3, 0.5 - kick, 1.1, 0.12, 0.17, 0.72, rgb('#3a414b'));
    b.box(0.3, 0.96 - kick, 1.14, 0.075, 0.09, 0.42, rgb('#7e8a99'));
    b.box(0.3, 0.58 - kick, 1.29, 0.08, 0.09, 0.28, rgb('#56606c'));
    b.box(0.3, 0.42 - kick, 0.95, 0.1, 0.2, 0.13, rgb('#2a2e35'));
    b.box(0.3, 1.174 - kick, 1.15, 0.07, 0.07, 0.04, rgb(A), { mode: 1 });
  } else if (style === 'mage') {
    b.cyl(0, 0, 0.05, 0.54, 0.48, 0.14, rgb(P, 1, 0.72), 10);
    b.cyl(0, 0, 0.17, 0.51, 0.34, 1.12, rgb(P), 10);
    b.box(0, 0.3, 0.2, 0.2, 1.0, 0.05, rgb(S));
    b.cyl(0, 0, 1.0, 0.41, 0.41, 0.1, rgb(A, 1, 0.8), 10);
    b.box(0, 0, 1.33, 0.64, 0.5, 0.36, rgb(P, 1, 1.06));
    b.sphere(-0.42, 1.68, 0, 0.19, 0.15, 0.2, rgb(S, 1, 0.92), 8, 4);
    b.sphere(0.42, 1.68, 0, 0.19, 0.15, 0.2, rgb(S, 1, 0.92), 8, 4);
    b.sphere(0, 1.98, -0.03, 0.34, 0.36, 0.33, rgb(P, 1, 0.7), 8, 5);
    b.sphere(0, 1.94, 0.16, 0.2, 0.22, 0.17, rgb(skin), 8, 4);
    b.sphere(-0.075, 1.96, 0.318, 0.035, 0.032, 0.025, rgb(A), 5, 3, { mode: 1 });
    b.sphere(0.075, 1.96, 0.318, 0.035, 0.032, 0.025, rgb(A), 5, 3, { mode: 1 });
    arm(-1, moving ? -legSwing * 0.35 : -0.2, P, 0.16, 0.24, 0.55, skin);
    b.push(0.46, 1.64, 0.04, 0, 1, moving ? -0.25 : -0.65 + Math.sin(time * 1.5 + phase) * 0.06);
    b.box(0, 0, -0.55, 0.2, 0.55, 0.24, rgb(P, 1, 0.84));
    b.sphere(0, -0.58, 0.02, 0.1, 0.1, 0.1, rgb(skin), 6, 4);
    b.pop();
    b.cyl(0.68, 0.16, 0.03, 0.04, 0.04, 2.32, rgb('#6b4a2d'), 6);
    b.flatRing(0.68, 0.16, 2.33, 0.16, 0.045, rgb(A, 0.95), 1, 14);
    b.sphere(0.68, 2.45 + Math.sin(time * 2 + phase) * 0.035, 0.16, 0.155, 0.155, 0.155, rgb(A), 8, 5, { mode: 1 });
    b.sphere(0.68, 2.45 + Math.sin(time * 2 + phase) * 0.035, 0.24, 0.06, 0.06, 0.05, rgb('#ffffff'), 6, 4, { mode: 1 });
  } else if (style === 'trooper') {
    leg(-0.23, legSwing, '#3a302e', 0.29, 0.9, '#1d191b'); leg(0.23, -legSwing, '#3a302e', 0.29, 0.9, '#1d191b');
    b.box(0, 0, 0.8, 0.86, 0.36, 0.52, rgb(S, 1, 0.8));
    b.box(0, 0, 1.1, 0.92, 0.7, 0.54, rgb(S));
    b.box(0, 0.27, 1.2, 0.64, 0.5, 0.08, rgb(P));
    b.box(0, 0.325, 1.42, 0.5, 0.08, 0.06, rgb(A));
    b.box(0, 0, 1.02, 0.96, 0.13, 0.58, rgb('#221d1e')); b.box(0, 0.31, 1.04, 0.18, 0.16, 0.08, rgb(A));
    b.sphere(-0.58, 1.66, 0, 0.27, 0.21, 0.29, rgb(S, 1, 1.1), 8, 4);
    b.sphere(0.58, 1.66, 0, 0.27, 0.21, 0.29, rgb(S, 1, 1.1), 8, 4);
    b.cyl(-0.64, 0, 1.84, 0.1, 0, 0.32, rgb(S, 1, 1.28), 5);
    b.cyl(0.64, 0, 1.84, 0.1, 0, 0.32, rgb(S, 1, 1.28), 5);
    b.sphere(0, 1.97, 0.01, 0.28, 0.3, 0.28, rgb(S, 1, 1.06), 8, 5);
    b.box(0, 0.23, 1.88, 0.48, 0.26, 0.14, rgb(S, 1, 0.78));
    b.box(0, 0.255, 1.99, 0.4, 0.08, 0.04, rgb(A), { mode: 1 });
    b.cyl(0, 0.0, 2.24, 0.07, 0, 0.2, rgb(P, 1, 0.9), 4);
    arm(-1, moving ? -legSwing * 0.5 : 0, S, 0.12, 0.22, 0.58, '#2a2525');
    b.push(0.56, 1.64, 0, 0, 1, armAngle);
    b.box(0, 0, -0.6, 0.22, 0.58, 0.26, rgb(S));
    b.sphere(0, -0.63, 0.03, 0.11, 0.11, 0.11, rgb('#2a2525'), 6, 4);
    b.box(0, 0.04, -0.66, 0.08, 0.3, 0.08, rgb('#3a2a1e'));
    b.box(0, 0.04, -0.46, 0.36, 0.08, 0.13, rgb(A, 0.9, 0.8));
    b.box(0.08, 0.04, -0.42, 0.36, 0.92, 0.075, rgb('#aab4c0'));
    b.box(0.255, 0.04, -0.42, 0.055, 0.9, 0.09, rgb(A, 0.9, 0.85));
    b.pop();
  } else if (style === 'brute') {
    b.box(0, -0.34, 0.48, 1.1, 1.28, 0.14, rgb(P, 1, 0.68));
    b.box(0, -0.23, 0.64, 0.68, 0.92, 0.05, rgb(P, 1, 0.88));
    leg(-0.25, legSwing, '#3a3444', 0.36, 0.86, '#19171d'); leg(0.25, -legSwing, '#3a3444', 0.36, 0.86, '#19171d');
    b.box(0, 0, 0.78, 1.06, 0.4, 0.62, rgb(P, 1, 0.95));
    b.box(0, 0, 1.1, 1.16, 0.78, 0.68, rgb(S));
    b.box(0, 0.35, 1.2, 0.72, 0.52, 0.08, rgb(S, 1, 1.16));
    b.sphere(0, 1.48, 0.41, 0.13, 0.14, 0.07, rgb(A), 8, 4, { mode: 1 });
    b.box(0, 0, 1.02, 1.2, 0.15, 0.72, rgb('#221d24')); b.box(0, 0.385, 1.04, 0.22, 0.18, 0.08, rgb(A, 1, 0.85));
    b.sphere(-0.72, 1.7, 0, 0.34, 0.27, 0.36, rgb(S, 1, 1.1), 8, 4);
    b.sphere(0.72, 1.7, 0, 0.34, 0.27, 0.36, rgb(S, 1, 1.1), 8, 4);
    b.cyl(-0.78, 0, 1.92, 0.12, 0, 0.36, rgb(S, 1, 1.32), 5);
    b.cyl(0.78, 0, 1.92, 0.12, 0, 0.36, rgb(S, 1, 1.32), 5);
    b.sphere(0, 2.0, 0.02, 0.32, 0.34, 0.32, rgb(S, 1, 1.02), 8, 5);
    b.box(0, 0.26, 1.88, 0.5, 0.27, 0.13, rgb(S, 1, 0.72));
    b.box(0, 0.275, 2.02, 0.42, 0.08, 0.04, rgb(A), { mode: 1 });
    b.push(-0.25, 2.2, 0, 0, 1, 0, 0.62); b.cyl(0, 0, 0, 0.1, 0, 0.4, rgb('#c9b8a2'), 5); b.pop();
    b.push(0.25, 2.2, 0, 0, 1, 0, -0.62); b.cyl(0, 0, 0, 0.1, 0, 0.4, rgb('#c9b8a2'), 5); b.pop();
    arm(-1, moving ? -legSwing * 0.45 : 0, S, 0.16, 0.28, 0.62, '#2a2630');
    b.push(0.7, 1.66, 0, 0, 1, armAngle);
    b.box(0, 0, -0.62, 0.28, 0.62, 0.32, rgb(S));
    b.sphere(0, -0.66, 0.03, 0.13, 0.13, 0.13, rgb('#2a2630'), 6, 4);
    b.box(0, 0.04, -0.68, 0.1, 0.34, 0.1, rgb('#453222'));
    b.box(0, 0.04, -0.46, 0.46, 0.09, 0.14, rgb(A, 0.95, 0.8));
    b.box(0.14, 0.04, -0.42, 0.46, 1.25, 0.09, rgb('#8a94a2'));
    b.box(0.36, 0.04, -0.42, 0.065, 1.2, 0.105, rgb(A, 0.9, 0.92));
    b.pop();
  } else {
    leg(-0.18, legSwing, '#4a3a2e', 0.23, 0.86, '#2b221c'); leg(0.18, -legSwing, '#4a3a2e', 0.23, 0.86, '#2b221c');
    b.box(0, 0, 0.78, 0.8, 0.4, 0.5, rgb(P));
    b.box(0, 0.25, 0.88, 0.36, 0.74, 0.06, rgb(S));
    b.box(0, 0, 1.1, 0.76, 0.66, 0.48, rgb(P));
    b.box(0, 0.25, 1.24, 0.4, 0.38, 0.06, rgb(S));
    b.box(0, 0, 1.02, 0.8, 0.13, 0.52, rgb('#3a2c20')); b.box(0, 0.27, 1.04, 0.16, 0.15, 0.07, rgb(A, 1, 0.85));
    b.sphere(0, 1.94, 0.02, 0.25, 0.27, 0.25, rgb(skin), 8, 5);
    b.sphere(0, 2.08, -0.05, 0.27, 0.16, 0.27, rgb('#574333'), 8, 4);
    b.box(0, 0.21, 1.72, 0.32, 0.26, 0.15, rgb('#b9ad9a'));
    b.sphere(-0.44, 1.62, 0, 0.19, 0.15, 0.2, rgb(P, 1, 0.82), 8, 4);
    arm(-1, moving ? -legSwing * 0.4 : 0, P, 0.1, 0.2, 0.56);
    b.push(0.46, 1.62, 0.02, 0, 1, moving ? -0.4 : -0.75);
    b.box(0, 0, -0.56, 0.2, 0.56, 0.24, rgb(P, 1, 0.82));
    b.sphere(0, -0.59, 0.02, 0.1, 0.1, 0.1, rgb(skin), 6, 4);
    b.pop();
    b.cyl(0.64, 0.15, 0.03, 0.045, 0.045, 2.02, rgb('#5a412d'), 6);
    b.box(0.74, 0.15, 1.98, 0.28, 0.05, 0.05, rgb('#5a412d'));
    b.box(0.88, 0.15, 1.98, 0.05, 0.18, 0.05, rgb('#3a2a1e'));
    b.box(0.88, 0.15, 1.69, 0.25, 0.05, 0.25, rgb('#3a2f2a'));
    b.box(0.88, 0.15, 1.73, 0.2, 0.26, 0.2, rgb(A), { mode: 1 });
    b.box(0.88, 0.15, 2.0, 0.29, 0.06, 0.29, rgb('#3a2f2a'));
  }
  b.pop();

  if (flash > 0) {
    b.sphere(0, 1.25, 0, 0.72, 0.98, 0.72, [1, 0.78, 0.6, Math.min(0.38, flash * 1.3)], 8, 5, { mode: 3 });
  }
}

/* ------------------------------- placeables ----------------------------- */

function buildPlaceable(b: Batch, kind: PlaceableKind, time: number, phase: number): void {
  switch (kind) {
    case 'crate': {
      b.box(0, 0, 0.02, 0.9, 0.1, 0.9, rgb('#4c3220'));
      b.box(0, 0, 0.1, 0.84, 0.68, 0.84, rgb('#8a603c'), { top: rgb('#9d744c') });
      b.box(0, 0, 0.76, 0.9, 0.08, 0.9, rgb('#a47a4f'), { top: rgb('#b58a5c') });
      for (const sx of [-0.4, 0.4]) {
        b.box(sx, 0.425, 0.08, 0.1, 0.76, 0.09, rgb('#5d3c22'));
        b.box(sx, -0.425, 0.08, 0.1, 0.76, 0.09, rgb('#5d3c22'));
      }
      for (const sz of [-0.4, 0.4]) {
        b.box(0.425, sz, 0.08, 0.09, 0.76, 0.1, rgb('#5d3c22'));
        b.box(-0.425, sz, 0.08, 0.09, 0.76, 0.1, rgb('#5d3c22'));
      }
      b.box(0, 0.43, 0.16, 0.84, 0.07, 0.04, rgb('#6d4a2c'));
      b.box(0, 0.43, 0.58, 0.84, 0.07, 0.04, rgb('#6d4a2c'));
      b.box(0.43, 0, 0.35, 0.04, 0.42, 0.1, rgb('#b28e55'));
      break;
    }
    case 'chest': {
      b.box(0, 0, 0.03, 1.04, 0.54, 0.68, rgb('#7a5233'), { top: rgb('#8b603c') });
      b.box(0, 0, 0.57, 1.06, 0.26, 0.7, rgb('#94683f'), { top: rgb('#a67a4d') });
      b.box(0, 0, 0.8, 0.96, 0.08, 0.6, rgb('#a2764b'));
      for (const bx of [-0.3, 0.3]) {
        b.box(bx, 0.345, 0.05, 0.09, 0.52, 0.03, rgb('#d9a94e'));
        b.box(bx, -0.345, 0.05, 0.09, 0.52, 0.03, rgb('#d9a94e'));
        b.box(bx, 0.345, 0.57, 0.09, 0.27, 0.03, rgb('#d9a94e'));
        b.box(bx, 0, 0.83, 0.09, 0.04, 0.62, rgb('#d9a94e'));
      }
      b.box(0, 0.365, 0.46, 0.17, 0.19, 0.07, rgb('#e0b45a'));
      b.box(0, 0.405, 0.52, 0.06, 0.08, 0.04, rgb('#3a2a14'));
      for (const fx of [-0.42, 0.42]) for (const fz of [-0.25, 0.25]) b.box(fx, fz, 0, 0.14, 0.05, 0.14, rgb('#3d2818'));
      break;
    }
    case 'brazier': {
      b.cyl(0, 0, 0.02, 0.32, 0.24, 0.07, rgb('#2b2a31'), 8);
      b.cyl(0, 0, 0.07, 0.06, 0.07, 0.9, rgb('#34333c'), 6);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        b.push(Math.cos(a) * 0.2, 0.06, Math.sin(a) * 0.2, -a, 1, 0, 0.55);
        b.box(0, 0, 0, 0.07, 0.46, 0.08, rgb('#2b2a31'));
        b.pop();
      }
      b.cyl(0, 0, 0.92, 0.2, 0.47, 0.25, rgb('#383740'), 10);
      b.cyl(0, 0, 1.15, 0.5, 0.5, 0.08, rgb('#5a5663'), 10, { top: rgb('#2a1a15') });
      const fl = 0.9 + Math.sin(time * 8.5 + phase) * 0.12;
      b.cyl(0, 0, 1.2, 0.3, 0, 0.72 * fl, rgb('#ff6b2c'), 6, { mode: 1, rot: time * 2 + phase });
      b.cyl(0.02, 0.02, 1.2, 0.2, 0, 0.54 * fl, rgb('#ffb23d'), 5, { mode: 1, rot: -time * 2.4 });
      b.cyl(-0.02, -0.02, 1.2, 0.11, 0, 0.36 * fl, rgb('#fff0a6'), 4, { mode: 1, rot: time * 3 });
      for (let i = 0; i < 3; i++) {
        const k = (time * 0.7 + i * 0.37 + phase) % 1;
        b.box(Math.sin((time + i) * 3 + phase) * 0.28, Math.cos((time + i) * 2.2 + phase) * 0.22, 1.7 + k * 1.0, 0.055, 0.055, 0.055, [1, 0.72, 0.35, 0.8 * (1 - k)], { mode: 1 });
      }
      break;
    }
    case 'crystal': {
      b.cyl(0, 0, 0.02, 0.5, 0.43, 0.2, rgb('#4a5464'), 8, { top: rgb('#5b6676') });
      b.box(0.26, 0.18, 0.2, 0.26, 0.16, 0.24, rgb('#3e4756'));
      b.box(-0.24, -0.16, 0.2, 0.22, 0.13, 0.2, rgb('#434d5c'));
      const pulse = 1 + Math.sin(time * 1.8 + phase) * 0.04;
      b.push(-0.28 * pulse, 0.66 * pulse, 0.08, 0.4, 1, 0, 0.42);
      b.octa(0, 0, 0, 0.16, 0.56, 0.16, rgb('#4fa7e0'), { mode: 1 }); b.pop();
      b.push(0.3 * pulse, 0.72 * pulse, -0.06, -0.5, 1, 0, -0.36);
      b.octa(0, 0, 0, 0.16, 0.66, 0.16, rgb('#8078e6'), { mode: 1 }); b.pop();
      b.push(0, 1.05 * pulse, 0, 0.2, 1, 0, 0.07);
      b.octa(0, 0, 0, 0.23, 0.9, 0.23, rgb('#63d8ee'), { mode: 1 });
      b.octa(0, 0.08, 0.06, 0.09, 0.62, 0.09, rgb('#c8f8ff'), { mode: 1 });
      b.pop();
      b.push(0.12, 0.5, 0.3, 0.6, 1, 0, 0.55);
      b.octa(0, 0, 0, 0.11, 0.38, 0.11, rgb('#8ddff2'), { mode: 1 }); b.pop();
      for (let i = 0; i < 3; i++) {
        const k = (time * 0.25 + i * 0.33 + phase) % 1;
        b.sphere(Math.sin(i * 2.4 + time * 0.6) * 0.5, 0.7 + k * 1.2, Math.cos(i * 2.4 + time * 0.6) * 0.45, 0.035, 0.035, 0.035, [0.65, 0.92, 1, 0.85 * (1 - k)], 5, 3, { mode: 1 });
      }
      break;
    }
    case 'terminal': {
      b.box(0, 0, 0.02, 0.94, 0.12, 0.68, rgb('#202a33'));
      b.box(0, 0, 0.14, 0.7, 0.92, 0.46, rgb('#313d49'), { top: rgb('#3d4a57') });
      b.box(0, 0.235, 0.35, 0.5, 0.34, 0.04, rgb('#1c2630'));
      b.push(0, 0.1, 1.08, 0, 1, -0.24);
      b.box(0, 0, -0.26, 0.86, 0.56, 0.1, rgb('#222c36'));
      b.quad([-0.36, -0.2, 0.056], [0.36, -0.2, 0.056], [0.36, 0.2, 0.056], [-0.36, 0.2, 0.056], rgb('#3fb8d4'), 1, [0, 0, 1]);
      for (let i = 0; i < 3; i++) {
        const w = 0.18 + ((i * 0.11 + Math.sin(time * 1.4 + phase + i) * 0.06) + 0.25) * 0.5;
        b.quad([-0.3, -0.14 + i * 0.1, 0.06], [-0.3 + w, -0.14 + i * 0.1, 0.06], [-0.3 + w, -0.09 + i * 0.1, 0.06], [-0.3, -0.09 + i * 0.1, 0.06], rgb('#d6fbff'), 1, [0, 0, 1]);
      }
      if (Math.sin(time * 5 + phase) > 0) b.box(0.27, 0.06, -0.2, 0.06, 0.06, 0.02, rgb('#ffd27a'), { mode: 1 });
      b.box(0, 0.0, 0.24, 0.08, 0.08, 0.08, rgb('#f0b657'), { mode: 1 });
      b.pop();
      break;
    }
    case 'pillar': {
      const st = '#8f8a83', stD = '#625d56', stL = '#a39e96';
      b.box(0, 0, 0.02, 1.0, 0.2, 1.0, rgb(stD), { top: rgb(st) });
      b.box(0, 0, 0.22, 0.82, 0.2, 0.82, rgb(st), { top: rgb(stL) });
      b.box(0, 0, 0.42, 0.62, 2.45, 0.62, rgb(st), { top: rgb(stL) });
      for (const sx of [-0.16, 0, 0.16]) {
        b.box(sx, 0.315, 0.5, 0.06, 2.3, 0.02, rgb(stD, 1, 0.9));
        b.box(sx, -0.315, 0.5, 0.06, 2.3, 0.02, rgb(stD, 1, 0.9));
      }
      for (const sy of [1.0, 1.8]) {
        b.box(0.08, 0.34, 2.25 - sy + 0.2, 0.07, 0.18, 0.03, rgb('#68dfe6'), { mode: 1 });
        b.box(0.2, 0.34, 2.25 - sy + 0.2, 0.07, 0.18, 0.03, rgb('#68dfe6'), { mode: 1 });
        b.box(0.08, 0.34, 2.25 - sy + 0.38, 0.19, 0.05, 0.03, rgb('#68dfe6'), { mode: 1 });
        b.box(-0.34, 0, 2.25 - sy + 0.2, 0.03, 0.18, 0.07, rgb('#68dfe6'), { mode: 1 });
        b.box(0.34, 0, 2.25 - sy + 0.2, 0.03, 0.18, 0.07, rgb('#68dfe6'), { mode: 1 });
      }
      b.box(0, 0, 2.87, 0.84, 0.22, 0.84, rgb(stL), { top: rgb(st) });
      b.box(0, 0, 3.09, 1.0, 0.18, 1.0, rgb(st), { top: rgb(stL) });
      break;
    }
    case 'banner': {
      b.cyl(0, 0, 0.02, 0.3, 0.24, 0.1, rgb('#3a3940'), 8);
      b.cyl(0, 0, 0.12, 0.05, 0.045, 3.2, rgb('#4b3a2a'), 6);
      b.sphere(0, 3.38, 0, 0.11, 0.11, 0.11, rgb('#e3b75c'), 8, 4);
      b.box(0.44, 0, 3.12, 0.92, 0.07, 0.07, rgb('#4b3a2a'));
      b.sphere(0.93, 3.155, 0, 0.06, 0.06, 0.06, rgb('#e3b75c'), 6, 4);
      const segX = 4, segY = 5, ax0 = 0.14, ax1 = 0.92, ay0 = 3.08, ay1 = 1.5;
      const pt = (i: number, j: number): Vec3 => {
        const u = i / segX, v = j / segY;
        const wv = Math.sin(time * 2.1 + phase + u * 3.2 + v * 1.6) * 0.07 * u;
        return [ax0 + (ax1 - ax0) * u, ay0 + (ay1 - ay0) * v, 0.07 + wv];
      };
      const blue = rgb('#35687a'), blueD = rgb('#1f4353');
      for (let i = 0; i < segX; i++) for (let j = 0; j < segY; j++) {
        const c = j % 2 === 0 ? blue : rgb('#2d5b6c');
        b.quad(pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1), c, 0, [0, 0, 1]);
      }
      // gold border, diamond emblem and tassels
      const gold = rgb('#e3b75c');
      for (let i = 0; i < segX; i++) {
        b.quad([pt(i, 0)[0], ay0 - 0.015, 0.13], [pt(i + 1, 0)[0], ay0 - 0.015, 0.13], [pt(i + 1, 0)[0], ay0 - 0.06, 0.13], [pt(i, 0)[0], ay0 - 0.06, 0.13], gold, 0, [0, 0, 1]);
        b.quad([pt(i, segY)[0], ay1 + 0.06, 0.15], [pt(i + 1, segY)[0], ay1 + 0.06, 0.15], [pt(i + 1, segY)[0], ay1, 0.15], [pt(i, segY)[0], ay1, 0.15], gold, 0, [0, 0, 1]);
      }
      b.box(0.53, 0.16, 2.16, 0.26, 0.52, 0.03, gold);
      b.box(0.53, 0.185, 2.24, 0.14, 0.36, 0.03, rgb('#24495a'));
      for (const tx of [0.25, 0.53, 0.81]) {
        b.box(tx, 0.14, 1.36, 0.035, 0.16, 0.035, gold);
        b.sphere(tx, 1.33, 0.14, 0.055, 0.07, 0.055, gold, 5, 3);
      }
      break;
    }
    case 'gate': {
      const st = '#6c6b76', stD = '#4a4952', stL = '#8a8893';
      b.box(0, 0, 0.02, 3.25, 0.22, 1.15, rgb(stD), { top: rgb(st) });
      b.box(0, 0, 0.24, 2.85, 0.22, 0.95, rgb(st), { top: rgb(stL) });
      for (const sx of [-1.08, 1.08]) {
        b.box(sx, 0, 0.46, 0.72, 0.3, 0.82, rgb(stD), { top: rgb(st) });
        b.box(sx, 0, 0.76, 0.56, 2.55, 0.64, rgb(st), { top: rgb(stL) });
        b.box(sx, 0, 3.31, 0.74, 0.24, 0.8, rgb(stL), { top: rgb(st) });
        b.box(sx, 0.33, 3.55, 0.56, 0.22, 0.64, rgb(stD), { top: rgb(stL) });
        for (const ry of [1.5, 2.2, 2.9]) {
          b.box(sx - 0.08, 0.335, ry, 0.09, 0.22, 0.04, rgb('#66e0e8'), { mode: 1 });
          b.box(sx + 0.08, 0.335, ry, 0.09, 0.22, 0.04, rgb('#66e0e8'), { mode: 1 });
        }
      }
      // stepped stone arch
      b.box(0, 0, 3.55, 2.9, 0.42, 0.72, rgb(stD), { top: rgb(stL) });
      b.push(-0.86, 4.06, 0, 0, 1, 0, 0.36); b.box(0, 0, 0, 0.92, 0.34, 0.68, rgb(st)); b.pop();
      b.push(0.86, 4.06, 0, 0, 1, 0, -0.36); b.box(0, 0, 0, 0.92, 0.34, 0.68, rgb(st)); b.pop();
      b.box(0, 0, 4.12, 1.24, 0.38, 0.7, rgb(st), { top: rgb(stL) });
      b.box(0, 0.38, 4.05, 0.34, 0.44, 0.12, rgb(stL));
      b.octa(0, 4.44, 0.46, 0.11, 0.17, 0.07, rgb('#7cecf4'), { mode: 1 });
      // portal plane and swirling energy
      const glow = 0.82 + Math.sin(time * 2.2 + phase) * 0.12;
      b.quad([-0.76, 0.5, 0.04], [0.76, 0.5, 0.04], [0.76, 3.52, 0.04], [-0.76, 3.52, 0.04], rgb('#061a24'), 1, [0, 0, 1]);
      b.quad([-0.56, 0.72, 0.055], [0.56, 0.72, 0.055], [0.5, 3.28, 0.055], [-0.5, 3.28, 0.055], [0.12, 0.55, 0.65, 0.5 * glow], 1, [0, 0, 1]);
      b.push(0, 2.0, 0.075, 0, 1, Math.PI / 2);
      for (let i = 0; i < 3; i++) {
        b.push(0, 0, 0, 0, 1, 0, time * (i % 2 === 0 ? 0.7 : -0.6) + i);
        b.flatRing(0, 0, 0, 0.52 + i * 0.2, 0.075, rgb(i === 1 ? '#8ff4ff' : '#4fd6e6', 0.85 * glow), 1, 22);
        b.pop();
      }
      b.pop();
      b.sphere(0, 2.0, 0.09, 0.16 + Math.sin(time * 3 + phase) * 0.03, 0.22, 0.06, rgb('#c9fbff', 0.9), 8, 4, { mode: 1 });
      break;
    }
    case 'beacon_core': {
      const dk = '#454153', md = '#5c586e', lt = '#746f8a';
      b.cyl(0, 0, 0.02, 1.22, 1.12, 0.24, rgb(dk), 10, { top: rgb(md) });
      b.cyl(0, 0, 0.26, 0.86, 0.8, 0.22, rgb(md), 10, { top: rgb(lt) });
      b.flatRing(0, 0, 0.492, 0.96, 0.075, rgb('#66e3ee', 0.85), 1, 28);
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2 + Math.PI / 4;
        b.push(Math.cos(a) * 0.86, 0.49, Math.sin(a) * 0.86, -a);
        b.box(0, 0, 0, 0.14, 0.34, 0.14, rgb('#3e3a4b'), { top: rgb('#6a6580') });
        b.sphere(0, 0, 0.38, 0.055, 0.055, 0.055, rgb('#7cebf5'), 6, 3, { mode: 1 });
        b.pop();
      }
      b.cyl(0, 0, 0.48, 0.55, 0.4, 0.5, rgb('#3e3949'), 8, { top: rgb('#55506a') });
      b.box(0, 0, 0.98, 0.46, 0.8, 0.46, rgb('#59546a'), { top: rgb('#746f8a') });
      for (const sx of [-0.25, 0.25]) for (const sz of [-0.25, 0.25]) {
        b.push(sx, 1.78, sz, 0, 1, sz > 0 ? -0.4 : 0.4, sx > 0 ? -0.35 : 0.35);
        b.box(0, 0, 0, 0.1, 0.42, 0.1, rgb('#7e7994'));
        b.pop();
      }
      const bob = Math.sin(time * 1.7 + phase) * 0.13;
      const cy = 2.5 + bob;
      const pulse = 1 + Math.sin(time * 2.4 + phase) * 0.05;
      b.octa(0, cy, 0, 0.36 * pulse, 0.74, 0.36 * pulse, rgb('#43c6e0'), { mode: 1 });
      b.octa(0, cy + 0.03, 0, 0.2, 0.52, 0.2, rgb('#b8f7ff'), { mode: 1 });
      b.octa(0, cy, 0.0, 0.11, 0.34, 0.11, rgb('#ffffff'), { mode: 1 });
      for (let i = 0; i < 2; i++) {
        b.push(0, cy + 0.02, 0, time * (i === 0 ? 0.8 : -0.6) + i * 1.2, 1, i === 0 ? 1.12 : 1.0, i === 0 ? 0.18 : -0.22);
        b.flatRing(0, 0, 0, 0.88 + i * 0.2, 0.065, rgb(i === 0 ? '#eac36c' : '#78e8f5', 0.95), 1, 30);
        b.pop();
      }
      for (let i = 0; i < 6; i++) {
        const k = (time * 0.16 + i * 0.17 + phase) % 1;
        const a = i * 1.05 + time * 0.5;
        b.sphere(Math.cos(a) * (0.55 + i * 0.05), 1.9 + k * 1.7, Math.sin(a) * (0.55 + i * 0.05), 0.045, 0.045, 0.045, [0.7, 0.94, 1, 0.9 * (1 - k)], 6, 3, { mode: 1 });
      }
      break;
    }
  }
}

/* --------------------------- scene assembly ----------------------------- */

interface PillOpts { bg?: string; border?: string; color?: string; bold?: boolean; mono?: boolean; }
interface Label3D { x: number; yAbs: number; z: number; text: string; opts: PillOpts; }

export interface DrawParams3D {
  mode: 'toolset' | 'play';
  module: ModuleData;
  area: AreaDef;
  cam: Camera;
  width: number;
  height: number;
  dpr: number;
  time: number;
  runtime?: GameRuntime | null;
  selectedInstanceId?: string | null;
  hoverInstanceId?: string | null;
  hoverTile?: Pt | null;
  hoverInvalid?: boolean;
  showGrid?: boolean;
  hoverRuntimeRef?: string | null;
}

interface AngleWrap { x: number; y: number; yaw: number; }

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/* ------------------------------ 2D overlay ------------------------------ */

function rrect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y); ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr); ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr); ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}
function fillRR(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string, lw = 1): void {
  rrect(ctx, x, y, w, h, r);
  ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const trial = cur ? cur + ' ' + w : w;
    if (ctx.measureText(trial).width > maxWidth && cur) { lines.push(cur); cur = w; } else cur = trial;
  }
  if (cur) lines.push(cur);
  return lines;
}
function drawSpeech(ctx: CanvasRenderingContext2D, sx: number, sy: number, text: string): void {
  ctx.save();
  ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
  const lines = wrapText(ctx, text, 190);
  let maxW = 0;
  for (const l of lines) maxW = Math.max(maxW, ctx.measureText(l).width);
  const bw = Math.max(56, maxW + 22), bh = 12 + lines.length * 14;
  const bx = Math.round(sx - bw / 2), by = Math.round(sy - bh - 8);
  fillRR(ctx, bx, by, bw, bh, 6, 'rgba(9,13,19,0.95)', 'rgba(226,184,104,0.75)', 1);
  ctx.fillStyle = 'rgba(9,13,19,0.95)';
  ctx.beginPath(); ctx.moveTo(sx - 5, by + bh - 0.5); ctx.lineTo(sx, by + bh + 6); ctx.lineTo(sx + 5, by + bh - 0.5); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(226,184,104,0.75)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(sx - 5, by + bh); ctx.lineTo(sx, by + bh + 6); ctx.lineTo(sx + 5, by + bh); ctx.stroke();
  ctx.fillStyle = '#f2e9d6'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  lines.forEach((l, i) => ctx.fillText(l, bx + 11, by + 7 + i * 14));
  ctx.restore();
}
function drawPill(ctx: CanvasRenderingContext2D, sx: number, anchorY: number, text: string, opts: PillOpts = {}): void {
  ctx.save();
  ctx.font = `${opts.bold ? '700' : '600'} 10.5px ${opts.mono ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : 'ui-sans-serif, system-ui, sans-serif'}`;
  const w = Math.ceil(ctx.measureText(text).width) + 16;
  const h = 19;
  const bx = Math.round(sx - w / 2), by = Math.round(anchorY - h);
  fillRR(ctx, bx, by, w, h, 5, opts.bg ?? 'rgba(9,13,19,0.9)', opts.border ?? 'rgba(130,150,170,0.35)', 1);
  ctx.fillStyle = opts.color ?? '#e9e2d2'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, sx, by + h / 2 + 0.5);
  ctx.restore();
}

/* ------------------------------- Stage3D -------------------------------- */

export class Stage3D {
  private readonly glCanvas: HTMLCanvasElement;
  private readonly overlay: HTMLCanvasElement;
  private readonly octx: CanvasRenderingContext2D | null;
  private readonly renderer: GLRenderer;
  private readonly facing = new Map<string, AngleWrap>();
  private w = 1; private h = 1;

  constructor(glCanvas: HTMLCanvasElement, overlay: HTMLCanvasElement) {
    this.glCanvas = glCanvas;
    this.overlay = overlay;
    this.octx = overlay.getContext('2d');
    this.renderer = new GLRenderer(glCanvas);
  }

  resize(w: number, h: number, dpr: number): void {
    this.w = Math.max(1, w); this.h = Math.max(1, h);
    this.renderer.resize(w, h, dpr);
    const ow = Math.max(1, Math.floor(w * dpr)), oh = Math.max(1, Math.floor(h * dpr));
    if (this.overlay.width !== ow || this.overlay.height !== oh) { this.overlay.width = ow; this.overlay.height = oh; }
  }

  dispose(): void { this.renderer.dispose(); }

  render(p: DrawParams3D): void {
    if (p.width <= 0 || p.height <= 0) return;
    this.resize(p.width, p.height, p.dpr);
    const v = computeView(p.area, p.cam, p.width, p.height);
    const preset = presetFor(p.area.ambient, p.mode === 'toolset');
    const b = new Batch();
    const triggerLabels: Label3D[] = [];
    const labels: Label3D[] = [];
    const rawLights: Light3D[] = [];
    const time = p.time;
    const area = p.area;
    const rt = p.runtime ?? null;

    buildTerrain(b, area, time, !!p.showGrid);

    if (p.mode === 'toolset') {
      /* triggers: fill + outline first, labels stored separately */
      for (const inst of area.instances) {
        if (inst.kind !== 'trigger') continue;
        const bp = getTriggerBlueprint(p.module, inst.blueprintId);
        if (!bp) continue;
        const sel = p.selectedInstanceId === inst.id, hov = p.hoverInstanceId === inst.id;
        drawTriggerZone(b, area, { kind: bp.shape, radius: bp.radius, width: bp.width, height: bp.height, x: inst.x, y: inst.y }, sel, hov);
        const gy = groundZ(area, inst.x, inst.y);
        triggerLabels.push({
          x: inst.x, yAbs: gy + 1.05, z: inst.y, text: (sel ? '◆ ' : '') + inst.tag,
          opts: { mono: true, color: sel ? '#f3d58a' : '#9edfe0', border: sel ? 'rgba(232,188,102,0.9)' : 'rgba(72,201,194,0.55)', bg: 'rgba(8,18,22,0.88)' },
        });
      }

      for (const inst of area.instances) {
        const bp = getBlueprint(p.module, inst.blueprintId);
        if (!bp) continue;
        if (inst.kind === 'trigger') continue;
        const gy = groundZ(area, inst.x, inst.y);
        const sel = p.selectedInstanceId === inst.id, hov = p.hoverInstanceId === inst.id;
        if (inst.kind === 'waypoint') {
          const col = sel ? rgb('#f5d383') : rgb('#caa14e');
          b.push(inst.x, gy + 0.02, inst.y, 0);
          b.flatRing(0, 0, 0, 0.55, 0.07, sel ? rgb('#f4cc72', 0.95) : rgb('#ffffff', 0.35), 3, 24);
          b.cyl(0, 0, 0, 0.05, 0.04, 2.35, rgb('#d9b15c'), 6);
          b.box(0.33, 0, 1.98, 0.62, 0.4, 0.055, col);
          b.box(0.33, 0, 2.32, 0.66, 0.06, 0.065, rgb('#f1d48f'));
          b.sphere(0, 2.42, 0, 0.08, 0.08, 0.08, rgb('#f2c768'), 6, 4);
          b.pop();
          labels.push({ x: inst.x, yAbs: gy + 2.74, z: inst.y, text: inst.tag, opts: { mono: true, bold: true, color: sel ? '#ffe4a3' : '#e9d6a8', border: sel ? 'rgba(236,192,102,0.9)' : 'rgba(160,140,90,0.5)' } });
        } else if (inst.kind === 'creature' && bp.kind === 'creature') {
          const sc = bp.scale || 1;
          const top = gy + creatureHeight(bp.look.style, sc);
          b.push(inst.x, gy + 0.02, inst.y, 0);
          b.discY(0, 0, 0, 0.52 * sc, [0, 0, 0, 0.34], 3, 20);
          b.pop();
          b.push(inst.x, gy, inst.y, p.cam.yaw, sc);
          buildCreature(b, bp.look, time, 1.7 + inst.x, false, 0, 0);
          b.pop();
          b.push(inst.x, gy + 0.03, inst.y, 0);
          if (bp.faction === 'hostile' && !sel && !hov) b.flatRing(0, 0, 0, 0.6 * sc, 0.07, rgb('#ff5a46', 0.5), 3, 24);
          if (sel) b.flatRing(0, 0, 0, 0.68 * sc, 0.09, rgb('#f4cc72', 0.95), 3, 28);
          else if (hov) b.flatRing(0, 0, 0, 0.68 * sc, 0.08, rgb('#ffffff', 0.55), 3, 28);
          b.pop();
          if (sel || hov) labels.push({
            x: inst.x, yAbs: top + 0.28, z: inst.y, text: `${bp.name}  ·  ${inst.tag}`,
            opts: { bold: true, color: sel ? '#ffe4a3' : '#e8e2d4', border: sel ? 'rgba(236,192,102,0.9)' : 'rgba(140,155,170,0.5)' },
          });
        } else if (inst.kind === 'placeable' && bp.kind === 'placeable') {
          const kind = bp.placeableKind;
          const top = gy + placeableHeight(kind);
          const l = placeableLight(kind, inst.x, gy, inst.y); if (l) rawLights.push(l);
          b.push(inst.x, gy + 0.02, inst.y, 0);
          b.discY(0, 0, 0, kind === 'beacon_core' || kind === 'gate' ? 1.0 : 0.56, [0, 0, 0, 0.3], 3, 20);
          b.pop();
          b.push(inst.x, gy, inst.y);
          buildPlaceable(b, kind, time, inst.x * 1.3 + inst.y * 0.7);
          b.pop();
          b.push(inst.x, gy + 0.03, inst.y, 0);
          const rr = kind === 'beacon_core' || kind === 'gate' ? 1.08 : 0.74;
          if (sel) b.flatRing(0, 0, 0, rr, 0.1, rgb('#f4cc72', 0.95), 3, 28);
          else if (hov) b.flatRing(0, 0, 0, rr, 0.08, rgb('#ffffff', 0.55), 3, 28);
          b.pop();
          if (sel || hov) labels.push({
            x: inst.x, yAbs: top + 0.25, z: inst.y, text: `${bp.name}  ·  ${inst.tag}`,
            opts: { bold: true, color: sel ? '#ffe4a3' : '#e8e2d4', border: sel ? 'rgba(236,192,102,0.9)' : 'rgba(140,155,170,0.5)' },
          });
        }
      }
      if (p.hoverTile) drawHoverTile(b, area, p.hoverTile, !!p.hoverInvalid);
    } else if (rt) {
      const areaRt = rt.areas[rt.currentAreaId];
      const addCreature = (c: RtCreature): void => {
        if (!c.alive) return;
        const gy = groundZ(area, c.x, c.y);
        const h = creatureHeight(c.look.style, c.scale);
        const top = gy + h;
        // smooth facing from movement delta
        const prev = this.facing.get(c.id);
        let yaw = prev ? prev.yaw : p.cam.yaw;
        if (prev) {
          const dx = c.x - prev.x, dz = c.y - prev.y, d = Math.hypot(dx, dz);
          if (d > 2.5) yaw = Math.atan2(dx, dz);
          else if (d > 0.004) yaw = prev.yaw + wrapAngle(Math.atan2(dx, dz) - prev.yaw) * Math.min(1, d * 16);
        }
        this.facing.set(c.id, { x: c.x, y: c.y, yaw });
        const sel = rt.partyAttackTargetRef === `@${c.id}`;
        const hov = p.hoverRuntimeRef === `@${c.id}`;
        const selectedParty = rt.selectedPartyRef === `@${c.id}`;
        b.push(c.x, gy + 0.02, c.y, 0);
        b.discY(0, 0, 0, 0.52 * c.scale, [0, 0, 0, 0.36], 3, 20);
        b.pop();
        b.push(c.x, gy, c.y, yaw, c.scale);
        buildCreature(b, c.look, time, c.id.length + c.x * 1.7 + c.y * 0.9, c.moving, c.swing > 0 ? 1 - c.swing / 0.24 : 0, c.hitFlash);
        b.pop();
        b.push(c.x, gy + 0.03, c.y, 0);
        const rr = 0.68 * c.scale;
        if (sel) b.flatRing(0, 0, 0, rr, 0.095, rgb('#ff5c4e', 0.95), 3, 28, true);
        if (selectedParty) b.flatRing(0, 0, 0, rr + (sel ? 0.09 : 0), 0.085, rgb('#f4c96a', 0.95), 3, 28);
        else if (c.isLeader && c.faction === 'party') b.flatRing(0, 0, 0, rr, 0.07, rgb('#6ddce1', 0.6), 3, 28);
        if (hov) b.flatRing(0, 0, 0, rr + 0.12, 0.07, c.faction === 'hostile' ? rgb('#ff8068', 0.85) : rgb('#ffffff', 0.68), 3, 28);
        b.pop();
        const bp = rt.bpOf(c);
        if (bp && (bp.questMarker || hov)) {
          labels.push({
            x: c.x, yAbs: top + 0.3, z: c.y,
            text: (bp.questMarker ? '◆ ' : '') + bp.name + (c.faction === 'hostile' && hov ? `  ·  ${c.hp}/${c.maxHp} HP` : ''),
            opts: {
              bold: true, color: bp.questMarker ? '#f4d488' : c.faction === 'hostile' ? '#ffb3a6' : '#e7f2f5',
              border: c.faction === 'hostile' ? 'rgba(255,120,100,0.5)' : 'rgba(200,170,100,0.5)', bg: 'rgba(9,13,19,0.86)',
            },
          });
        } else if (hov) {
          labels.push({ x: c.x, yAbs: top + 0.3, z: c.y, text: `${c.name}  ·  ${c.hp}/${c.maxHp} HP`, opts: { bold: true, color: '#f2ead8', bg: 'rgba(9,13,19,0.86)' } });
        }
      };
      const addObject = (o: RtObject): void => {
        if (!o.alive || o.kind !== 'placeable') return;
        const bp = getPlaceableBlueprint(p.module, o.blueprintId);
        if (!bp) return;
        const kind = bp.placeableKind;
        const gy = groundZ(area, o.x, o.y);
        const top = gy + placeableHeight(kind);
        const hov = p.hoverRuntimeRef === `@${o.id}`;
        const l = placeableLight(kind, o.x, gy, o.y); if (l) rawLights.push(l);
        b.push(o.x, gy + 0.02, o.y, 0);
        b.discY(0, 0, 0, kind === 'beacon_core' || kind === 'gate' ? 1.0 : 0.56, [0, 0, 0, 0.32], 3, 20);
        b.pop();
        b.push(o.x, gy, o.y);
        buildPlaceable(b, kind, time, o.x * 1.3 + o.y * 0.7);
        b.pop();
        if (hov) {
          b.push(o.x, gy + 0.03, o.y, 0);
          b.flatRing(0, 0, 0, kind === 'beacon_core' || kind === 'gate' ? 1.15 : 0.78, 0.08, bp.usable ? rgb('#78e8f0', 0.92) : rgb('#ffffff', 0.5), 3, 28);
          b.pop();
        }
        if (bp.questMarker) {
          labels.push({ x: o.x, yAbs: top + 0.26, z: o.y, text: '◆ ' + bp.name, opts: { bold: true, color: '#f4d488', border: 'rgba(200,170,100,0.5)', bg: 'rgba(9,13,19,0.86)' } });
        } else if (hov && o.speech === undefined) {
          labels.push({ x: o.x, yAbs: top + 0.26, z: o.y, text: bp.name + (bp.usable ? '  ·  interact' : ''), opts: { bold: true, color: bp.usable ? '#dff6f8' : '#e8e2d4', border: bp.usable ? 'rgba(120,232,240,0.5)' : 'rgba(140,155,170,0.5)', bg: 'rgba(9,13,19,0.88)' } });
        }
      };
      for (const c of rt.party) addCreature(c);
      if (areaRt) {
        for (const c of areaRt.creatures) addCreature(c);
        for (const o of areaRt.objects) addObject(o);
      }
      // prune facing entries for actors that no longer exist
      if (this.facing.size > 80) this.facing.clear();
    }

    // nearest lights to the camera target first
    rawLights.sort((a, l) => {
      const da = (a.pos[0] - p.cam.x) ** 2 + (a.pos[2] - p.cam.y) ** 2;
      const db = (l.pos[0] - p.cam.x) ** 2 + (l.pos[2] - p.cam.y) ** 2;
      return da - db;
    });
    const ls = preset.lightScale;
    const lights: GLLight[] = rawLights.slice(0, MAX_LIGHTS).map(l => ({
      pos: l.pos, range: l.range,
      color: [l.color[0] * ls, l.color[1] * ls, l.color[2] * ls] as Vec3,
    }));
    this.renderer.draw(b, v.viewProj, v.eye, preset, lights, time, p.width, p.height, p.dpr);
    this.drawOverlay(p, preset, triggerLabels, labels);
  }

  private drawOverlay(p: DrawParams3D, preset: AmbientPreset, triggerLabels: Label3D[], labels: Label3D[]): void {
    const ctx = this.octx;
    if (!ctx) return;
    const { width: W, height: H, dpr, area, cam, mode } = p;
    const rt = p.runtime ?? null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // atmospheric screen wash for mood
    if (area.ambient === 'dusk' && mode === 'play') {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, 'rgba(54,34,92,0.20)'); g.addColorStop(0.55, 'rgba(40,26,60,0.08)'); g.addColorStop(1, 'rgba(120,60,40,0.12)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    } else if (area.ambient === 'interior' && mode === 'play') {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, 'rgba(12,8,24,0.28)'); g.addColorStop(1, 'rgba(10,6,20,0.12)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }

    // interaction bolts
    if (rt && rt.bolts.length) {
      ctx.save(); ctx.lineCap = 'round';
      for (const bolt of rt.bolts) {
        const y1 = groundZ(area, bolt.x1, bolt.y1) + 1.35, y2 = groundZ(area, bolt.x2, bolt.y2) + 1.35;
        const a = projectWorld(cam, area, bolt.x1, y1, bolt.y1, W, H);
        const c = projectWorld(cam, area, bolt.x2, y2, bolt.y2, W, H);
        if (!a.visible || !c.visible) continue;
        const t = Math.max(0, Math.min(1, bolt.t));
        const hx = a.x + (c.x - a.x) * t, hy = a.y + (c.y - a.y) * t;
        const tt = Math.max(0, t - 0.3);
        const tx = a.x + (c.x - a.x) * tt, ty = a.y + (c.y - a.y) * tt;
        ctx.globalCompositeOperation = 'lighter';
        const g = ctx.createLinearGradient(tx, ty, hx, hy);
        g.addColorStop(0, hexA(bolt.color, 0)); g.addColorStop(1, hexA(bolt.color, 0.95));
        ctx.strokeStyle = g; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy); ctx.stroke();
      }
      ctx.restore();
    }

    // world labels
    for (const l of triggerLabels) {
      const sp = projectWorld(cam, area, l.x, l.yAbs, l.z, W, H);
      if (sp.visible) drawPill(ctx, sp.x, sp.y, l.text, l.opts);
    }
    for (const l of labels) {
      const sp = projectWorld(cam, area, l.x, l.yAbs, l.z, W, H);
      if (sp.visible) drawPill(ctx, sp.x, sp.y, l.text, l.opts);
    }

    // runtime speech bubbles + floating combat text
    if (rt) {
      const bubbles: { x: number; yAbs: number; z: number; text: string }[] = [];
      const collectSpeech = (x: number, y: number, yAbs: number, speech?: { text: string; until: number }) => {
        if (speech && speech.until > rt.time) bubbles.push({ x, yAbs, z: y, text: speech.text });
      };
      for (const c of rt.party) if (c.alive) collectSpeech(c.x, c.y, groundZ(area, c.x, c.y) + creatureHeight(c.look.style, c.scale) + 0.3, c.speech);
      const areaRt = rt.areas[rt.currentAreaId];
      if (areaRt) {
        for (const c of areaRt.creatures) if (c.alive) collectSpeech(c.x, c.y, groundZ(area, c.x, c.y) + creatureHeight(c.look.style, c.scale) + 0.3, c.speech);
        for (const o of areaRt.objects) {
          if (!o.alive || o.kind !== 'placeable') continue;
          const bp = getPlaceableBlueprint(p.module, o.blueprintId); if (!bp) continue;
          collectSpeech(o.x, o.y, groundZ(area, o.x, o.y) + placeableHeight(bp.placeableKind) + 0.28, o.speech);
        }
      }
      bubbles.sort((a, b) => (b.x + b.z) - (a.x + a.z));
      for (const bb of bubbles) {
        const sp = projectWorld(cam, area, bb.x, bb.yAbs, bb.z, W, H);
        if (sp.visible) drawSpeech(ctx, sp.x, sp.y, bb.text);
      }
      for (const f of rt.floatTexts) {
        const k = Math.max(0, Math.min(1, (rt.time - f.born) / (f.until - f.born)));
        const gy = groundZ(area, f.x, f.y);
        const sp = projectWorld(cam, area, f.x, gy + 2.8 + k * 1.3, f.y, W, H);
        if (!sp.visible) continue;
        ctx.save();
        ctx.globalAlpha = 1 - Math.max(0, (k - 0.65) / 0.35);
        ctx.font = `800 ${f.big ? 16 : 13.5}px ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(6,9,13,0.88)';
        ctx.strokeText(f.text, sp.x, sp.y); ctx.fillStyle = f.color; ctx.fillText(f.text, sp.x, sp.y);
        ctx.restore();
      }
    }

    // vignette
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.38, W / 2, H / 2, Math.max(W, H) * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, mode === 'play' ? 'rgba(0,0,0,0.42)' : 'rgba(0,0,0,0.32)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);

    if (mode === 'play') {
      const topFade = ctx.createLinearGradient(0, 0, 0, 105);
      topFade.addColorStop(0, 'rgba(4,7,12,0.62)'); topFade.addColorStop(1, 'rgba(4,7,12,0)');
      ctx.fillStyle = topFade; ctx.fillRect(0, 0, W, 105);
      const botFade = ctx.createLinearGradient(0, H - 170, 0, H);
      botFade.addColorStop(0, 'rgba(4,7,12,0)'); botFade.addColorStop(1, 'rgba(4,7,12,0.72)');
      ctx.fillStyle = botFade; ctx.fillRect(0, H - 170, W, 170);
    }
    if (rt && rt.fade > 0) {
      ctx.fillStyle = `rgba(3,6,10,${Math.min(1, rt.fade / 0.6)})`;
      ctx.fillRect(0, 0, W, H);
    }
    void preset;
  }
}

function hexA(hex: string, a: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
