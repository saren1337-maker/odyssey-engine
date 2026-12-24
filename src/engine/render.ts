/* Isometric renderer: terrain, elevations, lighting, tools and runtime entities. */
import type {
  AreaDef, CreatureLook, EntityKind, ModuleData, PlaceableKind, Tile, TileKind,
} from './types';
import {
  EH, TH, TW, drawIsoBox, hexToRgba, iso, pointInDiamond, seeded, shade, tileHash, type Camera, type Pt,
} from './iso';
import { inTriggerShape } from './iso';
import { getBlueprint, getCreatureBlueprint, getPlaceableBlueprint, getTriggerBlueprint, isBlocked, tileAt } from './helpers';
import type { GameRuntime, RtCreature, RtObject } from './runtime';

export interface DrawParams {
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

/* ------------------------------ helpers ------------------------------ */

function tint(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (f >= 0) { r = Math.round(r + (255 - r) * f); g = Math.round(g + (255 - g) * f); b = Math.round(b + (255 - b) * f); }
  else { r = Math.round(r * (1 + f)); g = Math.round(g * (1 + f)); b = Math.round(b * (1 + f)); }
  return `rgb(${r},${g},${b})`;
}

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
function poly(ctx: CanvasRenderingContext2D, pts: number[], fill: string | CanvasGradient, stroke?: string, lw = 1): void {
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  ctx.closePath();
  ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string, stroke?: string, lw = 1): void {
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, fill: string, stroke?: string, lw = 1, rot = 0): void {
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
  ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, color: string, lw = 1): void {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
  ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.stroke();
}

/* ------------------------------ tiles ------------------------------- */

const TILE_BASE: Record<TileKind, string> = {
  grass: '#476e52', moss: '#3d5a45', dirt: '#745c44', sand: '#9d8862', stone: '#73726d',
  wood: '#755136', marble: '#9d9a93', obsidian: '#2f2c3f', carpet: '#6c2c2d', water: '#215a70',
};

function tileTopColor(t: Tile): string {
  return TILE_BASE[t.k] ?? '#555';
}

function drawTile(ctx: CanvasRenderingContext2D, area: AreaDef, x: number, y: number, t: Tile, time: number, showGrid: boolean): void {
  const cx = (x - y) * (TW / 2);
  const top = (x + y) * (TH / 2) - t.h * EH;
  const base = tileTopColor(t);
  const nx = tileAt(area, x + 1, y)?.h ?? 0;
  const ny = tileAt(area, x, y + 1)?.h ?? 0;
  const dR = Math.max(0, (t.h - nx) * EH);
  const dL = Math.max(0, (t.h - ny) * EH);
  const hw = TW / 2, hh = TH / 2;
  const wet = t.k === 'water';
  const right = wet ? '#173f52' : shade(base, 0.66);
  const left = wet ? '#102e3d' : shade(base, 0.48);
  if (dR > 0) {
    poly(ctx, [cx + hw, top, cx, top + hh, cx, top + hh + dR, cx + hw, top + dR], right, 'rgba(0,0,0,0.28)', 0.7);
    // side texture lines
    if (t.k === 'wood' || t.k === 'carpet') {
      ctx.strokeStyle = 'rgba(0,0,0,0.18)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(cx + hw * 0.5, top + hh * 0.5 + 1); ctx.lineTo(cx + hw * 0.5, top + hh * 0.5 + dR - 2); ctx.stroke();
    }
  }
  if (dL > 0) {
    poly(ctx, [cx, top + hh, cx - hw, top, cx - hw, top + dL, cx, top + hh + dL], left, 'rgba(0,0,0,0.28)', 0.7);
  }
  // top diamond
  const diamond: [number, number, number, number, number, number, number, number] = [cx, top - hh, cx + hw, top, cx, top + hh, cx - hw, top];
  if (wet) {
    const g = ctx.createLinearGradient(cx, top - hh, cx, top + hh);
    g.addColorStop(0, '#2c6f86'); g.addColorStop(1, '#1b4c60');
    poly(ctx, diamond, g);
  } else {
    poly(ctx, diamond, base);
    const v = ((tileHash(x, y, t.h) % 9) - 4) * 0.012;
    if (v > 0) { ctx.fillStyle = `rgba(255,255,255,${v})`; ctx.fill(); }
    else if (v < 0) { ctx.fillStyle = `rgba(0,0,0,${-v})`; ctx.fill(); }
  }
  // texture details inside the top face
  const rng = seeded(tileHash(x, y, 11));
  const tp = (u: number, v: number): [number, number] => [cx + (u - v) * hw, top + (u + v) * hh];
  ctx.save();
  ctx.beginPath(); ctx.moveTo(cx, top - hh); ctx.lineTo(cx + hw, top); ctx.lineTo(cx, top + hh); ctx.lineTo(cx - hw, top); ctx.closePath(); ctx.clip();
  switch (t.k) {
    case 'grass':
    case 'moss': {
      ctx.strokeStyle = t.k === 'moss' ? 'rgba(130,175,135,0.35)' : 'rgba(145,190,135,0.32)';
      ctx.lineWidth = 1;
      const count = t.k === 'moss' ? 4 : 3;
      for (let i = 0; i < count; i++) {
        const [px, py] = tp((rng() - 0.5) * 0.6, (rng() - 0.5) * 0.6);
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + (rng() - 0.5) * 2.5, py - 3 - rng() * 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(px + 1.5, py); ctx.lineTo(px + 2 + (rng() - 0.5) * 2, py - 2.4); ctx.stroke();
      }
      break;
    }
    case 'dirt': {
      for (let i = 0; i < 4; i++) {
        const [px, py] = tp((rng() - 0.5) * 0.7, (rng() - 0.5) * 0.7);
        ctx.fillStyle = rng() > 0.5 ? 'rgba(60,42,28,0.32)' : 'rgba(190,160,120,0.22)';
        ctx.beginPath(); ctx.ellipse(px, py, 1.4 + rng() * 1.4, 0.8 + rng() * 0.7, 0, 0, 7); ctx.fill();
      }
      break;
    }
    case 'sand': {
      ctx.strokeStyle = 'rgba(90,72,48,0.22)'; ctx.lineWidth = 1; ctx.lineCap = 'round';
      for (let i = 0; i < 2; i++) {
        const [px, py] = tp((rng() - 0.5) * 0.45, (rng() - 0.5) * 0.55);
        ctx.beginPath(); ctx.moveTo(px - 6, py); ctx.quadraticCurveTo(px, py - 3, px + 6, py); ctx.stroke();
      }
      break;
    }
    case 'stone': {
      ctx.strokeStyle = 'rgba(30,30,34,0.28)'; ctx.lineWidth = 1;
      const [ax, ay] = tp(-0.22, -0.28), [bx, by] = tp(0.15, 0.05);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      const [ex, ey] = tp(0.2, -0.15);
      ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.beginPath(); ctx.ellipse(ex, ey + 4, 5, 2, 0, 0, 7); ctx.fill();
      break;
    }
    case 'wood': {
      ctx.strokeStyle = 'rgba(40,24,12,0.42)'; ctx.lineWidth = 1.1;
      for (const v of [-0.34, 0.02, 0.34]) {
        const [ax, ay] = tp(-0.5, v), [bx, by] = tp(0.5, v);
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      }
      const [nx2, ny2] = tp(0.33, 0.18);
      circle(ctx, nx2, ny2, 1.1, 'rgba(25,15,8,0.6)');
      break;
    }
    case 'marble': {
      ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1;
      const s = 0.66;
      ctx.beginPath(); ctx.moveTo(cx, top - hh * s); ctx.lineTo(cx + hw * s, top); ctx.lineTo(cx, top + hh * s); ctx.lineTo(cx - hw * s, top); ctx.closePath(); ctx.stroke();
      ctx.strokeStyle = 'rgba(70,75,95,0.2)';
      const [vx1, vy1] = tp(-0.1, -0.35), [vx2, vy2] = tp(0.35, 0.05);
      ctx.beginPath(); ctx.moveTo(vx1, vy1); ctx.quadraticCurveTo(cx, top, vx2, vy2); ctx.stroke();
      break;
    }
    case 'obsidian': {
      ctx.strokeStyle = 'rgba(150,135,220,0.14)'; ctx.lineWidth = 1.2;
      const [hx1, hy1] = tp(-0.35, 0.15), [hx2, hy2] = tp(0.1, -0.3);
      ctx.beginPath(); ctx.moveTo(hx1, hy1); ctx.lineTo(hx2, hy2); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.045)';
      const [gx, gy] = tp(0.16, 0.16); ctx.beginPath(); ctx.ellipse(gx, gy, 7, 3, 0, 0, 7); ctx.fill();
      break;
    }
    case 'carpet': {
      if (t.h === 0) {
        ctx.strokeStyle = 'rgba(226,186,110,0.42)'; ctx.lineWidth = 1.2;
        const s = 0.78;
        ctx.beginPath(); ctx.moveTo(cx, top - hh * s); ctx.lineTo(cx + hw * s, top); ctx.lineTo(cx, top + hh * s); ctx.lineTo(cx - hw * s, top); ctx.closePath(); ctx.stroke();
        ctx.fillStyle = 'rgba(226,186,110,0.2)';
        ctx.beginPath(); ctx.moveTo(cx, top - 3.2); ctx.lineTo(cx + 6.4, top); ctx.lineTo(cx, top + 3.2); ctx.lineTo(cx - 6.4, top); ctx.closePath(); ctx.fill();
      }
      break;
    }
    case 'water': {
      const shim = Math.sin(time * 1.3 + x * 0.9 + y * 0.6) * 2;
      ctx.strokeStyle = 'rgba(200,240,255,0.28)'; ctx.lineWidth = 1.4; ctx.lineCap = 'round';
      for (let i = 0; i < 2; i++) {
        const [px, py] = tp((rng() - 0.5) * 0.55 + shim * 0.012, (rng() - 0.5) * 0.6);
        ctx.beginPath(); ctx.moveTo(px - 4, py); ctx.quadraticCurveTo(px, py - 1.6 + shim * 0.2, px + 4.5, py); ctx.stroke();
      }
      break;
    }
  }
  ctx.restore();
  // grid or edge stroke
  ctx.strokeStyle = showGrid ? 'rgba(8,12,18,0.55)' : 'rgba(6,10,14,0.3)';
  ctx.lineWidth = showGrid ? 1.1 : 0.7;
  ctx.beginPath(); ctx.moveTo(cx, top - hh); ctx.lineTo(cx + hw, top); ctx.lineTo(cx, top + hh); ctx.lineTo(cx - hw, top); ctx.closePath(); ctx.stroke();
  if (t.solid && t.h === 0) { ctx.fillStyle = 'rgba(12,10,20,0.16)'; ctx.fill(); }
}

/* --------------------------- creature sprites ------------------------ */

export function creatureTop(style: string, scale: number): number {
  const base: Record<string, number> = { hero: 49, rogue: 46, mage: 56, trooper: 52, brute: 69, villager: 45, construct: 52 };
  return (base[style] ?? 48) * scale;
}

function drawCreatureSprite(ctx: CanvasRenderingContext2D, look: CreatureLook, time: number, x: number, y: number, moving: boolean, facing: number, swing: number): void {
  const P = look.primary, S = look.secondary, A = look.accent;
  const skin = '#d3ad8b';
  const phase = x * 1.7 + y * 0.9;
  const bob = moving ? Math.abs(Math.sin(time * 9 + phase)) * 1.8 : Math.sin(time * 1.9 + phase) * 0.75;
  const leg = moving ? Math.sin(time * 9 + phase) * 3.2 : 0;
  const sway = Math.sin(time * 2.1 + phase) * 1.2 + (moving ? Math.sin(time * 9 + phase) * 1.5 : 0);
  const sw = swing * 0.95;

  ctx.save();
  ctx.translate(0, -bob);
  ctx.scale(facing >= 0 ? 1 : -1, 1);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';

  const style = look.style;
  if (style === 'construct') {
    const hov = Math.sin(time * 2.2 + phase) * 2.4;
    ctx.translate(0, hov - 6);
    poly(ctx, [0, 4, 5, -2, 0, -8, -5, -2], 'rgba(0,0,0,0.25)');
    poly(ctx, [0, -10, 13, -27, 0, -44, -13, -27], tint(S, -0.15), shade(S, 0.55), 1);
    poly(ctx, [0, -15, 8, -27, 0, -39, -8, -27], tint(P, 0.12), tint(P, 0.35), 1);
    const pulse = 0.85 + Math.sin(time * 3 + phase) * 0.15;
    circle(ctx, 0, -27, 4.6 * pulse, A);
    circle(ctx, 0, -27, 2.2, '#ffffff');
    for (let i = 0; i < 3; i++) {
      const ang = time * 1.4 + phase + i * 2.094;
      const ox = Math.cos(ang) * 19, oy = -27 + Math.sin(ang) * 6;
      ctx.save(); ctx.translate(ox, oy); ctx.rotate(Math.sin(time * 2 + i) * 0.35);
      poly(ctx, [0, -6, 3.4, 0, 0, 6, -3.4, 0], i === 1 ? A : tint(S, 0.25), shade(S, 0.4), 0.8);
      ctx.restore();
    }
    ctx.restore();
    return;
  }

  // shared legs
  const drawLegs = (w: number, color: string, boot: string, y0 = -16) => {
    fillRR(ctx, -w - 1 + leg * 0.45, y0, w, -y0, 2, color);
    fillRR(ctx, 1 - leg * 0.45, y0, w, -y0, 2, color);
    fillRR(ctx, -w - 2 + leg * 0.45, -6, w + 2, 6, 2, boot);
    fillRR(ctx, 1 - leg * 0.45, -6, w + 2, 6, 2, boot);
  };

  if (style === 'hero') {
    // cape
    poly(ctx, [-11, -29, 9, -29, 15 + sway, -3, 3 + sway, -7, -14 + sway, -3], shade(P, 0.55), 'rgba(0,0,0,0.3)', 1);
    poly(ctx, [-7, -28, 6, -28, 10 + sway * 0.7, -8, -9 + sway * 0.6, -9], shade(P, 0.78));
    drawLegs(6, '#2c2722', '#1b1917');
    // tunic skirt
    poly(ctx, [-10, -19, 10, -19, 12, -8, 2, -6, -12, -8], tint(P, 0.08), 'rgba(0,0,0,0.3)', 1);
    // torso
    fillRR(ctx, -10, -32, 20, 15, 5, S, 'rgba(0,0,0,0.3)');
    fillRR(ctx, -6.5, -31, 13, 11, 3.5, tint(S, 0.25), 'rgba(70,50,30,0.35)', 1);
    line(ctx, -3, -29, 3, -29, tint(A, -0.15), 1.2); line(ctx, 0, -29, 0, -22, tint(A, -0.15), 1.2);
    fillRR(ctx, -11, -20, 22, 4, 1.5, '#2c2622');
    fillRR(ctx, -2.5, -20.5, 5, 5, 1.2, A);
    // pauldrons
    ellipse(ctx, -11.5, -29.5, 5.6, 5.2, tint(S, 0.12), 'rgba(0,0,0,0.35)', 1);
    ellipse(ctx, 11.5, -29.5, 4.8, 4.6, tint(S, 0.05), 'rgba(0,0,0,0.35)', 1);
    line(ctx, -15, -30.5, -8, -30.5, tint(A, -0.2), 1.2);
    // collar
    fillRR(ctx, -7, -33, 14, 4, 2, shade(P, 0.6));
    // head
    circle(ctx, 0, -38.5, 6.2, skin, 'rgba(40,25,20,0.4)', 1);
    // hair
    ctx.beginPath(); ctx.arc(0, -39.5, 6.6, Math.PI * 1.03, Math.PI * 1.97); ctx.quadraticCurveTo(4, -43.5, 0, -42.5); ctx.quadraticCurveTo(-4, -43.5, -6.4, -40); ctx.closePath(); ctx.fillStyle = '#3c2b21'; ctx.fill();
    line(ctx, -6.4, -40, 6.4, -40, A, 1.7);
    circle(ctx, -2.3, -37.6, 0.9, '#241b18'); circle(ctx, 2.3, -37.6, 0.9, '#241b18');
    line(ctx, -1.3, -34.6, 1.3, -34.6, 'rgba(90,50,40,0.6)', 0.9);
    // sword arm
    fillRR(ctx, 7, -29, 5, 11, 2.4, shade(P, 0.78));
    circle(ctx, 11.5, -20.5, 3, skin);
    ctx.save(); ctx.translate(11.5, -20.5); ctx.rotate(-0.5 + sw);
    fillRR(ctx, -1.7, 1, 3.4, 8, 1, '#5b3b26');
    fillRR(ctx, -5.5, -2, 11, 3.2, 1.2, A);
    poly(ctx, [-2.1, -3, 2.1, -3, 2.1, -27, 0, -31, -2.1, -27], '#e4ebf2', 'rgba(70,90,110,0.7)', 0.8);
    line(ctx, 0, -5, 0, -26, 'rgba(255,255,255,0.7)', 0.9);
    ctx.restore();
  } else if (style === 'rogue') {
    poly(ctx, [-9, -30, 9, -30, 14 + sway, -3, 2 + sway, -7, -13 + sway, -3], shade(P, 0.6), 'rgba(0,0,0,0.3)', 1);
    poly(ctx, [-6, -29, 5, -29, 8 + sway * 0.6, -9, -8 + sway * 0.6, -9], shade(P, 0.92));
    drawLegs(5, '#2f2a2c', '#1d191a', -15);
    fillRR(ctx, -8.5, -31, 17, 16, 4, P, 'rgba(0,0,0,0.3)');
    fillRR(ctx, -6, -30, 12, 10, 3, shade(S, 0.95), 'rgba(0,0,0,0.25)');
    fillRR(ctx, -9, -19.5, 18, 4, 1.5, '#2a2526');
    fillRR(ctx, 3, -19.2, 4.2, 5, 1.2, shade(P, 0.65));
    fillRR(ctx, -4, -33, 8, 4, 2, A);
    // hood
    ctx.beginPath(); ctx.moveTo(-8.6, -34); ctx.quadraticCurveTo(-8.4, -43, 0, -45.5); ctx.quadraticCurveTo(8.4, -43, 8.6, -34); ctx.quadraticCurveTo(4, -31.5, 0, -32); ctx.quadraticCurveTo(-4, -31.5, -8.6, -34); ctx.closePath(); ctx.fillStyle = shade(P, 0.82); ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1; ctx.stroke();
    circle(ctx, 0, -37, 5.3, skin, 'rgba(30,20,18,0.35)', 0.8);
    ctx.beginPath(); ctx.arc(0, -38, 5.5, Math.PI * 1.02, Math.PI * 1.98); ctx.closePath(); ctx.fillStyle = shade(P, 0.6); ctx.fill();
    circle(ctx, -2, -36.5, 0.85, '#241b18'); circle(ctx, 2, -36.5, 0.85, '#241b18');
    line(ctx, -5, -43, -5, -34, A, 1.3);
    // blaster rifle
    ctx.save(); ctx.translate(7, -22); ctx.rotate(-0.08 + sw * 0.35);
    fillRR(ctx, -2, -2.5, 25, 5.5, 2, '#363c45', 'rgba(0,0,0,0.35)', 0.8);
    fillRR(ctx, 20, -1.6, 13, 3, 1.2, '#828d9c');
    fillRR(ctx, 2, 2.5, 4.5, 7, 1.3, '#2a2e35');
    fillRR(ctx, 8, 2.5, 3, 5, 1, A);
    fillRR(ctx, 5, -5.5, 8, 3, 1.2, '#56606c');
    circle(ctx, 33.5, 0, 2.1, A); circle(ctx, 33.5, 0, 1, '#ffffff');
    ctx.restore();
    circle(ctx, 9.5, -21, 2.8, skin);
    fillRR(ctx, 6, -29, 5, 10, 2.2, shade(P, 0.82));
  } else if (style === 'mage') {
    const robe = tint(P, 0.04);
    poly(ctx, [-9, -32, 9, -32, 15 + sway, -1, 3 + sway, -2, -14 + sway, 0], robe, 'rgba(0,0,0,0.32)', 1);
    poly(ctx, [-5, -31, 5, -31, 7 + sway * 0.5, -3, -6 + sway * 0.5, -3], shade(S, 0.9));
    line(ctx, -10 + sway * 0.5, -4, 10 + sway * 0.5, -5, A, 1.6);
    fillRR(ctx, -9, -33, 18, 5, 2.2, S);
    fillRR(ctx, -10, -22, 20, 3.4, 1.4, tint(A, -0.35));
    // sleeve
    poly(ctx, [6, -31, 12, -29, 16, -18, 9, -18], shade(P, 0.86), 'rgba(0,0,0,0.25)', 0.8);
    // hood
    ctx.beginPath(); ctx.moveTo(-8.5, -34); ctx.quadraticCurveTo(-9, -45, 0, -49); ctx.quadraticCurveTo(9, -45, 8.5, -34); ctx.quadraticCurveTo(0, -30.5, -8.5, -34); ctx.closePath(); ctx.fillStyle = shade(P, 0.72); ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,0.32)'; ctx.lineWidth = 1; ctx.stroke();
    circle(ctx, 0, -37.5, 5.2, skin, 'rgba(25,18,25,0.35)', 0.8);
    ctx.beginPath(); ctx.moveTo(-6, -38.5); ctx.quadraticCurveTo(-3, -43, 0, -43.8); ctx.quadraticCurveTo(3, -43, 6, -38.5); ctx.quadraticCurveTo(0, -41, -6, -38.5); ctx.closePath(); ctx.fillStyle = shade(P, 0.45); ctx.fill();
    line(ctx, -7.5, -36, -7.5, -34.5, A, 1.4); line(ctx, 7.5, -36, 7.5, -34.5, A, 1.4);
    circle(ctx, -2, -37, 1, A); circle(ctx, 2, -37, 1, A);
    // staff
    ctx.save(); ctx.translate(12.5, -24); ctx.rotate(sw * 0.35);
    line(ctx, 0, 19, 0, -26, '#6b4a2d', 2.8);
    line(ctx, 0, 19, 0, -26, 'rgba(255,255,255,0.16)', 0.8);
    ctx.beginPath(); ctx.arc(0, -29, 7, 0.6, Math.PI * 2 - 0.6); ctx.strokeStyle = A; ctx.lineWidth = 2.2; ctx.stroke();
    circle(ctx, 0, -29, 4.2, A); circle(ctx, -1, -30.5, 1.5, 'rgba(255,255,255,0.75)');
    ctx.restore();
    circle(ctx, 12.5, -23, 2.7, skin);
  } else if (style === 'trooper') {
    // tunic and legs
    poly(ctx, [-11, -21, 11, -21, 12, -9, 2, -7, -12, -9], shade(S, 0.72), 'rgba(0,0,0,0.35)', 1);
    drawLegs(8, shade(S, 0.9), '#1d191b', -17);
    fillRR(ctx, -9 + leg * 0.4, -13, 7, 4, 1.5, tint(P, 0.08));
    fillRR(ctx, 2 - leg * 0.4, -13, 7, 4, 1.5, tint(P, 0.08));
    // torso
    fillRR(ctx, -12, -33, 24, 17, 5, S, 'rgba(0,0,0,0.35)');
    fillRR(ctx, -8, -32, 16, 11, 3.4, P, 'rgba(0,0,0,0.25)');
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(-10, -32); ctx.lineTo(8, -19); ctx.stroke();
    fillRR(ctx, -12, -20.5, 24, 4, 1.5, '#221c1c');
    fillRR(ctx, -2.6, -21, 5.2, 5, 1.2, A);
    // spiked pauldrons
    poly(ctx, [-19, -33, -9, -35, -8, -26, -15, -25], shade(P, 0.85), 'rgba(0,0,0,0.35)', 1);
    poly(ctx, [-17, -33, -20, -40, -12, -35], tint(S, 0.2), 'rgba(0,0,0,0.3)', 0.8);
    poly(ctx, [19, -33, 9, -35, 8, -26, 15, -25], shade(P, 0.85), 'rgba(0,0,0,0.35)', 1);
    poly(ctx, [17, -33, 20, -40, 12, -35], tint(S, 0.2), 'rgba(0,0,0,0.3)', 0.8);
    // helmet
    fillRR(ctx, -7.4, -47, 14.8, 13.5, 6, shade(S, 1.05), 'rgba(0,0,0,0.4)', 1);
    fillRR(ctx, -6, -38.5, 12, 5.2, 2.2, shade(S, 0.8));
    fillRR(ctx, -5.4, -43.2, 10.8, 3.2, 1.4, A);
    line(ctx, -3.6, -41.6, 0, -41.6, '#fff4d8', 1.1);
    poly(ctx, [-2, -47, 0, -52, 2, -47], shade(P, 0.9), 'rgba(0,0,0,0.3)', 0.8);
    // cleaver
    ctx.save(); ctx.translate(12, -22); ctx.rotate(-0.25 + sw);
    fillRR(ctx, -1.8, 0, 3.6, 9, 1.2, '#3a2a1e');
    fillRR(ctx, -4.5, -2.5, 9, 3, 1.2, tint(A, -0.25));
    poly(ctx, [-1.5, -3, 1.5, -3, 4, -23, 13, -20, 10, -8, 3, -3], '#a9b3bf', 'rgba(35,40,48,0.75)', 0.9);
    poly(ctx, [1.5, -3, 4, -23, 13, -20, 10, -8, 3, -3], 'rgba(255,255,255,0.12)');
    line(ctx, 2.2, -5, 4.2, -21, 'rgba(255,255,255,0.55)', 0.9);
    ctx.restore();
    circle(ctx, 12, -21.5, 3, shade(S, 0.85));
  } else if (style === 'brute') {
    // great cape
    poly(ctx, [-16, -39, 12, -39, 21 + sway, -3, 4 + sway, -8, -19 + sway, -2], shade(P, 0.55), 'rgba(0,0,0,0.4)', 1.1);
    poly(ctx, [-11, -38, 8, -38, 14 + sway * 0.7, -9, -12 + sway * 0.7, -10], shade(P, 0.78));
    // legs
    fillRR(ctx, -11 + leg * 0.45, -21, 9, 21, 2.5, shade(S, 0.85));
    fillRR(ctx, 2 - leg * 0.45, -21, 9, 21, 2.5, shade(S, 0.85));
    fillRR(ctx, -13 + leg * 0.45, -8, 12, 8, 2.5, '#1a171d');
    fillRR(ctx, 1 - leg * 0.45, -8, 12, 8, 2.5, '#1a171d');
    fillRR(ctx, -10 + leg * 0.45, -15, 8, 4.5, 1.6, tint(A, -0.4));
    fillRR(ctx, 2 - leg * 0.45, -15, 8, 4.5, 1.6, tint(A, -0.4));
    // armored skirt
    poly(ctx, [-14, -25, 14, -25, 15, -14, 4, -11, -15, -14], shade(P, 0.95), 'rgba(0,0,0,0.35)', 1);
    // torso
    fillRR(ctx, -15, -40, 30, 21, 6.5, S, 'rgba(0,0,0,0.4)', 1.2);
    fillRR(ctx, -10.5, -39, 21, 14, 4.5, tint(S, 0.16), 'rgba(0,0,0,0.25)', 1);
    // chest core
    circle(ctx, 0, -31.5, 6.5, hexToRgba(A, 0.28));
    circle(ctx, 0, -31.5, 4.2, A); circle(ctx, -1.2, -32.8, 1.5, 'rgba(255,255,255,0.65)');
    ctx.strokeStyle = hexToRgba(A, 0.5); ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(-8, -34); ctx.lineTo(-3, -31); ctx.moveTo(8, -36); ctx.lineTo(3, -32); ctx.moveTo(-6, -25); ctx.lineTo(-2, -28); ctx.stroke();
    fillRR(ctx, -15, -23, 30, 5, 1.8, '#221d24');
    poly(ctx, [-4, -23, 0, -27, 4, -23, 0, -19], tint(A, -0.15), '#1c1820', 1);
    // massive pauldrons
    ellipse(ctx, -16.5, -38, 8, 6.5, tint(P, 0.12), 'rgba(0,0,0,0.4)', 1.1);
    ellipse(ctx, 16.5, -38, 8, 6.5, tint(P, 0.12), 'rgba(0,0,0,0.4)', 1.1);
    poly(ctx, [-22, -40, -28, -49, -15, -42], tint(S, 0.25), 'rgba(0,0,0,0.35)', 1);
    poly(ctx, [22, -40, 28, -49, 15, -42], tint(S, 0.25), 'rgba(0,0,0,0.35)', 1);
    line(ctx, -23, -37.5, -11, -38.5, tint(A, -0.25), 1.8);
    line(ctx, 23, -37.5, 11, -38.5, tint(A, -0.25), 1.8);
    // horns
    ctx.beginPath(); ctx.moveTo(-7, -47); ctx.quadraticCurveTo(-14, -50, -13, -59); ctx.quadraticCurveTo(-10, -52, -3, -50); ctx.closePath(); ctx.fillStyle = '#c9b8a2'; ctx.fill(); ctx.strokeStyle = 'rgba(40,30,25,0.4)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(7, -47); ctx.quadraticCurveTo(14, -50, 13, -59); ctx.quadraticCurveTo(10, -52, 3, -50); ctx.closePath(); ctx.fillStyle = '#c9b8a2'; ctx.fill(); ctx.stroke();
    // helmet
    fillRR(ctx, -7.6, -49, 15.2, 13, 5, shade(S, 0.95), 'rgba(0,0,0,0.45)', 1.1);
    fillRR(ctx, -6.2, -40.5, 12.4, 5, 2, shade(S, 0.62));
    fillRR(ctx, -5.2, -45.8, 10.4, 3.1, 1.3, A);
    circle(ctx, -2.7, -44.3, 1.2, '#fff0dc'); circle(ctx, 2.7, -44.3, 1.2, '#fff0dc');
    // great cleaver
    ctx.save(); ctx.translate(17, -26); ctx.rotate(-0.3 + sw * 0.85);
    fillRR(ctx, -2.2, -2, 4.4, 24, 1.4, '#453222');
    fillRR(ctx, -6, -4, 12, 3.6, 1.4, tint(A, -0.3));
    poly(ctx, [-2, -4, 2, -4, 5.5, -34, 19, -31, 15, -12, 5, -4], '#808996', 'rgba(25,28,36,0.85)', 1);
    poly(ctx, [2, -4, 5.5, -34, 19, -31, 15, -12, 5, -4], 'rgba(255,255,255,0.1)');
    line(ctx, 3, -7, 6, -31, hexToRgba(A, 0.7), 1.4);
    ctx.restore();
    circle(ctx, 17, -25.5, 3.6, shade(S, 0.85));
  } else {
    // villager
    drawLegs(5.5, '#4a3a2e', '#2b221c', -13);
    poly(ctx, [-9, -30, 9, -30, 13, -8, 2, -6, -12, -8], P, 'rgba(0,0,0,0.3)', 1);
    poly(ctx, [-4, -29, 4, -29, 5.5, -8, -4.5, -8], S, 'rgba(0,0,0,0.2)', 0.8);
    fillRR(ctx, -10, -21, 20, 4, 1.5, '#3a2c20');
    fillRR(ctx, -2.2, -21.4, 4.4, 4.6, 1.2, A);
    fillRR(ctx, -12, -31, 6, 12, 2.6, shade(P, 0.82));
    fillRR(ctx, 6, -31, 6, 12, 2.6, shade(P, 0.82));
    // head
    circle(ctx, 0, -35.5, 6, skin, 'rgba(40,25,20,0.4)', 1);
    ctx.beginPath(); ctx.arc(0, -36.4, 6.4, Math.PI * 1.03, Math.PI * 1.97); ctx.quadraticCurveTo(0, -41, -6.4, -36.4); ctx.closePath(); ctx.fillStyle = '#574333'; ctx.fill();
    ellipse(ctx, 0, -31.5, 4.3, 3.2, '#bfb5a4');
    circle(ctx, -2.2, -35.2, 0.85, '#241b18'); circle(ctx, 2.2, -35.2, 0.85, '#241b18');
    // lantern staff
    ctx.save(); ctx.translate(12.5, -22); ctx.rotate(sw * 0.3);
    line(ctx, 0, 20, 0, -13, '#5a412d', 2.4);
    line(ctx, 0, -13, 6, -13, '#5a412d', 2.2);
    fillRR(ctx, 3.5, -12, 6.2, 8, 1.5, A, '#3a2a1e', 1);
    fillRR(ctx, 5, -10, 3.2, 4, 0.8, '#fff0b8');
    ctx.restore();
    circle(ctx, 12.5, -22, 2.6, skin);
  }
  ctx.restore();
}

/* --------------------------- placeable art --------------------------- */

function drawFlame(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, h: number, t: number, ph: number): void {
  const layers: [number, string, number][] = [[1, '#ff6b2c', 0], [0.66, '#ffb13d', 1.2], [0.36, '#fff0a6', 2.4]];
  for (const [k, color, off] of layers) {
    const sway = Math.sin(t * 6.5 + ph + off) * 2.2 * k;
    const hh = h * k * (0.9 + Math.sin(t * 8.5 + ph + off) * 0.12);
    ctx.beginPath();
    ctx.moveTo(cx - w * k * 0.5, cy);
    ctx.quadraticCurveTo(cx - w * k * 0.62, cy - hh * 0.42, cx + sway, cy - hh);
    ctx.quadraticCurveTo(cx + w * k * 0.62, cy - hh * 0.42, cx + w * k * 0.5, cy);
    ctx.quadraticCurveTo(cx, cy + 3 * k, cx - w * k * 0.5, cy);
    ctx.closePath(); ctx.fillStyle = color; ctx.fill();
  }
}

function drawPlaceableSprite(ctx: CanvasRenderingContext2D, kind: PlaceableKind, time: number, x: number, y: number): void {
  const ph = x * 1.3 + y * 0.7;
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  switch (kind) {
    case 'crate': {
      ctx.translate(0, 1);
      drawIsoBox(ctx, 15, 7.5, 18, '#8d6543', '#5c3d26', '#3d2818', 'rgba(18,10,6,0.55)');
      ctx.strokeStyle = 'rgba(35,20,10,0.5)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(0, -10.5); ctx.lineTo(15, -18); ctx.moveTo(0, -2); ctx.lineTo(15, -9.5); ctx.moveTo(0, -10.5); ctx.lineTo(-15, -18); ctx.moveTo(0, -2); ctx.lineTo(-15, -9.5); ctx.stroke();
      ctx.strokeStyle = 'rgba(220,180,120,0.25)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(-10, -18); ctx.lineTo(0, -23); ctx.lineTo(10, -18); ctx.stroke();
      circle(ctx, 13, -17.5, 1.5, '#b28e55'); circle(ctx, -13, -17.5, 1.5, '#b28e55');
      break;
    }
    case 'chest': {
      drawIsoBox(ctx, 16, 8, 11, '#7c5536', '#55351f', '#392212', 'rgba(18,10,6,0.55)');
      ctx.save(); ctx.translate(0, -11);
      drawIsoBox(ctx, 16.6, 8.3, 6.5, '#946843', '#644026', '#422816', 'rgba(18,10,6,0.55)');
      ctx.strokeStyle = 'rgba(230,184,92,0.8)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(-16.6, -6.5); ctx.lineTo(0, 1.8); ctx.lineTo(16.6, -6.5); ctx.stroke();
      ctx.restore();
      fillRR(ctx, -3.6, -9, 7.2, 8, 1.6, '#e0b45a', 'rgba(60,40,10,0.6)', 1);
      circle(ctx, 0, -5.5, 1.2, '#3a2a14');
      break;
    }
    case 'brazier': {
      line(ctx, -10, -2, 0, -23, '#2b2a30', 2.4); line(ctx, 10, -2, 0, -23, '#2b2a30', 2.4); line(ctx, 0, -2, 0, -23, '#3a3942', 2.6);
      fillRR(ctx, -11, -4, 22, 3, 1.5, '#2a2930');
      ellipse(ctx, 0, -27, 13, 5.2, '#3e3c45', 'rgba(0,0,0,0.4)', 1);
      ellipse(ctx, 0, -29, 13.5, 5, '#57535e', '#232229', 1);
      ellipse(ctx, 0, -29.6, 10, 3.4, '#2b1b16');
      drawFlame(ctx, 0, -29, 15, 22, time, ph);
      for (let i = 0; i < 3; i++) {
        const k = ((time * 0.7 + i * 0.37 + ph) % 1);
        circle(ctx, Math.sin((time + i) * 3 + ph) * 7, -38 - k * 24, 1.2 * (1 - k * 0.6), `rgba(255,190,90,${0.8 * (1 - k)})`);
      }
      break;
    }
    case 'crystal': {
      drawIsoBox(ctx, 13, 6.5, 4, '#4a5362', '#333b48', '#242b36', 'rgba(0,0,0,0.4)');
      const pulse = 1 + Math.sin(time * 1.8 + ph) * 0.035;
      ctx.save(); ctx.translate(0, -4); ctx.scale(pulse, pulse);
      const shard = (ox: number, w: number, h: number, tilt: number, c1: string, c2: string) => {
        ctx.save(); ctx.translate(ox, 0); ctx.rotate(tilt);
        poly(ctx, [0, -h, w, -h * 0.34, w * 0.85, 0, -w * 0.85, 0, -w, -h * 0.32], c1, 'rgba(15,30,45,0.45)', 0.9);
        poly(ctx, [0, -h, w, -h * 0.34, w * 0.85, 0, 0, 0], c2);
        line(ctx, 0, -h, 0, 0, 'rgba(255,255,255,0.45)', 0.9);
        ctx.restore();
      };
      shard(-8, 5.5, 24, -0.42, '#4b8fb8', '#7bd5ee');
      shard(9, 5.5, 28, 0.38, '#5f6fc4', '#9aa8ff');
      shard(-1, 7, 38, -0.05, '#3c9cba', '#a6f1ff');
      shard(4, 3.6, 18, 0.55, '#6d5fb8', '#c4b6ff');
      ctx.restore();
      break;
    }
    case 'terminal': {
      drawIsoBox(ctx, 11, 5.5, 13, '#36424d', '#202b34', '#141c24', 'rgba(0,0,0,0.45)');
      fillRR(ctx, -9, -30, 18, 15, 2, '#0a171e', '#56707c', 1.2);
      ctx.fillStyle = '#6ce8f4';
      for (let i = 0; i < 3; i++) ctx.fillRect(-6, -27 + i * 4, 4 + ((i * 5 + 3 + Math.floor(time * 1.3 + ph + i)) % 8), 1.5);
      if (Math.sin(time * 5 + ph) > 0) { ctx.fillStyle = '#e8b85c'; ctx.fillRect(5, -15, 2, 2); }
      line(ctx, 0, -30, 0, -42, '#6a7d88', 1.4); circle(ctx, 0, -43, 2, '#f0b657');
      break;
    }
    case 'pillar': {
      drawIsoBox(ctx, 15, 7.5, 4.5, '#7f7a72', '#5a5650', '#3c3934', 'rgba(0,0,0,0.45)');
      ctx.save(); ctx.translate(0, -4.5);
      drawIsoBox(ctx, 11, 5.5, 35, '#8b867d', '#625d56', '#433f39', 'rgba(0,0,0,0.45)');
      ctx.strokeStyle = 'rgba(100,210,220,0.32)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(6, -24); ctx.lineTo(6, -12); ctx.moveTo(3, -21); ctx.lineTo(9, -21); ctx.moveTo(3, -15); ctx.lineTo(9, -15); ctx.stroke();
      ctx.restore();
      ctx.save(); ctx.translate(0, -39);
      drawIsoBox(ctx, 14, 7, 4.5, '#979289', '#6b665e', '#4a463f', 'rgba(0,0,0,0.45)');
      ctx.restore();
      break;
    }
    case 'banner': {
      line(ctx, 0, 0, 0, -57, '#4b3a2a', 3);
      line(ctx, -0.8, 0, -0.8, -57, 'rgba(255,255,255,0.16)', 0.8);
      circle(ctx, 0, -59, 3.2, '#e3b75c', 'rgba(80,55,15,0.5)', 1);
      const w1 = Math.sin(time * 2 + ph) * 2.4;
      const w2 = Math.sin(time * 2 + ph + 0.8) * 3.4;
      const g = ctx.createLinearGradient(0, -54, 26, -26);
      g.addColorStop(0, '#35687a'); g.addColorStop(1, '#1c3d4d');
      poly(ctx, [2, -53, 26 + w1, -50, 23 + w2, -27, 2, -31], g, 'rgba(8,14,18,0.5)', 1);
      ctx.strokeStyle = 'rgba(230,184,92,0.75)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(4, -50); ctx.lineTo(23 + w1, -47.5); ctx.lineTo(21 + w2, -29.5); ctx.lineTo(4, -33); ctx.stroke();
      const ex = 13 + (w1 + w2) * 0.5;
      poly(ctx, [ex, -46, ex + 4.2, -40, ex, -34, ex - 4.2, -40], 'rgba(230,184,92,0.85)');
      poly(ctx, [ex, -43.6, ex + 2.2, -40, ex, -36.4, ex - 2.2, -40], '#24495a');
      line(ctx, 2, -31, 1, -25, '#e3b75c', 1.6); line(ctx, 6, -31, 6, -24, '#e3b75c', 1.6);
      break;
    }
    case 'gate': {
      drawIsoBox(ctx, 29, 14.5, 4, '#5c5a60', '#3d3c41', '#2a292d', 'rgba(0,0,0,0.5)');
      // portal interior
      ctx.save(); ctx.translate(0, -4);
      const g = ctx.createLinearGradient(0, -58, 0, 0);
      g.addColorStop(0, '#0c2732'); g.addColorStop(0.6, '#07161f'); g.addColorStop(1, '#030a0f');
      ctx.beginPath(); ctx.moveTo(-17, 0); ctx.lineTo(-17, -38); ctx.quadraticCurveTo(-17, -54, 0, -58); ctx.quadraticCurveTo(17, -54, 17, -38); ctx.lineTo(17, 0); ctx.closePath();
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = 'rgba(90,225,235,0.75)'; ctx.lineWidth = 1.8; ctx.stroke();
      // swirl
      for (let i = 0; i < 4; i++) {
        const rr = 4 + i * 3.2 + Math.sin(time * 1.5 + i) * 0.8;
        ctx.beginPath(); ctx.ellipse(0, -28, rr, rr * 0.52, time * (0.4 + i * 0.1) + i, 0, Math.PI * 1.5);
        ctx.strokeStyle = `rgba(120,235,245,${0.48 - i * 0.08})`; ctx.lineWidth = 1.5; ctx.stroke();
      }
      circle(ctx, 0, -28, 3.2, 'rgba(180,248,255,0.85)');
      // pillars
      for (const sx of [-21, 21]) {
        ctx.save(); ctx.translate(sx, 0);
        drawIsoBox(ctx, 7, 4.2, 45, '#73717a', '#4d4b53', '#34333a', 'rgba(0,0,0,0.5)');
        ctx.strokeStyle = 'rgba(110,225,235,0.5)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(-4, -34); ctx.lineTo(4, -29); ctx.moveTo(-4, -22); ctx.lineTo(4, -17); ctx.stroke();
        ctx.restore();
      }
      // arch
      ctx.beginPath(); ctx.moveTo(-23, -45); ctx.quadraticCurveTo(-18, -64, 0, -67); ctx.quadraticCurveTo(18, -64, 23, -45);
      ctx.strokeStyle = '#56545c'; ctx.lineWidth = 10; ctx.stroke();
      ctx.strokeStyle = '#6e6c76'; ctx.lineWidth = 5; ctx.stroke();
      ctx.strokeStyle = 'rgba(110,230,240,0.65)'; ctx.lineWidth = 1.5; ctx.stroke();
      poly(ctx, [0, -74, 5, -68, 0, -62, -5, -68], '#6ce2ec', 'rgba(200,250,255,0.8)', 1);
      ctx.restore();
      break;
    }
    case 'beacon_core': {
      drawIsoBox(ctx, 26, 13, 5, '#4f4b5c', '#35313f', '#23202c', 'rgba(0,0,0,0.5)');
      ctx.strokeStyle = 'rgba(100,230,240,0.55)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(21, -5.5); ctx.lineTo(0, 0); ctx.lineTo(-21, -5.5); ctx.closePath(); ctx.stroke();
      ctx.save(); ctx.translate(0, -5);
      drawIsoBox(ctx, 10, 5, 17, '#585467', '#3a3546', '#272331', 'rgba(0,0,0,0.5)');
      ctx.restore();
      const bob = Math.sin(time * 1.7 + ph) * 2.2;
      const cy = -49 + bob;
      // crystal
      ctx.save(); ctx.translate(0, cy);
      const g = ctx.createLinearGradient(-10, -18, 10, 15);
      g.addColorStop(0, '#c8fbff'); g.addColorStop(0.5, '#50cfe3'); g.addColorStop(1, '#1d7e9c');
      poly(ctx, [0, -19, 9.5, -4, 0, 14, -9.5, -4], g, 'rgba(220,252,255,0.85)', 1.1);
      poly(ctx, [0, -19, 9.5, -4, 0, 14], 'rgba(255,255,255,0.16)');
      line(ctx, 0, -19, 0, 14, 'rgba(255,255,255,0.55)', 1);
      line(ctx, -9.5, -4, 0, 0, 'rgba(255,255,255,0.3)', 0.8); line(ctx, 9.5, -4, 0, 0, 'rgba(255,255,255,0.35)', 0.8);
      // orbiting rings
      for (let i = 0; i < 2; i++) {
        ctx.save(); ctx.rotate(time * (i === 0 ? 0.8 : -0.55) + i * 1.2); ctx.scale(1, 0.34);
        ctx.beginPath(); ctx.arc(0, 2, i === 0 ? 20 : 25, 0, Math.PI * 2);
        ctx.strokeStyle = i === 0 ? 'rgba(236,192,102,0.85)' : 'rgba(120,232,245,0.7)'; ctx.lineWidth = 2; ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 2, i === 0 ? 20 : 25, 0.2, 0.9);
        ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2.4; ctx.stroke();
        ctx.restore();
      }
      for (let i = 0; i < 5; i++) {
        const k = ((time * 0.12 + i * 0.2) % 1);
        circle(ctx, Math.sin(i * 2.4 + time * 0.5) * (16 + i * 2), 4 - k * 58, 1.6 * (1 - k), `rgba(160,240,250,${0.85 * (1 - k)})`);
      }
      ctx.restore();
      break;
    }
  }
}

export function placeableTop(kind: PlaceableKind): number {
  const map: Record<PlaceableKind, number> = { crate: 26, chest: 28, brazier: 56, crystal: 48, terminal: 46, pillar: 54, banner: 64, gate: 78, beacon_core: 86 };
  return map[kind] ?? 40;
}

/* ----------------------------- overlays ------------------------------ */

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const trial = cur ? cur + ' ' + w : w;
    if (ctx.measureText(trial).width > maxWidth && cur) { lines.push(cur); cur = w; }
    else cur = trial;
  }
  if (cur) lines.push(cur);
  return lines;
}

function drawSpeech(ctx: CanvasRenderingContext2D, wx: number, anchorY: number, text: string): void {
  ctx.save();
  ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
  const lines = wrapText(ctx, text, 190);
  let maxW = 0;
  for (const l of lines) maxW = Math.max(maxW, ctx.measureText(l).width);
  const bw = Math.max(56, maxW + 22), bh = 12 + lines.length * 14;
  const bx = Math.round(wx - bw / 2), by = Math.round(anchorY - bh - 10);
  fillRR(ctx, bx, by, bw, bh, 6, 'rgba(9,13,19,0.95)', 'rgba(226,184,104,0.75)', 1);
  ctx.fillStyle = 'rgba(9,13,19,0.95)';
  ctx.beginPath(); ctx.moveTo(wx - 5, by + bh - 0.5); ctx.lineTo(wx, by + bh + 6); ctx.lineTo(wx + 5, by + bh - 0.5); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(226,184,104,0.75)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(wx - 5, by + bh); ctx.lineTo(wx, by + bh + 6); ctx.lineTo(wx + 5, by + bh); ctx.stroke();
  ctx.fillStyle = '#f2e9d6'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  lines.forEach((l, i) => ctx.fillText(l, bx + 11, by + 7 + i * 14));
  ctx.restore();
}

function drawPill(ctx: CanvasRenderingContext2D, wx: number, anchorY: number, text: string, opts: { bg?: string; border?: string; color?: string; bold?: boolean; mono?: boolean } = {}): void {
  ctx.save();
  ctx.font = `${opts.bold ? '700' : '600'} 10.5px ${opts.mono ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : 'ui-sans-serif, system-ui, sans-serif'}`;
  const w = Math.ceil(ctx.measureText(text).width) + 16;
  const h = 18;
  const bx = Math.round(wx - w / 2), by = Math.round(anchorY - h);
  fillRR(ctx, bx, by, w, h, 5, opts.bg ?? 'rgba(9,13,19,0.9)', opts.border ?? 'rgba(130,150,170,0.35)', 1);
  ctx.fillStyle = opts.color ?? '#e9e2d2'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, wx, by + h / 2 + 0.5);
  ctx.restore();
}

function drawWorldRing(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, color: string, width = 2, dashed = false): void {
  ctx.save();
  ctx.beginPath(); ctx.ellipse(cx, cy + 1.5, rx, ry, 0, 0, Math.PI * 2);
  if (dashed) ctx.setLineDash([5, 4]);
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
  ctx.restore();
}

function diamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, fill: string, stroke?: string): void {
  ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r * 0.82, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r * 0.82, cy); ctx.closePath();
  ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
}

function lightSpec(kind: PlaceableKind): { r: number; color: string } | null {
  switch (kind) {
    case 'brazier': return { r: 160, color: '#ffad5c' };
    case 'crystal': return { r: 115, color: '#59e2ff' };
    case 'beacon_core': return { r: 205, color: '#55e0ff' };
    case 'terminal': return { r: 85, color: '#55e0ff' };
    case 'gate': return { r: 95, color: '#45cfe2' };
    default: return null;
  }
}

function triggerPoints(shape: { kind: 'circle' | 'rect'; radius?: number; width?: number; height?: number; x: number; y: number }, h: number): Pt[] {
  const pts: Pt[] = [];
  if (shape.kind === 'circle') {
    const r = shape.radius ?? 2;
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      pts.push(iso(shape.x + Math.cos(a) * r, shape.y + Math.sin(a) * r, h));
    }
  } else {
    const hw = (shape.width ?? 3) / 2, hh = (shape.height ?? 3) / 2;
    const corners = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
    for (const [dx, dy] of corners) pts.push(iso(shape.x + dx, shape.y + dy, h));
  }
  return pts;
}

function drawTriggerOverlay(ctx: CanvasRenderingContext2D, area: AreaDef, shape: { kind: 'circle' | 'rect'; radius?: number; width?: number; height?: number; x: number; y: number }, color: string, selected: boolean, hovered: boolean): void {
  const tx = Math.max(0, Math.min(area.width - 1, Math.round(shape.x)));
  const ty = Math.max(0, Math.min(area.height - 1, Math.round(shape.y)));
  const h = tileAt(area, tx, ty)?.h ?? 0;
  const pts = triggerPoints(shape, h);
  ctx.save();
  ctx.beginPath();
  pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
  ctx.closePath();
  ctx.fillStyle = hexToRgba(color, selected ? 0.24 : hovered ? 0.17 : 0.1);
  ctx.fill();
  ctx.setLineDash([6, 4]);
  ctx.lineDashOffset = selected ? -performance.now() / 60 : 0;
  ctx.strokeStyle = hexToRgba(color, selected ? 0.95 : hovered ? 0.75 : 0.5);
  ctx.lineWidth = selected ? 2.2 : 1.4;
  ctx.stroke();
  ctx.restore();
}

/* ------------------------------ scene ------------------------------- */

interface XItem {
  key: number;
  layer: number; // 0 tile, 1 entity
  draw: () => void;
}

export function drawScene(ctx: CanvasRenderingContext2D, p: DrawParams): void {
  const { module, area, width, height, dpr, time, mode } = p;
  const rt = p.runtime ?? null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, '#0b131c'); bg.addColorStop(1, '#060a10');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, width, height);

  // subtle backdrop diamond pattern
  ctx.save();
  ctx.globalAlpha = 0.035; ctx.strokeStyle = '#8fb6c9'; ctx.lineWidth = 1;
  for (let i = -height; i < width + height; i += 46) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + height, height); ctx.stroke(); ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i - height, height); ctx.stroke(); }
  ctx.restore();

  const shakeX = rt && rt.shake > 0 ? Math.sin(time * 95) * rt.shake * 22 : 0;
  const shakeY = rt && rt.shake > 0 ? Math.cos(time * 83) * rt.shake * 13 : 0;
  const cam: Camera = { x: p.cam.x + shakeX / p.cam.zoom, y: p.cam.y + shakeY / p.cam.zoom, zoom: p.cam.zoom, yaw: p.cam.yaw, pitch: p.cam.pitch };

  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-cam.x, -cam.y);

  /* ---------------- pass 1: tiles ---------------- */
  const tiles: XItem[] = [];
  for (let y = 0; y < area.height; y++) {
    for (let x = 0; x < area.width; x++) {
      const t = area.tiles[y * area.width + x];
      if (!t) continue;
      tiles.push({ key: x + y, layer: 0, draw: () => drawTile(ctx, area, x, y, t, time, !!p.showGrid) });
    }
  }
  tiles.sort((a, b) => a.key - b.key || a.layer - b.layer);
  for (const it of tiles) it.draw();

  /* ---------------- runtime lookups ---------------- */
  const areaRt = rt ? rt.areas[rt.currentAreaId] : undefined;
  const leader = rt ? rt.getLeader() : null;
  const lights: { x: number; y: number; r: number; color: string }[] = [];
  const bubbles: { x: number; y: number; text: string }[] = [];
  const labels: (() => void)[] = [];
  const entityDraws: XItem[] = [];
  const triggerLabels: (() => void)[] = [];
  const hoverT = p.hoverTile ?? null;

  const addGroundLight = (kind: PlaceableKind, x: number, y: number, h: number, phase: number) => {
    const spec = lightSpec(kind);
    if (!spec) return;
    const w = iso(x, y, h);
    lights.push({ x: w.x, y: w.y - 20, r: spec.r, color: spec.color });
    void phase;
  };

  if (mode === 'toolset') {
    /* ---------------- toolset: triggers ---------------- */
    for (const inst of area.instances) {
      if (inst.kind !== 'trigger') continue;
      const bp = getTriggerBlueprint(module, inst.blueprintId);
      if (!bp) continue;
      const sel = p.selectedInstanceId === inst.id, hov = p.hoverInstanceId === inst.id;
      drawTriggerOverlay(ctx, area, { kind: bp.shape, radius: bp.radius, width: bp.width, height: bp.height, x: inst.x, y: inst.y }, '#48c9c2', sel, hov);
      const w = iso(inst.x, inst.y, tileAt(area, Math.round(inst.x), Math.round(inst.y))?.h ?? 0);
      triggerLabels.push(() => drawPill(ctx, w.x, w.y - 8, (sel ? '◆ ' : '') + inst.tag, { mono: true, color: sel ? '#f3d58a' : '#9edfe0', border: sel ? 'rgba(232,188,102,0.9)' : 'rgba(72,201,194,0.55)', bg: 'rgba(8,18,22,0.88)' }));
    }

    /* ---------------- toolset: instances ---------------- */
    for (const inst of area.instances) {
      const bp = getBlueprint(module, inst.blueprintId);
      if (!bp) continue;
      if (inst.kind === 'trigger') continue;
      const gx = Math.max(0, Math.min(area.width - 1, Math.round(inst.x)));
      const gy = Math.max(0, Math.min(area.height - 1, Math.round(inst.y)));
      const h = tileAt(area, gx, gy)?.h ?? 0;
      const w = iso(inst.x, inst.y, h);
      const sel = p.selectedInstanceId === inst.id, hov = p.hoverInstanceId === inst.id;
      const key = inst.x + inst.y + (inst.kind === 'creature' ? 0.5 : 0.4);
      entityDraws.push({
        key, layer: 1, draw: () => {
          if (inst.kind === 'waypoint') {
            if (sel || hov) drawWorldRing(ctx, w.x, w.y, 15, 7, sel ? 'rgba(242,199,104,0.95)' : 'rgba(255,255,255,0.5)', 2);
            // marker flag
            line(ctx, w.x, w.y, w.x, w.y - 26, '#d9b15c', 2.2);
            poly(ctx, [w.x, w.y - 26, w.x + 15, w.y - 21, w.x, w.y - 16], sel ? '#f5d383' : '#caa14e', 'rgba(20,16,8,0.6)', 1);
            circle(ctx, w.x, w.y, 3, '#f2c768', 'rgba(20,16,8,0.5)', 1);
            labels.push(() => drawPill(ctx, w.x, w.y - 30, inst.tag, { mono: true, bold: true, color: sel ? '#ffe4a3' : '#e9d6a8', border: sel ? 'rgba(236,192,102,0.9)' : 'rgba(160,140,90,0.5)' }));
            return;
          }
          if (inst.kind === 'creature' && bp.kind === 'creature') {
            const top = creatureTop(bp.look.style, bp.scale || 1);
            if (sel) drawWorldRing(ctx, w.x, w.y, 19 * (bp.scale || 1), 8.4 * (bp.scale || 1), 'rgba(242,199,104,0.95)', 2.2);
            else if (hov) drawWorldRing(ctx, w.x, w.y, 19 * (bp.scale || 1), 8.4 * (bp.scale || 1), 'rgba(255,255,255,0.45)', 1.6);
            if (bp.faction === 'hostile') ellipse(ctx, w.x, w.y - 22 * (bp.scale || 1), 14, 4, 'rgba(255,90,70,0.16)', 'rgba(255,90,70,0.55)', 1);
            ctx.save(); ctx.translate(w.x, w.y);
            ellipse(ctx, 0, 0, 15 * (bp.scale || 1), 6.2 * (bp.scale || 1), 'rgba(0,0,0,0.32)');
            ctx.scale(bp.scale || 1, bp.scale || 1);
            drawCreatureSprite(ctx, bp.look, time, inst.x, inst.y, false, 1, 0);
            ctx.restore();
            if (sel || hov) labels.push(() => drawPill(ctx, w.x, w.y - top - 8, `${bp.name}  ·  ${inst.tag}`, { bold: true, color: sel ? '#ffe4a3' : '#e8e2d4', border: sel ? 'rgba(236,192,102,0.9)' : 'rgba(140,155,170,0.5)' }));
          } else if (inst.kind === 'placeable' && bp.kind === 'placeable') {
            addGroundLight(bp.placeableKind, inst.x, inst.y, h, 0);
            if (sel) drawWorldRing(ctx, w.x, w.y, 21, 9.2, 'rgba(242,199,104,0.95)', 2.2);
            else if (hov) drawWorldRing(ctx, w.x, w.y, 21, 9.2, 'rgba(255,255,255,0.45)', 1.6);
            ctx.save(); ctx.translate(w.x, w.y);
            ellipse(ctx, 0, 1, 17, 6.6, 'rgba(0,0,0,0.3)');
            drawPlaceableSprite(ctx, bp.placeableKind, time, inst.x, inst.y);
            ctx.restore();
            if (sel || hov) labels.push(() => drawPill(ctx, w.x, w.y - placeableTop(bp.placeableKind) - 8, `${bp.name}  ·  ${inst.tag}`, { bold: true, color: sel ? '#ffe4a3' : '#e8e2d4', border: sel ? 'rgba(236,192,102,0.9)' : 'rgba(140,155,170,0.5)' }));
          }
        },
      });
    }
  } else if (rt) {
    /* ---------------- play: runtime entities ---------------- */
    const drawRuntimeCreature = (c: RtCreature) => {
      if (!c.alive) return;
      const gx = Math.max(0, Math.min(area.width - 1, Math.round(c.x)));
      const gy = Math.max(0, Math.min(area.height - 1, Math.round(c.y)));
      const h = tileAt(area, gx, gy)?.h ?? 0;
      const w = iso(c.x, c.y, h);
      const top = creatureTop(c.look.style, c.scale);
      const key = c.x + c.y + 0.5;
      const sel = rt.partyAttackTargetRef === `@${c.id}`;
      const hov = p.hoverRuntimeRef === `@${c.id}`;
      const selectedParty = rt.selectedPartyRef === `@${c.id}`;
      entityDraws.push({
        key, layer: 1, draw: () => {
          if (sel) drawWorldRing(ctx, w.x, w.y, 19 * c.scale, 8.6 * c.scale, 'rgba(255,92,78,0.92)', 2.2, true);
          if (selectedParty) drawWorldRing(ctx, w.x, w.y, 20 * c.scale, 8.8 * c.scale, 'rgba(244,201,106,0.95)', 2);
          else if (c.isLeader && c.faction === 'party') drawWorldRing(ctx, w.x, w.y, 19 * c.scale, 8.4 * c.scale, 'rgba(109,220,225,0.55)', 1.6);
          if (hov) drawWorldRing(ctx, w.x, w.y, 21 * c.scale, 9.2 * c.scale, c.faction === 'hostile' ? 'rgba(255,120,100,0.8)' : 'rgba(255,255,255,0.65)', 1.6);
          ctx.save(); ctx.translate(w.x, w.y);
          ellipse(ctx, 0, 0, 15 * c.scale, 6.2 * c.scale, 'rgba(0,0,0,0.36)');
          ctx.scale(c.scale, c.scale);
          drawCreatureSprite(ctx, c.look, time, c.id.length + c.x, c.y, c.moving, c.facing, c.swing > 0 ? c.swing / 0.24 : 0);
          ctx.restore();
          if (c.hitFlash > 0) {
            ctx.save(); ctx.globalCompositeOperation = 'lighter';
            const g = ctx.createRadialGradient(w.x, w.y - 24 * c.scale, 2, w.x, w.y - 24 * c.scale, 26 * c.scale);
            g.addColorStop(0, `rgba(255,225,190,${Math.min(0.55, c.hitFlash * 1.8)})`); g.addColorStop(1, 'rgba(255,180,150,0)');
            ctx.fillStyle = g; ctx.beginPath(); ctx.arc(w.x, w.y - 24 * c.scale, 26 * c.scale, 0, Math.PI * 2); ctx.fill(); ctx.restore();
          }
          const bp = rt.bpOf(c);
          if (bp && (bp.questMarker || hov) && c.speech === undefined) {
            labels.push(() => drawPill(ctx, w.x, w.y - top - 9, (bp.questMarker ? '◆ ' : '') + bp.name + (c.faction === 'hostile' && hov ? `  ·  ${c.hp}/${c.maxHp} HP` : ''), {
              bold: true, color: bp.questMarker ? '#f4d488' : c.faction === 'hostile' ? '#ffb3a6' : '#e7f2f5',
              border: c.faction === 'hostile' ? 'rgba(255,120,100,0.5)' : 'rgba(200,170,100,0.5)', bg: 'rgba(9,13,19,0.86)',
            }));
          } else if (hov && c.speech === undefined) {
            labels.push(() => drawPill(ctx, w.x, w.y - top - 9, `${c.name}  ·  ${c.hp}/${c.maxHp} HP`, { bold: true, color: '#f2ead8', bg: 'rgba(9,13,19,0.86)' }));
          }
          if (c.speech && c.speech.until > rt.time) bubbles.push({ x: w.x, y: w.y - top, text: c.speech.text });
        },
      });
    };

    const drawRuntimeObject = (o: RtObject) => {
      if (!o.alive || o.kind !== 'placeable') return;
      const bp = getPlaceableBlueprint(module, o.blueprintId);
      if (!bp) return;
      const gx = Math.max(0, Math.min(area.width - 1, Math.round(o.x)));
      const gy = Math.max(0, Math.min(area.height - 1, Math.round(o.y)));
      const h = tileAt(area, gx, gy)?.h ?? 0;
      const w = iso(o.x, o.y, h);
      const top = placeableTop(bp.placeableKind);
      const key = o.x + o.y + 0.4;
      const hov = p.hoverRuntimeRef === `@${o.id}`;
      addGroundLight(bp.placeableKind, o.x, o.y, h, 0);
      entityDraws.push({
        key, layer: 1, draw: () => {
          const interactive = bp.usable || hov;
          if (hov) drawWorldRing(ctx, w.x, w.y, 22, 9.6, bp.usable ? 'rgba(120,232,240,0.9)' : 'rgba(255,255,255,0.45)', 1.8);
          else if (bp.usable && hov) drawWorldRing(ctx, w.x, w.y, 22, 9.6, 'rgba(120,232,240,0.6)', 1.4);
          ctx.save(); ctx.translate(w.x, w.y);
          ellipse(ctx, 0, 1, bp.placeableKind === 'beacon_core' || bp.placeableKind === 'gate' ? 23 : 17, bp.placeableKind === 'beacon_core' ? 9 : 6.8, 'rgba(0,0,0,0.34)');
          drawPlaceableSprite(ctx, bp.placeableKind, time, o.x, o.y);
          ctx.restore();
          if (bp.questMarker && o.speech === undefined) {
            labels.push(() => drawPill(ctx, w.x, w.y - top - 9, '◆ ' + bp.name, { bold: true, color: '#f4d488', border: 'rgba(200,170,100,0.5)', bg: 'rgba(9,13,19,0.86)' }));
          } else if (hov && interactive && o.speech === undefined) {
            labels.push(() => drawPill(ctx, w.x, w.y - top - 9, bp.name + (bp.usable ? '  ·  interact' : ''), { bold: true, color: '#dff6f8', border: 'rgba(120,232,240,0.5)', bg: 'rgba(9,13,19,0.88)' }));
          } else if (hov && !interactive && o.speech === undefined) {
            labels.push(() => drawPill(ctx, w.x, w.y - top - 9, bp.name, { color: '#e8e2d4', bg: 'rgba(9,13,19,0.86)' }));
          }
          if (o.speech && o.speech.until > rt.time) bubbles.push({ x: w.x, y: w.y - top + (bp.placeableKind === 'beacon_core' ? 18 : 0), text: o.speech.text });
        },
      });
    };

    for (const c of rt.party) drawRuntimeCreature(c);
    if (areaRt) {
      for (const c of areaRt.creatures) drawRuntimeCreature(c);
      for (const o of areaRt.objects) drawRuntimeObject(o);
    }
  }

  entityDraws.sort((a, b) => a.key - b.key || a.layer - b.layer);
  for (const it of entityDraws) it.draw();

  /* ---------------- ambient overlay ---------------- */
  if (mode === 'play') {
    const wx0 = cam.x - width / 2 / cam.zoom - 160, wy0 = cam.y - height / 2 / cam.zoom - 200;
    const ww = width / cam.zoom + 320, wh = height / cam.zoom + 400;
    if (area.ambient === 'day') {
      ctx.fillStyle = 'rgba(16,18,34,0.035)'; ctx.fillRect(wx0, wy0, ww, wh);
    } else if (area.ambient === 'dusk') {
      const g = ctx.createLinearGradient(0, wy0, 0, wy0 + wh);
      g.addColorStop(0, 'rgba(24,17,58,0.45)'); g.addColorStop(0.55, 'rgba(38,24,58,0.32)'); g.addColorStop(1, 'rgba(88,45,38,0.2)');
      ctx.fillStyle = g; ctx.fillRect(wx0, wy0, ww, wh);
    } else if (area.ambient === 'night') {
      ctx.fillStyle = 'rgba(5,10,30,0.56)'; ctx.fillRect(wx0, wy0, ww, wh);
    } else {
      const g = ctx.createLinearGradient(wx0, wy0, wx0, wy0 + wh);
      g.addColorStop(0, 'rgba(5,5,18,0.56)'); g.addColorStop(1, 'rgba(9,7,22,0.42)');
      ctx.fillStyle = g; ctx.fillRect(wx0, wy0, ww, wh);
    }
  }

  /* ---------------- lights ---------------- */
  if (lights.length) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const mult = mode === 'play' ? 1 : 0.42;
    for (const l of lights) {
      const flick = 0.92 + Math.sin(time * 7 + l.x * 0.07) * 0.05 + Math.sin(time * 11.3 + l.y) * 0.03;
      const r = l.r * flick;
      const g = ctx.createRadialGradient(l.x, l.y, 2, l.x, l.y, r);
      g.addColorStop(0, hexToRgba(l.color, 0.4 * mult));
      g.addColorStop(0.35, hexToRgba(l.color, 0.16 * mult));
      g.addColorStop(1, hexToRgba(l.color, 0));
      ctx.fillStyle = g;
      ctx.fillRect(l.x - r, l.y - r, r * 2, r * 2);
    }
    ctx.restore();
  }

  /* ---------------- interaction bolts ---------------- */
  if (rt && rt.bolts.length) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
    for (const b of rt.bolts) {
      const h1 = tileAt(area, Math.round(b.x1), Math.round(b.y1))?.h ?? 0;
      const h2 = tileAt(area, Math.round(b.x2), Math.round(b.y2))?.h ?? 0;
      const a = iso(b.x1, b.y1, h1), c = iso(b.x2, b.y2, h2);
      const x1 = a.x, y1 = a.y - 24, x2 = c.x, y2 = c.y - 24;
      const t = Math.max(0, Math.min(1, b.t));
      const hx = x1 + (x2 - x1) * t, hy = y1 + (y2 - y1) * t;
      const tx = x1 + (x2 - x1) * Math.max(0, t - 0.28), ty = y1 + (y2 - y1) * Math.max(0, t - 0.28);
      const g = ctx.createLinearGradient(tx, ty, hx, hy);
      g.addColorStop(0, hexToRgba(b.color, 0)); g.addColorStop(1, hexToRgba(b.color, 0.95));
      ctx.strokeStyle = g; ctx.lineWidth = 4.2; ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy); ctx.stroke();
    }
    ctx.restore();
  }

  /* ---------------- trigger labels (toolset only) ---------------- */
  if (mode === 'toolset') for (const fn of triggerLabels) fn();

  /* ---------------- labels, bubbles, floats ---------------- */
  for (const fn of labels) fn();
  if (rt) {
    for (const b of bubbles) drawSpeech(ctx, b.x, b.y, b.text);
    for (const f of rt.floatTexts) {
      const k = Math.max(0, Math.min(1, (rt.time - f.born) / (f.until - f.born)));
      const h = tileAt(area, Math.round(f.x), Math.round(f.y))?.h ?? 0;
      const w = iso(f.x, f.y, h);
      ctx.save();
      ctx.globalAlpha = 1 - Math.max(0, (k - 0.65) / 0.35);
      ctx.font = `800 ${f.big ? 15 : 13}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6,9,13,0.85)';
      const yy = w.y - 54 - k * 28;
      ctx.strokeText(f.text, w.x, yy); ctx.fillStyle = f.color; ctx.fillText(f.text, w.x, yy);
      ctx.restore();
    }
  }

  /* ---------------- toolset hover tile ---------------- */
  if (mode === 'toolset' && hoverT) {
    const t = tileAt(area, hoverT.x, hoverT.y);
    if (t) {
      const cx = (hoverT.x - hoverT.y) * (TW / 2);
      const top = (hoverT.x + hoverT.y) * (TH / 2) - t.h * EH - (p.hoverInvalid ? 1 : 0);
      const hw = TW / 2, hh = TH / 2;
      ctx.save();
      ctx.beginPath(); ctx.moveTo(cx, top - hh); ctx.lineTo(cx + hw, top); ctx.lineTo(cx, top + hh); ctx.lineTo(cx - hw, top); ctx.closePath();
      ctx.fillStyle = p.hoverInvalid ? 'rgba(255,90,80,0.22)' : 'rgba(244,201,106,0.16)';
      ctx.fill();
      ctx.strokeStyle = p.hoverInvalid ? 'rgba(255,110,96,0.95)' : 'rgba(248,212,130,0.95)';
      ctx.lineWidth = 1.8; ctx.setLineDash([5, 3]); ctx.stroke();
      ctx.restore();
    }
  }

  ctx.restore(); // world transform

  /* ---------------- screen-space finishing ---------------- */
  // vignette
  const vg = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.35, width / 2, height / 2, Math.max(width, height) * 0.75);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, mode === 'play' ? 'rgba(0,0,0,0.46)' : 'rgba(0,0,0,0.34)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, width, height);

  // area boundary fade for play (soft letterbox at the very top/bottom)
  if (mode === 'play') {
    const topFade = ctx.createLinearGradient(0, 0, 0, 110);
    topFade.addColorStop(0, 'rgba(4,7,12,0.72)'); topFade.addColorStop(1, 'rgba(4,7,12,0)');
    ctx.fillStyle = topFade; ctx.fillRect(0, 0, width, 110);
    const botFade = ctx.createLinearGradient(0, height - 170, 0, height);
    botFade.addColorStop(0, 'rgba(4,7,12,0)'); botFade.addColorStop(1, 'rgba(4,7,12,0.78)');
    ctx.fillStyle = botFade; ctx.fillRect(0, height - 170, width, 170);
  }

  // transition fade
  if (rt && rt.fade > 0) {
    ctx.fillStyle = `rgba(3,6,10,${Math.min(1, rt.fade / 0.6)})`;
    ctx.fillRect(0, 0, width, height);
  }
  void leader; void inTriggerShape; void pointInDiamond; void isBlocked; void getCreatureBlueprint;
}
