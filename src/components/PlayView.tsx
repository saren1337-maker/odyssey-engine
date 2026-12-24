import { useEffect, useRef, useState, useSyncExternalStore, type MutableRefObject, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react';
import {
  AlertTriangle, BookOpen, Check, Coins, Compass, Crosshair, FolderOpen, Heart, Info, LogOut, Pause, Play,
  Save, Skull, Sparkles, Star, Swords, Trash2, Trophy,
} from 'lucide-react';
import type { CreatureLook, LogEntry, ModuleData } from '../engine/types';
import { TILE_SWATCH, getPlaceableBlueprint } from '../engine/helpers';
import { fitCamera, type Camera } from '../engine/iso';
import {
  Stage3D, creatureHeight, orbitCamera, panCamera, pickEntity3D, pickTile3D, placeableHeight, type PickBox,
} from '../engine/render3d';
import {
  GameRuntime, levelFromXp, QUICKSAVE_ID, SAVE_SLOTS, type DialogueView, type EndScreen, type RuntimeSave,
} from '../engine/runtime';
import { deleteSave, loadSaves, writeSave, type SaveSlot } from '../engine/storage';
import { Modal } from './Modal';
import { Portrait } from './Portrait';

interface PlayProps {
  module: ModuleData;
  onExit: (runtimeLog: LogEntry[]) => void;
}

/* ------------------------------ helpers ------------------------------ */

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

function useRuntimeVersion(rt: GameRuntime): number {
  return useSyncExternalStore(rt.subscribe, rt.getVersion, rt.getVersion);
}

/* ------------------------------- canvas ------------------------------- */

interface Hit { ref: string; kind: 'creature' | 'object'; clickable: boolean; }

function GameCanvas({ rt, module, camApi }: { rt: GameRuntime; module: ModuleData; camApi: MutableRefObject<{ center: () => void } | null> }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const camRef = useRef<Camera>({ ...fitCamera(rt.getAreaDef() ?? module.areas[0], 1280, 720), zoom: 1.75 });
  const sizeRef = useRef({ w: 0, h: 0 });
  const hoverRef = useRef<string | null>(null);
  const freeCamRef = useRef(false);
  const lastAreaRef = useRef<string>('');
  const pointerRef = useRef<{ pointerId: number; button: number; startX: number; startY: number; lastX: number; lastY: number; dragging: boolean; mode: 'orbit' | 'pan' } | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current; const canvas = glCanvasRef.current; const overlay = overlayRef.current;
    if (!wrap || !canvas || !overlay) return;
    const stage = new Stage3D(canvas, overlay);
    const ro = new ResizeObserver(() => {
      const r = wrap.getBoundingClientRect();
      sizeRef.current = { w: Math.max(1, Math.floor(r.width)), h: Math.max(1, Math.floor(r.height)) };
    });
    ro.observe(wrap);

    const centerOnLeader = (resetZoom: boolean, resetAngles = false) => {
      const def = rt.getAreaDef(); if (!def) return;
      const s = sizeRef.current; if (s.w <= 0) return;
      const leader = rt.getLeader();
      const fit = fitCamera(def, s.w, s.h);
      const prev = camRef.current;
      camRef.current = {
        x: leader ? leader.x : fit.x, y: leader ? leader.y : fit.y,
        zoom: resetZoom ? 1.75 : prev.zoom,
        yaw: resetAngles ? fit.yaw : prev.yaw,
        pitch: resetAngles ? fit.pitch : prev.pitch,
      };
    };
    camApi.current = { center: () => { freeCamRef.current = false; centerOnLeader(false); } };

    if (sizeRef.current.w <= 0) {
      const r = wrap.getBoundingClientRect();
      sizeRef.current = { w: Math.max(1, Math.floor(r.width)), h: Math.max(1, Math.floor(r.height)) };
    }
    centerOnLeader(true, true);
    lastAreaRef.current = rt.currentAreaId;

    const pickAt = (clientX: number, clientY: number): Hit | null => {
      const def = rt.getAreaDef(); if (!def) return null;
      const s = sizeRef.current; const r = canvas.getBoundingClientRect();
      const sx = clientX - r.left, sy = clientY - r.top;
      const boxes: PickBox[] = [];
      const meta: { ref: string; kind: 'creature' | 'object'; clickable: boolean }[] = [];
      const add = (ref: string, kind: 'creature' | 'object', x: number, y: number, radius: number, height: number, clickable: boolean) => {
        boxes.push({ x, y, radius, height }); meta.push({ ref, kind, clickable });
      };
      const areaRt = rt.getAreaRt();
      for (const c of rt.party) if (c.alive) {
        const bp = rt.bpOf(c);
        const clickable = c.faction === 'hostile' || !!(bp && (bp.scripts.onClick || bp.dialogue));
        add(`@${c.id}`, 'creature', c.x, c.y, 0.52 * c.scale, creatureHeight(c.look.style, c.scale), clickable);
      }
      if (areaRt) {
        for (const c of areaRt.creatures) if (c.alive) {
          const bp = rt.bpOf(c);
          const clickable = c.faction === 'hostile' || !!(bp && (bp.scripts.onClick || bp.dialogue));
          add(`@${c.id}`, 'creature', c.x, c.y, 0.52 * c.scale, creatureHeight(c.look.style, c.scale), clickable);
        }
        for (const o of areaRt.objects) if (o.alive && o.kind === 'placeable') {
          const bp = getPlaceableBlueprint(module, o.blueprintId); if (!bp) continue;
          const big = bp.placeableKind === 'gate' || bp.placeableKind === 'beacon_core';
          add(`@${o.id}`, 'object', o.x, o.y, big ? 1.05 : 0.62, placeableHeight(bp.placeableKind), bp.usable);
        }
      }
      const idx = pickEntity3D(def, camRef.current, sx, sy, s.w, s.h, boxes);
      return idx >= 0 ? meta[idx] : null;
    };

    const updateHover = (clientX: number, clientY: number) => {
      const hit = pickAt(clientX, clientY);
      hoverRef.current = hit ? hit.ref : null;
      canvas.style.cursor = pointerRef.current?.dragging ? 'grabbing' : hit && hit.clickable ? 'pointer' : 'default';
    };

    const onDown = (e: PointerEvent) => {
      const pan = e.button === 1 || e.button === 2;
      const mode: 'orbit' | 'pan' = pan ? 'pan' : 'orbit';
      pointerRef.current = { pointerId: e.pointerId, button: e.button, startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, dragging: pan, mode };
      if (pan) { freeCamRef.current = true; canvas.style.cursor = 'grabbing'; }
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    };
    const onMove = (e: PointerEvent) => {
      const ps = pointerRef.current;
      if (!ps) { updateHover(e.clientX, e.clientY); return; }
      const dx = e.clientX - ps.lastX, dy = e.clientY - ps.lastY;
      ps.lastX = e.clientX; ps.lastY = e.clientY;
      if (ps.mode === 'pan') {
        const def = rt.getAreaDef(); if (!def) return;
        const s = sizeRef.current;
        panCamera(def, camRef.current, dx, dy, s.w, s.h);
        return;
      }
      if (!ps.dragging && Math.hypot(e.clientX - ps.startX, e.clientY - ps.startY) > 6) {
        ps.dragging = true; canvas.style.cursor = 'grabbing'; hoverRef.current = null;
      }
      if (ps.dragging) orbitCamera(camRef.current, dx, dy);
    };
    const onUp = (e: PointerEvent) => {
      const ps = pointerRef.current; pointerRef.current = null;
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      if (!ps) return;
      if (e.button === 0 && !ps.dragging) {
        const hit = pickAt(e.clientX, e.clientY);
        if (hit && hit.clickable) {
          if (hit.kind === 'creature') {
            const c = rt.resolveActor(hit.ref);
            if (c && c.faction === 'hostile') rt.clickHostile(hit.ref); else rt.commandInteract(hit.ref);
          } else rt.commandInteract(hit.ref);
          freeCamRef.current = false;
        } else {
          const def = rt.getAreaDef();
          if (def) {
            const r = canvas.getBoundingClientRect(); const s = sizeRef.current;
            const tile = pickTile3D(def, camRef.current, e.clientX - r.left, e.clientY - r.top, s.w, s.h);
            if (tile) { rt.commandMove(tile.x, tile.y); freeCamRef.current = false; }
          }
        }
      }
      updateHover(e.clientX, e.clientY);
    };
    const onLeave = () => { if (!pointerRef.current) { hoverRef.current = null; } };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cam = camRef.current;
      cam.zoom = Math.max(0.95, Math.min(3.6, cam.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    };
    const onCtx = (e: Event) => e.preventDefault();
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onCtx);

    let raf = 0; let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
      rt.tick(dt);
      const def = rt.getAreaDef();
      const s = sizeRef.current; const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (def && s.w > 0 && s.h > 0) {
        if (lastAreaRef.current !== rt.currentAreaId) {
          lastAreaRef.current = rt.currentAreaId; freeCamRef.current = false; centerOnLeader(true, true);
        }
        const leader = rt.getLeader();
        if (leader && !freeCamRef.current) {
          const k = 1 - Math.exp(-7 * dt);
          const cam = camRef.current;
          cam.x += (leader.x - cam.x) * k; cam.y += (leader.y - cam.y) * k;
        }
        stage.render({
          mode: 'play', module, area: def, cam: camRef.current, width: s.w, height: s.h, dpr,
          time: now / 1000, runtime: rt, hoverRuntimeRef: hoverRef.current,
        });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); stage.dispose();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onCtx);
      camApi.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="play-canvas-wrap" ref={wrapRef}>
      <canvas className="play-canvas" ref={glCanvasRef} aria-label="Game viewport" />
      <canvas ref={overlayRef} className="stage-overlay" aria-hidden="true" />
    </div>
  );
}

/* ------------------------------- minimap ------------------------------ */

function Minimap({ rt, module, version }: { rt: GameRuntime; module: ModuleData; version: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current; if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = 190, H = 128;
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) { canvas.width = W * dpr; canvas.height = H * dpr; }
    const ctx = canvas.getContext('2d'); if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#081018'; ctx.fillRect(0, 0, W, H);
    const def = rt.getAreaDef(); if (!def) return;
    const pad = 7;
    const sc = Math.min((W - pad * 2) / def.width, (H - pad * 2) / def.height);
    const ox = (W - def.width * sc) / 2, oy = (H - def.height * sc) / 2;
    for (let y = 0; y < def.height; y++) for (let x = 0; x < def.width; x++) {
      const t = def.tiles[y * def.width + x]; if (!t) continue;
      ctx.fillStyle = TILE_SWATCH[t.k] ?? '#555';
      ctx.fillRect(ox + x * sc, oy + y * sc, sc + 0.5, sc + 0.5);
      if (t.solid) { ctx.fillStyle = 'rgba(5,8,14,0.5)'; ctx.fillRect(ox + x * sc, oy + y * sc, sc + 0.5, sc + 0.5); }
      else if (t.h > 0) { ctx.fillStyle = `rgba(255,255,255,${Math.min(0.16, t.h * 0.04)})`; ctx.fillRect(ox + x * sc, oy + y * sc, sc + 0.5, sc + 0.5); }
    }
    const areaRt = rt.getAreaRt();
    const px = (x: number) => ox + (x + 0.5) * sc, py = (y: number) => oy + (y + 0.5) * sc;
    if (areaRt) {
      for (const o of areaRt.objects) {
        if (!o.alive || o.kind !== 'placeable') continue;
        const bp = getPlaceableBlueprint(module, o.blueprintId); if (!bp) continue;
        if (bp.placeableKind === 'crate' || bp.placeableKind === 'pillar') continue;
        ctx.fillStyle = bp.placeableKind === 'gate' ? '#b79cff' : bp.questMarker ? '#f2c768' : bp.usable ? '#8fe9ef' : 'rgba(240,180,90,0.75)';
        ctx.beginPath(); ctx.arc(px(o.x), py(o.y), bp.questMarker || bp.usable ? 2.6 : 1.8, 0, Math.PI * 2); ctx.fill();
      }
      for (const c of areaRt.creatures) {
        if (!c.alive) continue;
        ctx.fillStyle = c.faction === 'hostile' ? '#ff5f52' : '#6fe0c0';
        if (c.faction === 'hostile') { ctx.beginPath(); ctx.arc(px(c.x), py(c.y), 3, 0, Math.PI * 2); ctx.fill(); }
        else { ctx.fillRect(px(c.x) - 2, py(c.y) - 2, 4, 4); }
      }
    }
    for (const p of rt.party) {
      if (!p.alive) continue;
      ctx.beginPath(); ctx.arc(px(p.x), py(p.y), p.isLeader ? 4 : 3, 0, Math.PI * 2);
      ctx.fillStyle = p.isLeader ? '#ffd77a' : '#74e2e8'; ctx.fill();
      ctx.lineWidth = 1.3; ctx.strokeStyle = '#071018'; ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(160,190,205,0.25)'; ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
  }, [version, rt, module]);
  return <canvas ref={ref} className="minimap-canvas" style={{ width: 190, height: 128 }} aria-label="Minimap" />;
}

/* ------------------------------ dialogue ------------------------------ */

function TypeText({ text }: { text: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(0);
    if (!text) return;
    const id = window.setInterval(() => {
      setN(v => {
        if (v >= text.length) { window.clearInterval(id); return v; }
        return Math.min(text.length, v + 2);
      });
    }, 15);
    return () => window.clearInterval(id);
  }, [text]);
  return (
    <p className="dialogue-text" onClick={() => setN(text.length)} title="Click to reveal all">
      {text.slice(0, n)}<span className={`dialogue-caret ${n >= text.length ? 'done' : ''}`} />
    </p>
  );
}

function DialogueOverlay({ rt }: { rt: GameRuntime }) {
  const d = rt.dialogue as DialogueView;
  const owner = rt.resolveActor(d.ownerRef);
  const player = rt.getLeader();
  const constructLook: CreatureLook = { style: 'construct', primary: '#26566a', secondary: '#6c93a2', accent: '#83eef5' };
  const narratorLook: CreatureLook = { style: 'mage', primary: '#3d446e', secondary: '#7378b3', accent: '#e8c47a' };
  const look = d.speaker === 'player' ? player?.look : d.speaker === 'narrator' ? narratorLook : owner?.look ?? constructLook;
  const name = d.speaker === 'player' ? d.playerName : d.speaker === 'narrator' ? 'Narrator' : d.ownerName;
  const role = d.speaker === 'player' ? 'Player Character' : d.speaker === 'narrator' ? 'Chronicle' : d.ownerRole;
  return (
    <div className="dialogue-wrap">
      <div className="dialogue-card">
        <div className="dialogue-portrait">
          <Portrait look={look} size={92} />
          <span className="dialogue-portrait-glow" style={{ background: look?.accent ?? '#e6b85c' }} />
        </div>
        <div className="dialogue-content">
          <div className="dialogue-kicker">{role}</div>
          <div className="dialogue-name">{name}</div>
          <TypeText key={d.dialogueId + ':' + d.nodeId} text={d.text} />
          <div className="dialogue-actions">
            {d.choices.map(c => (
              <button key={c.index} className="dialogue-choice" onClick={() => rt.chooseDialogueChoice(c.index)}>
                <span className="choice-diamond">◆</span><span>{c.text}</span>
              </button>
            ))}
            {d.choices.length === 0 && d.canContinue && <button className="dialogue-continue" onClick={() => rt.advanceDialogue()}>Continue <span>▸</span></button>}
            {d.choices.length === 0 && d.isEnd && <button className="dialogue-continue" onClick={() => rt.advanceDialogue()}>End conversation <span>▸</span></button>}
            {d.choices.length > 0 && <div className="dialogue-hint">Choose a reply</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ----------------------------- save / load ---------------------------- */

function SaveLoadDialog({ mode, saves, onSave, onLoad, onDelete, onClose }: {
  mode: 'save' | 'load'; saves: SaveSlot[]; onSave: (slotId: string) => boolean; onLoad: (slotId: string) => boolean; onDelete: (slotId: string) => void; onClose: () => void;
}) {
  const slots = [QUICKSAVE_ID, ...SAVE_SLOTS];
  return (
    <Modal title={mode === 'save' ? 'Save Game' : 'Load Game'} subtitle={mode === 'save' ? 'Snapshots are stored in this browser. Three slots plus quick save.' : 'Pick a snapshot to restore. The game resumes in the saved area.'}
      icon={mode === 'save' ? <Save size={20} /> : <FolderOpen size={20} />} onClose={onClose} size="md"
      footer={<><span className="hint-text">F5 quick save · F9 quick load</span><div className="spacer" /><button className="btn btn-ghost" onClick={onClose}>Close</button></>}>
      <div className="save-list">
        {slots.map(id => {
          const slot = saves.find(s => s.id === id);
          const label = id === QUICKSAVE_ID ? 'Quick Save' : `Slot ${id.replace('slot', '')}`;
          return (
            <div key={id} className={`save-row ${slot ? 'has-save' : ''}`}>
              <div className="save-glyph">{id === QUICKSAVE_ID ? <Sparkles size={17} /> : <Save size={17} />}</div>
              <div className="save-main">
                <strong>{label}</strong>
                {slot ? (
                  <>
                    <span className="save-title">{slot.name}</span>
                    <span className="save-meta">{slot.areaName} · Level {slot.level} · {formatTime(slot.playTime)} · {new Date(slot.timestamp).toLocaleString()}</span>
                  </>
                ) : <span className="save-meta empty">Empty slot</span>}
              </div>
              <div className="save-actions">
                {mode === 'save' && <button className="btn btn-small btn-primary" onClick={() => onSave(id)}>{slot ? 'Overwrite' : 'Save'}</button>}
                {mode === 'load' && <button className="btn btn-small btn-primary" disabled={!slot} onClick={() => onLoad(id)}>Load</button>}
                {slot && <button className="icon-btn icon-btn-small icon-btn-danger" title="Delete save" onClick={() => { if (window.confirm(`Delete ${label}?`)) onDelete(id); }}><Trash2 size={14} /></button>}
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

/* -------------------------------- journal ----------------------------- */

function JournalDialog({ rt, onClose }: { rt: GameRuntime; onClose: () => void }) {
  return (
    <Modal title="Journal" subtitle="Quests, stages and completed objectives." icon={<BookOpen size={20} />} onClose={onClose} size="md"
      footer={<><div className="spacer" /><button className="btn btn-primary" onClick={onClose}>Close</button></>}>
      {rt.quests.length === 0 && <div className="empty-state">Your journal is empty. Explore, talk to people and investigate objects.</div>}
      <div className="journal-list">
        {[...rt.quests].reverse().map(q => (
          <div key={q.name} className={`journal-quest ${q.status === 'complete' ? 'complete' : ''}`}>
            <div className="journal-head">
              <h4>{q.name}</h4>
              <span className={`badge ${q.status === 'complete' ? 'badge-teal' : 'badge-gold'}`}>{q.status === 'complete' ? 'COMPLETE' : 'ACTIVE'}</span>
            </div>
            {q.stage && <p className="journal-stage"><span>Current objective</span>{q.stage}</p>}
            {q.entries.length > 0 && <ul className="journal-entries">{q.entries.map((e, i) => <li key={i}>{e}</li>)}</ul>}
          </div>
        ))}
      </div>
    </Modal>
  );
}

/* ------------------------------ end screen ---------------------------- */

function formatBigTime(sec: number): string { return formatTime(sec); }

function EndScreenOverlay({ end, onExit, onLoad }: { end: EndScreen; onExit: () => void; onLoad: () => void }) {
  const victory = end.kind === 'victory';
  return (
    <div className="modal-backdrop play-result-backdrop">
      <div className={`result-card ${victory ? 'victory' : 'defeat'}`}>
        <div className="result-glow" />
        <div className="result-emblem">{victory ? <Trophy size={34} /> : <Skull size={32} />}</div>
        <div className="result-kicker">{victory ? 'MODULE COMPLETE' : 'DEFEAT'}</div>
        <h2>{end.title}</h2>
        <p>{end.text}</p>
        <div className="result-stats">
          <div><Star size={16} /><strong>{end.stats.xp}</strong><span>XP earned</span></div>
          <div><Check size={16} /><strong>{end.stats.questsCompleted}</strong><span>quest{end.stats.questsCompleted === 1 ? '' : 's'} complete</span></div>
          <div><Coins size={16} /><strong>{end.stats.gold}</strong><span>credits</span></div>
          <div><Compass size={16} /><strong>{formatBigTime(end.stats.playTime)}</strong><span>play time</span></div>
        </div>
        <div className="result-actions">
          <button className="btn btn-primary btn-large" onClick={onExit}><LogOut size={16} /> Return to Toolset</button>
          <button className="btn btn-ghost btn-large" onClick={onLoad}><FolderOpen size={16} /> Load Save</button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------- play view ---------------------------- */

export function PlayView({ module, onExit }: PlayProps) {
  const [rt] = useState<GameRuntime>(() => { const r = new GameRuntime(module); r.startNew(); return r; });
  const version = useRuntimeVersion(rt);
  const camApi = useRef<{ center: () => void } | null>(null);
  const area = rt.getAreaDef() ?? module.areas[0];
  const [journalOpen, setJournalOpen] = useState(false);
  const [saveLoad, setSaveLoad] = useState<'save' | 'load' | null>(null);
  const [pauseMenu, setPauseMenu] = useState(false);
  const [saves, setSaves] = useState<SaveSlot[]>(() => loadSaves(module.id));
  const overlayRef = useRef(false);
  const wasPausedRef = useRef(false);

  const beginOverlay = () => {
    if (!overlayRef.current) { wasPausedRef.current = rt.paused; overlayRef.current = true; rt.setPaused(true); }
  };
  const finishOverlay = () => {
    overlayRef.current = false;
    if (!wasPausedRef.current && !rt.endScreen && !rt.dialogue) rt.setPaused(false);
  };
  const openJournal = () => { if (rt.endScreen || rt.dialogue) return; beginOverlay(); setPauseMenu(false); setSaveLoad(null); setJournalOpen(true); };
  const closeJournal = () => { setJournalOpen(false); finishOverlay(); };
  const openSaveLoad = (mode: 'save' | 'load') => {
    if (rt.dialogue) return;
    if (mode === 'save' && rt.endScreen) return;
    if (!rt.endScreen) beginOverlay();
    setPauseMenu(false); setJournalOpen(false); setSaves(loadSaves(module.id)); setSaveLoad(mode);
  };
  const closeSaveLoad = () => { setSaveLoad(null); if (!rt.endScreen) finishOverlay(); };
  const openPauseMenu = () => { if (rt.endScreen || rt.dialogue) return; beginOverlay(); setPauseMenu(true); };
  const closePauseMenu = () => { setPauseMenu(false); finishOverlay(); };
  const exitNow = () => onExit(rt.log);

  const doSaveToSlot = (slotId: string): boolean => {
    const def = rt.getAreaDef();
    const slot: SaveSlot = {
      id: slotId, name: slotId === QUICKSAVE_ID ? 'Quick Save' : `${def?.name ?? 'Area'} — ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      timestamp: Date.now(), areaName: def?.name ?? 'Unknown area', moduleName: module.name, playTime: rt.playTime, level: levelFromXp(rt.xp), data: rt.serialize(),
    };
    const ok = writeSave(module.id, slot);
    if (ok) setSaves(loadSaves(module.id));
    else rt.addToast('Save failed: browser local storage is full.', 'warn', 5);
    return ok;
  };
  const doLoadSlot = (slotId: string): boolean => {
    const slot = loadSaves(module.id).find(s => s.id === slotId);
    if (!slot) return false;
    const ok = rt.loadSave(slot.data as RuntimeSave);
    if (ok) {
      overlayRef.current = false;
      setJournalOpen(false); setPauseMenu(false); setSaveLoad(null);
      rt.addToast('Game loaded.', 'info', 2.6);
    } else rt.addToast('That save could not be loaded.', 'warn', 3.5);
    return ok;
  };
  const doQuickSave = () => { if (doSaveToSlot(QUICKSAVE_ID)) rt.addToast('Quick saved.', 'info', 2.4); };
  const doQuickLoad = () => { if (!doLoadSlot(QUICKSAVE_ID)) rt.addToast('No quick save yet. Press F5 to make one.', 'warn', 3); };
  const handleDeleteSlot = (slotId: string) => {
    setSaves(deleteSave(module.id, slotId));
  };

  /* keyboard shortcuts */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.key === 'Escape') {
        if (journalOpen) { closeJournal(); return; }
        if (saveLoad) { closeSaveLoad(); return; }
        if (pauseMenu) { closePauseMenu(); return; }
        if (!rt.dialogue && !rt.endScreen) openPauseMenu();
        return;
      }
      if (journalOpen || saveLoad || pauseMenu) return;
      if (rt.dialogue) {
        if (e.code === 'Space' || e.key === 'Enter') {
          e.preventDefault();
          if (e.repeat) return;
          if (rt.dialogue.canContinue || rt.dialogue.isEnd) rt.advanceDialogue();
        }
        return;
      }
      if (rt.endScreen) return;
      if (e.code === 'Space') { e.preventDefault(); rt.togglePause(); return; }
      if (e.key === 'F5') { e.preventDefault(); doQuickSave(); return; }
      if (e.key === 'F9') { e.preventDefault(); doQuickLoad(); return; }
      if (e.key === 'h' || e.key === 'H') { rt.useMedpac(); return; }
      if (e.key === 'j' || e.key === 'J') { openJournal(); return; }
      if (e.key === 'c' || e.key === 'C') { camApi.current?.center(); return; }
      if (/^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        const p = rt.party[idx];
        if (p && p.alive) rt.selectPartyMember(`@${p.id}`);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rt, module, journalOpen, saveLoad, pauseMenu]);

  const activeQuests = rt.quests.filter(q => q.status === 'active');
  const quest = activeQuests[activeQuests.length - 1] ?? null;
  const toasts = rt.getActiveToasts();
  const recentLogs = rt.log.slice(-5);
  const dialogueOpen = !!rt.dialogue;

  return (
    <div className="play-root">
      <GameCanvas rt={rt} module={module} camApi={camApi} />

      {/* top-left plaque */}
      <div className="hud-top-left">
        <div className="hud-crest"><Compass size={19} /></div>
        <div>
          <span className="hud-kicker">ODYSSEY ENGINE · PLAYTEST</span>
          <h1>{area.name}</h1>
          <p>{module.name} · {area.ambient}</p>
        </div>
      </div>

      {/* quest tracker */}
      {!dialogueOpen && !rt.endScreen && (
        <div className="hud-quest">
          <div className="hud-quest-label"><span className="hint-diamond" />{quest ? 'Active quest' : 'Now exploring'}</div>
          {quest ? (
            <>
              <h3>{quest.name}</h3>
              <p>{quest.stage || 'No current objective.'}</p>
              {activeQuests.length > 1 && <small>+{activeQuests.length - 1} more active {activeQuests.length - 1 === 1 ? 'quest' : 'quests'} · J to open journal</small>}
            </>
          ) : (
            <p>Explore {area.name}. Look for people to talk to and objects to use.</p>
          )}
        </div>
      )}

      {/* paused banner */}
      {rt.paused && !dialogueOpen && !rt.endScreen && !journalOpen && !saveLoad && !pauseMenu && (
        <div className="pause-banner"><Pause size={16} /> PAUSED <span>Space to resume</span></div>
      )}

      {/* toasts */}
      {!dialogueOpen && (
        <div className="hud-toasts">
          {toasts.map((t) => (
            <div key={t.id} className={`toast toast-${t.kind}`}>
              {t.kind === 'xp' ? <Star size={14} /> : t.kind === 'warn' ? <AlertTriangle size={14} /> : t.kind === 'loot' ? <Coins size={14} /> : <Info size={14} />}
              <span>{t.text}</span>
            </div>
          ))}
        </div>
      )}

      {/* minimap + system buttons */}
      <div className="hud-top-right">
        <div className="minimap-head"><span><Compass size={13} /> Region map</span><em>{area.width}×{area.height}</em></div>
        <Minimap rt={rt} module={module} version={version} />
        <div className="minimap-legend"><span><i className="lg-self" />Party</span><span><i className="lg-enemy" />Hostile</span><span><i className="lg-obj" />Usable</span></div>
        <div className="minimap-buttons">
          <button className="hud-mini-btn" title="Center camera on party (C)" onClick={() => camApi.current?.center()}><Crosshair size={14} /><span>Center</span></button>
          <button className="hud-mini-btn" title="Save game" onClick={() => openSaveLoad('save')}><Save size={14} /><span>Save</span></button>
          <button className="hud-mini-btn" title="Load game" onClick={() => openSaveLoad('load')}><FolderOpen size={14} /><span>Load</span></button>
          <button className="hud-mini-btn danger" title="Exit to the toolset" onClick={exitNow}><LogOut size={14} /><span>Exit</span></button>
        </div>
      </div>

      {/* party frames */}
      <div className="hud-party">
        {rt.party.map((p, idx) => {
          const bp = rt.bpOf(p);
          const selected = rt.selectedPartyRef === `@${p.id}`;
          return (
            <button key={p.id} disabled={!p.alive} className={`party-card ${selected ? 'selected' : ''} ${!p.alive ? 'dead' : ''}`} onClick={() => rt.selectPartyMember(`@${p.id}`)} title={`${p.name} — press ${idx + 1} to select`}>
              <span className="party-key">{idx + 1}</span>
              <Portrait look={p.look} size={46} dim={!p.alive} />
              <div className="party-info">
                <div className="party-name">{p.name}{p.isLeader && <em>LEAD</em>}</div>
                <div className="party-role">{bp?.role ?? 'Party'}</div>
                <div className="hp-bar"><i style={{ width: `${Math.max(0, Math.min(100, (p.hp / p.maxHp) * 100))}%` }} /></div>
                <div className="hp-text">{p.alive ? `${p.hp} / ${p.maxHp} HP` : 'Fallen'}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* tally */}
      {!rt.endScreen && (
        <div className="hud-tally">
          <span><Star size={12} /> Lv {levelFromXp(rt.xp)} · {rt.xp} XP</span>
          <span><Coins size={12} /> {rt.gold} credits</span>
          <span><Heart size={12} /> {rt.playTime < 600 ? formatTime(rt.playTime) : formatTime(rt.playTime)}</span>
        </div>
      )}

      {/* action bar */}
      {!dialogueOpen && !rt.endScreen && (
        <div className="hud-actions">
          <button className="action-btn" onClick={() => rt.useMedpac()} title="Use a medpac on the selected party member (H)">
            <span className="action-ico"><Heart size={19} /></span><span className="action-label">Medpac</span><em>{rt.medpacs}</em><kbd>H</kbd>
          </button>
          <button className={`action-btn ${rt.paused ? 'active' : ''}`} onClick={() => rt.togglePause()} title="Pause / resume (Space)">
            <span className="action-ico">{rt.paused ? <Play size={19} /> : <Pause size={19} />}</span><span className="action-label">{rt.paused ? 'Resume' : 'Pause'}</span><kbd>Space</kbd>
          </button>
          <button className="action-btn" onClick={openJournal} title="Open journal (J)">
            <span className="action-ico"><BookOpen size={19} /></span><span className="action-label">Journal</span>{activeQuests.length > 0 && <em>{activeQuests.length}</em>}<kbd>J</kbd>
          </button>
          <button className="action-btn" onClick={() => camApi.current?.center()} title="Center camera on party (C)">
            <span className="action-ico"><Crosshair size={19} /></span><span className="action-label">Center</span><kbd>C</kbd>
          </button>
        </div>
      )}

      {/* event log */}
      {!dialogueOpen && !rt.endScreen && (
        <div className="hud-log">
          <div className="hud-log-head"><Swords size={12} /> Event log</div>
          {recentLogs.length === 0 && <div className="hud-log-empty">No events yet.</div>}
          {recentLogs.map(l => <div key={l.id} className={`hud-log-line hl-${l.kind}`}>{l.message}</div>)}
        </div>
      )}

      {/* first-minute hints */}
      {!dialogueOpen && !rt.endScreen && rt.playTime < 16 && (rt.xp === 0 && rt.quests.length === 0) && (
        <div className="hud-hint">
          <span><b>Left-click</b> ground to move</span><span><b>Click</b> people and glowing objects to interact</span><span><b>Left-drag</b> orbit · <b>right-drag</b> pan</span><span><b>Space</b> pause</span><span><b>H</b> medpac</span><span><b>J</b> journal</span>
        </div>
      )}

      {dialogueOpen && <DialogueOverlay rt={rt} />}

      {journalOpen && <JournalDialog rt={rt} onClose={closeJournal} />}

      {saveLoad && (
        <SaveLoadDialog mode={saveLoad} saves={saves}
          onSave={(id) => doSaveToSlot(id)}
          onLoad={(id) => doLoadSlot(id)}
          onDelete={handleDeleteSlot}
          onClose={closeSaveLoad} />
      )}

      {pauseMenu && (
        <Modal title="Playtest Paused" subtitle="The world is waiting." icon={<Pause size={20} />} onClose={closePauseMenu} size="sm">
          <div className="pause-menu-buttons">
            <button className="btn btn-primary btn-block" onClick={closePauseMenu}><Play size={15} /> Resume</button>
            <button className="btn btn-ghost btn-block" onClick={() => openSaveLoad('save')}><Save size={15} /> Save Game</button>
            <button className="btn btn-ghost btn-block" onClick={() => openSaveLoad('load')}><FolderOpen size={15} /> Load Game</button>
            <button className="btn btn-ghost btn-block" onClick={openJournal}><BookOpen size={15} /> Journal</button>
            <button className="btn btn-ghost btn-block" onClick={exitNow}><LogOut size={15} /> Exit to Toolset</button>
            <p className="hint-text center">Quicksave with F5, quick load with F9. Changes in playtest never edit the module.</p>
          </div>
        </Modal>
      )}

      {rt.endScreen && !saveLoad && (
        <EndScreenOverlay end={rt.endScreen} onExit={exitNow} onLoad={() => openSaveLoad('load')} />
      )}

    </div>
  );
}
