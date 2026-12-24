import type { AreaDef } from './types';
import { tileAt } from './helpers';

/* Isometric projection. Grid tile centres sit at integer (x, y). */
export const TW = 64;       // diamond width
export const TH = 32;       // diamond height
export const EH = 12;       // pixels of elevation per height level
export const MAX_H = 4;

export interface Pt { x: number; y: number; }
/** Orbit camera over the 3D world. x/y is the tile-space look-at point. */
export interface Camera { x: number; y: number; zoom: number; yaw: number; pitch: number; }
export const CAM_YAW = -0.62;
export const CAM_PITCH = 0.78;
export const CAM_FOV = (42 * Math.PI) / 180;

export function iso(x: number, y: number, h = 0): Pt {
  return { x: (x - y) * (TW / 2), y: (x + y) * (TH / 2) - h * EH };
}

export function screenToWorld(sx: number, sy: number, cam: Camera, w: number, h: number): Pt {
  return { x: (sx - w / 2) / cam.zoom + cam.x, y: (sy - h / 2) / cam.zoom + cam.y };
}

export function worldToScreen(wx: number, wy: number, cam: Camera, w: number, h: number): Pt {
  return { x: (wx - cam.x) * cam.zoom + w / 2, y: (wy - cam.y) * cam.zoom + h / 2 };
}

export function tileScreenPos(area: AreaDef, x: number, y: number, cam: Camera, w: number, h: number): Pt {
  const tile = tileAt(area, Math.max(0, Math.min(area.width - 1, Math.round(x))), Math.max(0, Math.min(area.height - 1, Math.round(y))));
  const p = iso(x, y, tile?.h ?? 0);
  return worldToScreen(p.x, p.y, cam, w, h);
}

export function heightAt(area: AreaDef, x: number, y: number): number {
  return tileAt(area, Math.round(x), Math.round(y))?.h ?? 0;
}

function pointInPoly(px: number, py: number, poly: number[]): boolean {
  // poly is flat [x0,y0,x1,y1,...]
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i * 2], yi = poly[i * 2 + 1];
    const xj = poly[j * 2], yj = poly[j * 2 + 1];
    const inter = ((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi + 1e-12) + xi);
    if (inter) inside = !inside;
  }
  return inside;
}

export function pointInDiamond(px: number, py: number, cx: number, cy: number, rx = TW / 2, ry = TH / 2): boolean {
  return Math.abs(px - cx) / rx + Math.abs(py - cy) / ry <= 1.0001;
}

/** Find the visible tile under a world-space point. Front tiles are tested first. */
export function pickTile(area: AreaDef, wx: number, wy: number): Pt | null {
  for (let sum = area.width + area.height - 2; sum >= 0; sum--) {
    for (let x = Math.min(area.width - 1, sum); x >= 0; x--) {
      const y = sum - x;
      if (x >= area.width || y >= area.height) continue;
      const tile = area.tiles[y * area.width + x];
      if (!tile) continue;
      const h = tile.h;
      const wxT = (x - y) * (TW / 2);
      const wyT = (x + y) * (TH / 2) - h * EH;
      // top diamond
      if (pointInDiamond(wx, wy, wxT, wyT)) return { x, y };
      // visible front faces (+x and +y)
      const hx = tileAt(area, x + 1, y)?.h ?? 0;
      const hy = tileAt(area, x, y + 1)?.h ?? 0;
      if (h > hx) {
        const drop = (h - hx) * EH;
        const poly = [wxT + TW / 2, wyT, wxT, wyT + TH / 2, wxT, wyT + TH / 2 + drop, wxT + TW / 2, wyT + drop];
        if (pointInPoly(wx, wy, poly)) return { x, y };
      }
      if (h > hy) {
        const drop = (h - hy) * EH;
        const poly = [wxT, wyT + TH / 2, wxT - TW / 2, wyT, wxT - TW / 2, wyT + drop, wxT, wyT + TH / 2 + drop];
        if (pointInPoly(wx, wy, poly)) return { x, y };
      }
    }
  }
  return null;
}

/** Convert a tile-space polygon (e.g. trigger outline) to world-space polygon points. */
export function tilePolyToWorld(pts: Pt[], h = 0): Pt[] {
  return pts.map(p => iso(p.x, p.y, h));
}

export function inTriggerShape(shape: { kind: 'circle' | 'rect'; radius?: number; width?: number; height?: number; x: number; y: number }, px: number, py: number): boolean {
  if (shape.kind === 'circle') {
    const r = shape.radius ?? 2;
    return (px - shape.x) ** 2 + (py - shape.y) ** 2 <= r * r;
  }
  const hw = (shape.width ?? 3) / 2;
  const hh = (shape.height ?? 3) / 2;
  return Math.abs(px - shape.x) <= hw && Math.abs(py - shape.y) <= hh;
}

/** Fit the whole area into a viewport with the default 3D orbit camera. */
export function fitCamera(area: AreaDef, w: number, h: number): Camera {
  void w; void h;
  return {
    x: area.width / 2 - 0.5,
    y: area.height / 2 - 0.5,
    zoom: 1.08,
    yaw: CAM_YAW,
    pitch: CAM_PITCH,
  };
}

export interface Box3D { halfW: number; halfH: number; height: number; }

/** Small isometric box used by placeable drawings. Feet centred on (0,0). */
export function drawIsoBox(
  ctx: CanvasRenderingContext2D, halfW: number, halfH: number, height: number,
  top: string, right: string, left: string, stroke = 'rgba(0,0,0,0.35)',
): void {
  ctx.fillStyle = right;
  ctx.beginPath();
  ctx.moveTo(halfW, -height); ctx.lineTo(0, halfH - height); ctx.lineTo(0, halfH); ctx.lineTo(halfW, 0);
  ctx.closePath(); ctx.fill(); ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = left;
  ctx.beginPath();
  ctx.moveTo(0, halfH - height); ctx.lineTo(-halfW, -height); ctx.lineTo(-halfW, 0); ctx.lineTo(0, halfH);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = top;
  ctx.beginPath();
  ctx.moveTo(0, -halfH - height); ctx.lineTo(halfW, -height); ctx.lineTo(0, halfH - height); ctx.lineTo(-halfW, -height);
  ctx.closePath(); ctx.fill(); ctx.stroke();
}

/** Seeded pseudo random generator for stable tile detail. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function tileHash(x: number, y: number, salt = 0): number {
  return (Math.imul(x + 1, 73856093) ^ Math.imul(y + 1, 19349663) ^ Math.imul(salt + 1, 83492791)) >>> 0;
}

export function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * f)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * f)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) * f)));
  return `rgb(${r},${g},${b})`;
}

export function hexToRgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
