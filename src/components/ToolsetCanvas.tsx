import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react';
import { Crosshair, Grid3X3, Minus, Plus, RotateCcw, RotateCw } from 'lucide-react';
import type { AreaDef, EntityKind, InstanceDef, ModuleData, TileKind } from '../engine/types';
import {
  TILE_LABEL, getBlueprint, getTriggerBlueprint, isBlocked, tileAt, uid, uniqueTag,
} from '../engine/helpers';
import { MAX_H, fitCamera, inTriggerShape, type Camera, type Pt } from '../engine/iso';
import {
  Stage3D, creatureHeight, orbitCamera, panCamera, pickEntity3D, pickTile3D, placeableHeight,
} from '../engine/render3d';
import type { ActiveBlueprint, Tool } from './Sidebar';

interface Props {
  module: ModuleData; area: AreaDef;
  tool: Tool; paintTile: TileKind; brushHeight: number; brushSolid: boolean; activeBp: ActiveBlueprint | null;
  selectedInstanceId: string | null; onSelectInstance: (id: string | null) => void;
  updateModule: (fn: (draft: ModuleData) => void, opts?: { history?: boolean }) => void;
  pushHistory: () => void;
  exitPlacement: () => void;
  showGrid: boolean; setShowGrid: (b: boolean) => void;
}

interface DragState {
  mode: 'pan' | 'orbit' | 'drag';
  pointerId: number;
  startSx: number; startSy: number;
  lastSx: number; lastSy: number;
  instId?: string;
  pushed?: boolean;
  moved?: boolean;
}

export function ToolsetCanvas(props: Props) {
  const propsRef = useRef(props);
  propsRef.current = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<Stage3D | null>(null);
  const camRef = useRef<Camera>(fitCamera(props.area, 900, 600));
  const sizeRef = useRef({ w: 0, h: 0 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const hoverTileRef = useRef<Pt | null>(null);
  const hoverEntityRef = useRef<string | null>(null);
  const hoverInvalidRef = useRef(false);
  const dragRef = useRef<DragState | null>(null);
  const paintingRef = useRef(false);
  const lastPaintKeyRef = useRef('');

  const { module, area, tool, activeBp, paintTile, brushHeight, brushSolid } = props;

  /* ---------------- resize + render loop ---------------- */
  useEffect(() => {
    const wrap = wrapRef.current; const glc = glCanvasRef.current; const ov = overlayRef.current;
    if (!wrap || !glc || !ov) return;
    const stage = new Stage3D(glc, ov);
    stageRef.current = stage;
    const ro = new ResizeObserver(() => {
      const r = wrap.getBoundingClientRect();
      const s = { w: Math.max(1, Math.floor(r.width)), h: Math.max(1, Math.floor(r.height)) };
      sizeRef.current = s; setSize(s);
    });
    ro.observe(wrap);
    let raf = 0;
    const draw = (now: number) => {
      const p = propsRef.current;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const s = sizeRef.current;
      if (s.w > 0 && s.h > 0) {
        stage.render({
          mode: 'toolset', module: p.module, area: p.area, cam: camRef.current, width: s.w, height: s.h, dpr,
          time: now / 1000, selectedInstanceId: p.selectedInstanceId, hoverInstanceId: hoverEntityRef.current,
          hoverTile: hoverTileRef.current, hoverInvalid: hoverInvalidRef.current, showGrid: p.showGrid,
        });
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); stage.dispose(); stageRef.current = null; };
  }, []);

  /* ---------------- fit camera when area / module changes ---------------- */
  useEffect(() => {
    if (size.w <= 0) return;
    camRef.current = fitCamera(area, size.w, size.h);
    hoverTileRef.current = null; hoverEntityRef.current = null;
    if (glCanvasRef.current) glCanvasRef.current.style.cursor = 'default';
  }, [area.id, module.id, size.w > 0]);

  /* ---------------- helpers ---------------- */
  const rectOf = () => glCanvasRef.current!.getBoundingClientRect();

  const getTileAtClient = (clientX: number, clientY: number): Pt | null => {
    const p = propsRef.current; const r = rectOf(); const s = sizeRef.current;
    if (s.w <= 0) return null;
    const sx = clientX - r.left, sy = clientY - r.top;
    return pickTile3D(p.area, camRef.current, sx, sy, s.w, s.h);
  };

  const pickEntityAtClient = (clientX: number, clientY: number): InstanceDef | null => {
    const p = propsRef.current; const r = rectOf(); const s = sizeRef.current;
    const sx = clientX - r.left, sy = clientY - r.top;
    const boxes = []; const refs: InstanceDef[] = [];
    for (const inst of p.area.instances) {
      if (inst.kind === 'trigger') continue;
      const bp = getBlueprint(p.module, inst.blueprintId);
      if (!bp) continue;
      let radius = 0.32, height = 2.25;
      if (bp.kind === 'creature') {
        const sc = bp.scale || 1;
        radius = 0.52 * sc; height = creatureHeight(bp.look.style, sc);
      } else if (bp.kind === 'placeable') {
        radius = bp.placeableKind === 'gate' || bp.placeableKind === 'beacon_core' ? 1.08 : 0.62;
        height = placeableHeight(bp.placeableKind);
      }
      boxes.push({ x: inst.x, y: inst.y, radius, height });
      refs.push(inst);
    }
    const idx = pickEntity3D(p.area, camRef.current, sx, sy, s.w, s.h, boxes);
    if (idx >= 0) return refs[idx];
    // triggers: click inside their region selects the trigger (top-most in instance list first)
    const tile = getTileAtClient(clientX, clientY);
    if (tile) {
      for (let i = p.area.instances.length - 1; i >= 0; i--) {
        const inst = p.area.instances[i];
        if (inst.kind !== 'trigger') continue;
        const bp = getTriggerBlueprint(p.module, inst.blueprintId);
        if (bp && inTriggerShape({ kind: bp.shape, radius: bp.radius, width: bp.width, height: bp.height, x: inst.x, y: inst.y }, tile.x, tile.y)) return inst;
      }
    }
    return null;
  };

  const updateHover = (clientX: number, clientY: number) => {
    const p = propsRef.current;
    const canvas = glCanvasRef.current; if (!canvas) return;
    const tile = getTileAtClient(clientX, clientY);
    hoverTileRef.current = tile; hoverInvalidRef.current = false; hoverEntityRef.current = null;
    let cursor = 'default';
    if (p.tool === 'select') {
      const hit = pickEntityAtClient(clientX, clientY);
      if (hit) { hoverEntityRef.current = hit.id; hoverTileRef.current = null; cursor = 'pointer'; }
      else { cursor = 'grab'; }
    } else if (p.tool === 'place') {
      if (tile && p.activeBp) {
        const t = tileAt(p.area, tile.x, tile.y);
        hoverInvalidRef.current = p.activeBp.kind !== 'trigger' && isBlocked(t);
        cursor = hoverInvalidRef.current ? 'not-allowed' : 'copy';
      } else cursor = 'default';
    } else {
      cursor = 'crosshair';
    }
    canvas.style.cursor = cursor;
  };

  const clearHover = () => {
    hoverTileRef.current = null; hoverEntityRef.current = null; hoverInvalidRef.current = false;
    if (glCanvasRef.current) glCanvasRef.current.style.cursor = 'default';
  };

  /* ---------------- mutations ---------------- */
  const applyBrush = (tile: Pt, useHistory: boolean) => {
    const p = propsRef.current;
    const { tool: tTool } = p;
    if (tTool !== 'paint' && tTool !== 'raise' && tTool !== 'lower' && tTool !== 'block') return;
    p.updateModule(d => {
      const a = d.areas.find(x => x.id === p.area.id); if (!a) return;
      const idx = tile.y * a.width + tile.x; const t = a.tiles[idx]; if (!t) return;
      if (tTool === 'paint') {
        t.k = p.paintTile; t.h = Math.max(0, Math.min(MAX_H, Math.round(p.brushHeight)));
        if (p.brushSolid && p.paintTile !== 'water') t.solid = true; else delete t.solid;
        if (p.paintTile === 'water') delete t.solid;
      } else if (tTool === 'raise') { t.h = Math.min(MAX_H, t.h + 1); }
      else if (tTool === 'lower') { t.h = Math.max(0, t.h - 1); }
      else if (tTool === 'block') { if (t.solid) delete t.solid; else t.solid = true; }
    }, { history: useHistory });
  };

  const resetTile = (tile: Pt) => {
    const p = propsRef.current;
    p.pushHistory();
    p.updateModule(d => {
      const a = d.areas.find(x => x.id === p.area.id); if (!a) return;
      const t = a.tiles[tile.y * a.width + tile.x]; if (!t) return;
      t.k = 'grass'; t.h = 0; delete t.solid;
    }, { history: false });
  };

  const placeAt = (tile: Pt) => {
    const p = propsRef.current; const bpSel = p.activeBp; if (!bpSel) return;
    const t = tileAt(p.area, tile.x, tile.y);
    if (!t) return;
    if (bpSel.kind !== 'trigger' && isBlocked(t)) return;
    const bp = getBlueprint(p.module, bpSel.id); if (!bp) return;
    const id = uid('in'); const x = tile.x, y = tile.y;
    p.updateModule(d => {
      const a = d.areas.find(ar => ar.id === p.area.id); if (!a) return;
      const base = bpSel.kind === 'trigger' ? 'trigger' : bpSel.kind === 'waypoint' ? 'wp' : bp.name;
      a.instances.push({ id, kind: bpSel.kind as EntityKind, blueprintId: bpSel.id, tag: uniqueTag(d, base), x, y });
    });
    p.onSelectInstance(id);
  };

  const moveDragged = (instId: string, tile: Pt | null) => {
    if (!tile) return;
    const p = propsRef.current;
    const inst = p.area.instances.find(i => i.id === instId); if (!inst) return;
    if (inst.kind !== 'trigger' && isBlocked(tileAt(p.area, tile.x, tile.y))) return;
    if (inst.x === tile.x && inst.y === tile.y) return;
    p.updateModule(d => {
      const a = d.areas.find(ar => ar.id === p.area.id); if (!a) return;
      const i = a.instances.find(ins => ins.id === instId); if (!i) return;
      i.x = tile.x; i.y = tile.y;
    }, { history: false });
  };

  /* ---------------- pointer handlers ---------------- */
  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const p = propsRef.current; const canvas = glCanvasRef.current; if (!canvas) return;
    const r = rectOf(); const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const tile = getTileAtClient(e.clientX, e.clientY);
    updateHover(e.clientX, e.clientY);

    if (e.button === 1 || e.button === 2) {
      e.preventDefault();
      if (e.button === 2 && p.tool === 'paint' && tile) { resetTile(tile); return; }
      const mode = e.button === 2 ? 'orbit' : 'pan';
      dragRef.current = { mode, pointerId: e.pointerId, startSx: sx, startSy: sy, lastSx: sx, lastSy: sy };
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      canvas.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0) return;

    if (p.tool === 'select') {
      const hit = pickEntityAtClient(e.clientX, e.clientY);
      if (hit) {
        p.onSelectInstance(hit.id);
        dragRef.current = { mode: 'drag', pointerId: e.pointerId, startSx: sx, startSy: sy, lastSx: sx, lastSy: sy, instId: hit.id, pushed: false, moved: false };
      } else {
        p.onSelectInstance(null);
        dragRef.current = { mode: 'pan', pointerId: e.pointerId, startSx: sx, startSy: sy, lastSx: sx, lastSy: sy };
        canvas.style.cursor = 'grabbing';
      }
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      return;
    }
    if (p.tool === 'place') {
      if (tile) placeAt(tile);
      return;
    }
    if (tile) {
      p.pushHistory();
      applyBrush(tile, false);
      paintingRef.current = true;
      lastPaintKeyRef.current = `${tile.x},${tile.y}`;
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const p = propsRef.current; const canvas = glCanvasRef.current; if (!canvas) return;
    const drag = dragRef.current; const r = rectOf(); const s = sizeRef.current;
    const sx = e.clientX - r.left, sy = e.clientY - r.top;

    if (drag) {
      if (drag.mode === 'pan') {
        const dx = sx - drag.lastSx, dy = sy - drag.lastSy;
        drag.lastSx = sx; drag.lastSy = sy;
        panCamera(p.area, camRef.current, dx, dy, s.w, s.h);
        return;
      }
      if (drag.mode === 'orbit') {
        const dx = sx - drag.lastSx, dy = sy - drag.lastSy;
        drag.lastSx = sx; drag.lastSy = sy;
        orbitCamera(camRef.current, dx, dy);
        return;
      }
      if (drag.mode === 'drag') {
        const dist = Math.hypot(sx - drag.startSx, sy - drag.startSy);
        if (!drag.moved && dist > 4) drag.moved = true;
        if (drag.moved) {
          if (!drag.pushed) { p.pushHistory(); drag.pushed = true; }
          moveDragged(drag.instId!, getTileAtClient(e.clientX, e.clientY));
          canvas.style.cursor = 'grabbing';
        }
        return;
      }
    }
    if (paintingRef.current && (p.tool === 'paint' || p.tool === 'raise' || p.tool === 'lower' || p.tool === 'block')) {
      const tile = getTileAtClient(e.clientX, e.clientY);
      if (tile) {
        const key = `${tile.x},${tile.y}`;
        if (key !== lastPaintKeyRef.current) { lastPaintKeyRef.current = key; applyBrush(tile, false); }
      }
      hoverTileRef.current = tile;
      return;
    }
    updateHover(e.clientX, e.clientY);
  };

  const endPointer = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = glCanvasRef.current;
    if (dragRef.current && dragRef.current.pointerId === e.pointerId) {
      dragRef.current = null;
      if (canvas) { try { canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ } }
    }
    paintingRef.current = false; lastPaintKeyRef.current = '';
    if (canvas) updateHover(e.clientX, e.clientY);
  };

  const onPointerLeave = () => {
    if (!dragRef.current && !paintingRef.current) clearHover();
  };

  const onWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12);
  };

  const zoomBy = (factor: number) => {
    const cam = camRef.current;
    cam.zoom = Math.max(0.45, Math.min(3.2, cam.zoom * factor));
  };
  const orbitBy = (dx: number) => { orbitCamera(camRef.current, dx, 0); };
  const fit = () => {
    const s = sizeRef.current; if (s.w > 0) camRef.current = fitCamera(propsRef.current.area, s.w, s.h);
  };

  /* ---------------- overlay labels ---------------- */
  const activeBpName = activeBp ? getBlueprint(module, activeBp.id)?.name ?? activeBp.id : null;
  const counts = {
    creatures: area.instances.filter(i => i.kind === 'creature').length,
    placeables: area.instances.filter(i => i.kind === 'placeable').length,
    triggers: area.instances.filter(i => i.kind === 'trigger').length,
    waypoints: area.instances.filter(i => i.kind === 'waypoint').length,
  };
  const hint =
    tool === 'select' ? 'Select · click to pick · drag to move · left-drag ground pans · right-drag orbits · wheel zooms' :
    tool === 'paint' ? `Paint · ${TILE_LABEL[paintTile]} · height ${brushHeight}${brushSolid ? ' · solid' : ''} — drag · right-click resets · middle-drag pans` :
    tool === 'raise' ? 'Raise elevation — click or drag tiles · middle-drag pans · right-drag orbits' :
    tool === 'lower' ? 'Lower elevation — click or drag tiles · middle-drag pans · right-drag orbits' :
    tool === 'block' ? 'Block / unblock — click or drag tiles · middle-drag pans · right-drag orbits' :
    activeBp ? `Placing ${activeBpName} · click a tile · Esc to stop · middle-drag pans · right-drag orbits` : 'Pick a template in the Build panel';

  return (
    <div className="canvas-wrap" ref={wrapRef}>
      <canvas
        ref={glCanvasRef}
        className="stage-canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onPointerLeave={onPointerLeave}
        onWheel={onWheel}
        onContextMenu={e => e.preventDefault()}
      />
      <canvas ref={overlayRef} className="stage-overlay" aria-hidden="true" />
      <div className="canvas-hint"><span className="hint-diamond" />{hint}</div>
      <div className="canvas-stats">
        <span>{area.width} × {area.height}</span>
        <span>{counts.creatures} creatures</span>
        <span>{counts.placeables} placeables</span>
        <span>{counts.triggers} triggers</span>
        <span>{counts.waypoints} waypoints</span>
      </div>
      <div className="canvas-controls">
        <button className={`canvas-ctl ${props.showGrid ? 'active' : ''}`} title="Toggle tile grid" onClick={() => props.setShowGrid(!props.showGrid)}><Grid3X3 size={15} /></button>
        <div className="ctl-group">
          <button className="canvas-ctl" title="Orbit camera left" onClick={() => orbitBy(-48)}><RotateCcw size={15} /></button>
          <button className="canvas-ctl" title="Orbit camera right" onClick={() => orbitBy(48)}><RotateCw size={15} /></button>
          <button className="canvas-ctl" title="Zoom out" onClick={() => zoomBy(1 / 1.18)}><Minus size={15} /></button>
          <span className="ctl-zoom" title="Camera zoom">3D</span>
          <button className="canvas-ctl" title="Zoom in" onClick={() => zoomBy(1.18)}><Plus size={15} /></button>
          <button className="canvas-ctl" title="Fit area to view (reset camera)" onClick={fit}><Crosshair size={15} /></button>
        </div>
      </div>
    </div>
  );
}
