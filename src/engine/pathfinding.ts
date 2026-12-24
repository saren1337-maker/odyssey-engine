import type { AreaDef } from './types';
import { isBlocked, tileAt } from './helpers';
import type { Pt } from './iso';

/** Can a walker step from one tile to an adjacent one? (height step of 1 level allowed) */
export function canStep(area: AreaDef, x1: number, y1: number, x2: number, y2: number): boolean {
  const a = tileAt(area, x1, y1);
  const b = tileAt(area, x2, y2);
  if (isBlocked(a) || isBlocked(b)) return false;
  return Math.abs((a as { h: number }).h - (b as { h: number }).h) <= 1;
}

export function isWalkable(area: AreaDef, x: number, y: number): boolean {
  return !isBlocked(tileAt(area, x, y));
}

/** Nearest walkable tile to (x,y), searching in rings. Returns tile coords. */
export function nearestWalkable(area: AreaDef, x: number, y: number, maxR = 6): Pt | null {
  const sx = Math.round(x), sy = Math.round(y);
  if (isWalkable(area, sx, sy)) return { x: sx, y: sy };
  for (let r = 1; r <= maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (isWalkable(area, sx + dx, sy + dy)) return { x: sx + dx, y: sy + dy };
      }
    }
  }
  return null;
}

/** A* over an 8-connected grid. Returns tile centres, excluding the start tile. */
export function findPath(area: AreaDef, from: Pt, to: Pt, maxNodes = 4000): Pt[] | null {
  if (!isWalkable(area, from.x, from.y)) {
    // try neighbouring walkable start tile
    const alt = nearestWalkable(area, from.x, from.y, 2);
    if (!alt) return null;
    from = alt;
  }
  let goal = to;
  if (!isWalkable(area, goal.x, goal.y)) {
    const near = nearestWalkable(area, goal.x, goal.y, 5);
    if (!near) return null;
    goal = near;
  }
  if (from.x === goal.x && from.y === goal.y) return [];
  const W = area.width, H = area.height;
  const idx = (x: number, y: number) => y * W + x;
  const g = new Float32Array(W * H).fill(Infinity);
  const f = new Float32Array(W * H).fill(Infinity);
  const came = new Int32Array(W * H).fill(-1);
  const closed = new Uint8Array(W * H);
  const open: number[] = [idx(from.x, from.y)];
  const inOpen = new Uint8Array(W * H);
  inOpen[idx(from.x, from.y)] = 1;
  g[idx(from.x, from.y)] = 0;
  const heur = (x: number, y: number) => {
    const dx = Math.abs(x - goal.x), dy = Math.abs(y - goal.y);
    return Math.max(dx, dy) + 0.41421356 * Math.min(dx, dy);
  };
  f[idx(from.x, from.y)] = heur(from.x, from.y);
  let expanded = 0;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  while (open.length) {
    // pick lowest f
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (f[open[i]] < f[open[bi]]) bi = i;
    const cur = open[bi];
    open[bi] = open[open.length - 1]; open.pop();
    inOpen[cur] = 0;
    if (closed[cur]) continue;
    closed[cur] = 1;
    const cx = cur % W, cy = Math.floor(cur / W);
    if (cx === goal.x && cy === goal.y) {
      const path: Pt[] = [];
      let c = cur;
      while (c !== -1 && c !== idx(from.x, from.y)) {
        path.push({ x: c % W, y: Math.floor(c / W) });
        c = came[c];
      }
      path.reverse();
      // drop first steps that are only needed to reach the nearest walkable start
      return path;
    }
    if (++expanded > maxNodes) break;
    for (const [dx, dy] of dirs) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = idx(nx, ny);
      if (closed[ni] || !canStep(area, cx, cy, nx, ny)) continue;
      if (dx !== 0 && dy !== 0) {
        // no cutting corners
        if (!canStep(area, cx, cy, cx + dx, cy) || !canStep(area, cx, cy, cx, cy + dy)) continue;
      }
      const cost = (dx !== 0 && dy !== 0) ? 1.41421356 : 1;
      const ng = g[cur] + cost;
      if (ng < g[ni]) {
        g[ni] = ng;
        f[ni] = ng + heur(nx, ny);
        came[ni] = cur;
        if (!inOpen[ni]) { open.push(ni); inOpen[ni] = 1; }
      }
    }
  }
  return null;
}

/** True if a straight tile-space segment only crosses walkable, gently stepped tiles. */
export function lineWalkable(area: AreaDef, a: Pt, b: Pt): boolean {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 3);
  let prev: Pt = { x: Math.round(a.x), y: Math.round(a.y) };
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const cur = { x: Math.round(a.x + (b.x - a.x) * t), y: Math.round(a.y + (b.y - a.y) * t) };
    if (cur.x === prev.x && cur.y === prev.y) continue;
    if (!canStep(area, prev.x, prev.y, cur.x, cur.y)) return false;
    prev = cur;
  }
  return true;
}

/** Remove needless waypoints from a grid path. */
export function smoothPath(area: AreaDef, start: Pt, path: Pt[]): Pt[] {
  if (path.length <= 2) return path;
  const out: Pt[] = [];
  let anchor = start;
  let i = 0;
  while (i < path.length) {
    let far = i;
    for (let j = Math.min(path.length - 1, i + 10); j > i; j--) {
      if (lineWalkable(area, anchor, path[j])) { far = j; break; }
    }
    out.push(path[far]);
    anchor = path[far];
    i = far + 1;
  }
  return out;
}
