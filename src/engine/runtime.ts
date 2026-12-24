import type {
  CreatureBlueprint, CreatureLook, Faction, LogEntry, ModuleData,
} from './types';
import {
  defaultCreatureBlueprint, getArea, getBlueprint, getCreatureBlueprint, getPlaceableBlueprint,
  getTriggerBlueprint, slug,
} from './helpers';
import { inTriggerShape, type Pt } from './iso';
import { findPath, nearestWalkable, smoothPath } from './pathfinding';
import {
  formatScriptError, isTruthy, parseScript, runScriptProgram, valueToString,
  type BuiltinTable, type LocationValue, type Program, type ScriptContext, type ScriptValue,
} from './script';
import { lookup2DA, tryParse2DA, type Parsed2DA } from './twoDA';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface RtAction {
  type: 'move' | 'attack' | 'wait' | 'say' | 'conversation' | 'interact';
  x?: number; y?: number;
  targetRef?: string;
  dialogueId?: string;
  seconds?: number;
  text?: string;
  t?: number;
  started?: boolean;
  path?: Pt[];
  pathIdx?: number;
  chaseT?: number;
}

export interface RtCreature {
  id: string;
  blueprintId: string;
  tag: string;
  name: string;
  look: CreatureLook;
  scale: number;
  faction: Faction;
  ai: 'passive' | 'defend' | 'aggressive';
  aggroRadius: number;
  isParty: boolean;
  isLeader: boolean;
  companionIndex: number;
  x: number; y: number; facing: number;
  hp: number; maxHp: number;
  attackBonus: number; defense: number; damageMin: number; damageMax: number;
  attackRange: number; ranged: boolean; speed: number;
  attackCd: number; swing: number; hitFlash: number;
  queue: RtAction[];
  moving: boolean;
  speech?: { text: string; until: number };
  localVars: Record<string, ScriptValue>;
  alive: boolean;
  deadAt: number;
  xpAwarded: boolean;
  aggroed: boolean;
  provokedUntil: number;
  retaliateUntil: number;
}

export interface RtObject {
  id: string;
  kind: 'placeable' | 'trigger' | 'waypoint';
  blueprintId: string;
  tag: string;
  name: string;
  x: number; y: number;
  alive: boolean;
  localVars: Record<string, ScriptValue>;
  speech?: { text: string; until: number };
}

export interface RtArea {
  initialized: boolean;
  creatures: RtCreature[];
  objects: RtObject[];
  triggersInside: Record<string, boolean>;
  vars: Record<string, ScriptValue>;
}

export interface RtQuest {
  name: string;
  status: 'active' | 'complete';
  stage: string;
  entries: string[];
}

export interface DialogueChoiceView { index: number; text: string; }
export interface DialogueView {
  dialogueId: string;
  nodeId: string;
  speaker: 'npc' | 'player' | 'narrator';
  text: string;
  choices: DialogueChoiceView[];
  canContinue: boolean;
  isEnd: boolean;
  ownerRef: string;
  ownerName: string;
  ownerRole: string;
  playerName: string;
}

export interface EndScreen {
  kind: 'victory' | 'defeat';
  title: string;
  text: string;
  stats: { xp: number; playTime: number; gold: number; questsCompleted: number };
}

export interface Toast { id: number; text: string; kind: 'info' | 'xp' | 'warn' | 'loot'; until: number; }
export interface FloatText { id: number; x: number; y: number; text: string; color: string; born: number; until: number; big?: boolean; }
export interface Bolt { x1: number; y1: number; x2: number; y2: number; t: number; color: string; }

export interface RuntimeSave {
  version: 1;
  moduleId: string;
  currentAreaId: string;
  areas: Record<string, RtArea>;
  party: RtCreature[];
  globals: { ints: Record<string, number>; floats: Record<string, number>; strings: Record<string, string> };
  moduleVars: Record<string, ScriptValue>;
  quests: RtQuest[];
  gold: number;
  medpacs: number;
  xp: number;
  playTime: number;
  selectedPartyRef: string | null;
  partyAttackTargetRef: string | null;
  log: LogEntry[];
  nextId: number;
  time: number;
}

export const MEDPAC_HEAL = 24;
export const QUICKSAVE_ID = 'quick';
export const SAVE_SLOTS = ['slot1', 'slot2', 'slot3'];

export function levelFromXp(xp: number): number {
  return Math.min(12, 1 + Math.floor(xp / 120));
}

function randInt(min: number, max: number): number {
  const lo = Math.min(min, max), hi = Math.max(min, max);
  return Math.floor(lo + Math.random() * (hi - lo + 1));
}

function isLocation(v: ScriptValue): v is LocationValue {
  return !!v && typeof v === 'object' && (v as LocationValue).__location === true;
}

/* ------------------------------------------------------------------ */
/* Runtime                                                             */
/* ------------------------------------------------------------------ */

export class GameRuntime {
  readonly module: ModuleData;

  time = 0;
  playTime = 0;
  paused = false;
  started = false;
  currentAreaId = '';
  areas: Record<string, RtArea> = {};
  party: RtCreature[] = [];
  globals: { ints: Record<string, number>; floats: Record<string, number>; strings: Record<string, string> } = { ints: {}, floats: {}, strings: {} };
  moduleVars: Record<string, ScriptValue> = {};
  quests: RtQuest[] = [];
  gold = 0;
  medpacs = 3;
  xp = 0;
  selectedPartyRef: string | null = null;
  partyAttackTargetRef: string | null = null;
  log: LogEntry[] = [];
  toasts: Toast[] = [];
  dialogue: DialogueView | null = null;
  endScreen: EndScreen | null = null;
  fade = 0;
  shake = 0;
  floatTexts: FloatText[] = [];
  bolts: Bolt[] = [];
  heartbeatT = 0;
  nextId = 1;

  private version = 0;
  private listeners = new Set<() => void>();
  private emitAcc = 0;
  private logSeq = 0;
  private toastSeq = 0;
  private floatSeq = 0;
  private programCache = new Map<string, { source: string; prog: Program }>();
  private tableCache = new Map<string, { text: string; table: Parsed2DA | null }>();
  private dialogueOwnerRef: string | null = null;
  private reportedMissingScripts = new Set<string>();

  constructor(module: ModuleData) {
    this.module = module;
  }

  /* ----------------------------- events ----------------------------- */
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  getVersion = (): number => this.version;
  emit(): void {
    this.version++;
    for (const fn of [...this.listeners]) fn();
  }

  /* ----------------------------- logging ---------------------------- */
  addLog(message: string, kind: LogEntry['kind'] = 'info'): void {
    this.log.push({ id: `l${++this.logSeq}`, time: this.time, kind, message });
    if (this.log.length > 160) this.log.splice(0, this.log.length - 160);
  }
  addToast(text: string, kind: Toast['kind'] = 'info', duration = 4.2): void {
    this.toasts.push({ id: ++this.toastSeq, text, kind, until: this.time + duration });
    if (this.toasts.length > 6) this.toasts.shift();
  }
  getActiveToasts(): Toast[] {
    return this.toasts.filter(t => t.until > this.time);
  }

  /* --------------------------- area helpers ------------------------- */
  getAreaDef(areaId = this.currentAreaId) {
    return getArea(this.module, areaId);
  }
  getAreaRt(areaId = this.currentAreaId): RtArea | undefined {
    return this.areas[areaId];
  }
  ensureArea(areaId = this.currentAreaId): RtArea | null {
    const def = this.getAreaDef(areaId);
    if (!def) return null;
    if (!this.areas[areaId]) this.initArea(areaId);
    return this.areas[areaId] ?? null;
  }
  initArea(areaId: string): void {
    const def = this.getAreaDef(areaId);
    if (!def) return;
    const rt: RtArea = { initialized: true, creatures: [], objects: [], triggersInside: {}, vars: {} };
    for (const inst of def.instances) {
      const bp = getBlueprint(this.module, inst.blueprintId);
      if (!bp) continue;
      if (bp.kind === 'creature') {
        const c = this.makeCreature(bp, inst.x, inst.y);
        c.tag = inst.tag;
        c.isParty = false; c.isLeader = false;
        if (c.faction === 'party') c.faction = 'friendly';
        rt.creatures.push(c);
      } else {
        rt.objects.push({
          id: `o${this.nextId++}`, kind: bp.kind, blueprintId: bp.id, tag: inst.tag,
          name: bp.name, x: inst.x, y: inst.y, alive: true, localVars: {},
        });
      }
    }
    this.areas[areaId] = rt;
  }

  getLeader(): RtCreature | null {
    return this.party.find(p => p.alive && p.isLeader) ?? this.party.find(p => p.alive) ?? null;
  }

  bpOf(actor: RtCreature): CreatureBlueprint | undefined {
    return getCreatureBlueprint(this.module, actor.blueprintId);
  }

  resolveActor(ref: string | null | undefined): RtCreature | null {
    if (!ref || !ref.startsWith('@c')) return null;
    const id = ref.slice(1);
    for (const p of this.party) if (p.id === id) return p;
    for (const ar of Object.values(this.areas)) for (const c of ar.creatures) if (c.id === id) return c;
    return null;
  }
  resolveObject(ref: string | null | undefined): RtObject | null {
    if (!ref || !ref.startsWith('@o')) return null;
    const id = ref.slice(1);
    for (const ar of Object.values(this.areas)) for (const o of ar.objects) if (o.id === id) return o;
    return null;
  }
  resolveStore(ref: string | null | undefined): Record<string, ScriptValue> | null {
    if (!ref) return null;
    if (ref.startsWith('@c')) return this.resolveActor(ref)?.localVars ?? null;
    if (ref.startsWith('@o')) return this.resolveObject(ref)?.localVars ?? null;
    if (ref.startsWith('@area:')) {
      const id = ref.slice(6);
      return this.ensureArea(id)?.vars ?? null;
    }
    if (ref === '@module') return this.moduleVars;
    return null;
  }
  private isTargetInPlay(target: RtCreature | RtObject): boolean {
    if ('attackBonus' in target) {
      if (target.isParty) return true;
      return !!this.getAreaRt()?.creatures.includes(target);
    }
    return !!this.getAreaRt()?.objects.includes(target);
  }

  /* --------------------------- creature make ------------------------ */
  private makeCreature(bp: CreatureBlueprint, x: number, y: number): RtCreature {
    return {
      id: `c${this.nextId++}`, blueprintId: bp.id, tag: slug(bp.id.replace(/^bp_/, ''), 'creature'),
      name: bp.name, look: { ...bp.look }, scale: bp.scale || 1,
      faction: bp.faction, ai: bp.ai, aggroRadius: bp.aggroRadius,
      isParty: false, isLeader: false, companionIndex: 0,
      x, y, facing: 1, hp: bp.hp, maxHp: bp.hp,
      attackBonus: bp.attackBonus, defense: bp.defense,
      damageMin: bp.damageMin, damageMax: bp.damageMax,
      attackRange: bp.attackRange, ranged: bp.ranged, speed: bp.speed,
      attackCd: Math.random() * 0.7, swing: 0, hitFlash: 0,
      queue: [], moving: false, localVars: {},
      alive: bp.hp > 0, deadAt: 0, xpAwarded: false, aggroed: false, provokedUntil: 0, retaliateUntil: 0,
    };
  }

  private uniqueRuntimeTag(rt: RtArea, base: string): string {
    const tags = new Set<string>();
    for (const p of this.party) tags.add(p.tag);
    for (const c of rt.creatures) tags.add(c.tag);
    for (const o of rt.objects) tags.add(o.tag);
    const root = slug(base, 'spawn');
    if (!tags.has(root)) return root;
    let n = 2;
    while (tags.has(`${root}_${n}`)) n++;
    return `${root}_${n}`;
  }

  private freeSpot(areaDef: NonNullable<ReturnType<GameRuntime['getAreaDef']>>, cx: number, cy: number, used: Set<string>, preferRing = 1): Pt {
    for (let r = preferRing; r <= preferRing + 10; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = cx + dx, y = cy + dy;
          const tile = (x >= 0 && y >= 0 && x < areaDef.width && y < areaDef.height) ? areaDef.tiles[y * areaDef.width + x] : undefined;
          if (!tile || tile.k === 'water' || tile.solid) continue;
          const key = `${x},${y}`;
          if (used.has(key)) continue;
          return { x, y };
        }
      }
    }
    return nearestWalkable(areaDef, cx, cy, 8) ?? { x: cx, y: cy };
  }

  /* --------------------------- new game ----------------------------- */
  startNew(): void {
    this.time = 0; this.playTime = 0; this.paused = false; this.started = true;
    this.areas = {}; this.party = [];
    this.globals = { ints: {}, floats: {}, strings: {} };
    this.moduleVars = {};
    this.quests = []; this.gold = 0; this.medpacs = 3; this.xp = 0;
    this.selectedPartyRef = null; this.partyAttackTargetRef = null;
    this.log = []; this.toasts = []; this.dialogue = null; this.dialogueOwnerRef = null; this.endScreen = null;
    this.fade = 0.7; this.shake = 0; this.floatTexts = []; this.bolts = [];
    this.heartbeatT = 0; this.nextId = 1; this.emitAcc = 0;
    const start = getArea(this.module, this.module.startAreaId) ?? this.module.areas[0];
    if (!start) {
      this.started = false;
      this.addLog('Module has no areas. Create an area before playtesting.', 'error');
      this.emit();
      return;
    }
    this.currentAreaId = start.id;
    this.initArea(start.id);
    const rt = this.areas[start.id];
    const wp = rt.objects.find(o => o.kind === 'waypoint' && o.alive && o.tag.toUpperCase() === 'START')
      ?? rt.objects.find(o => o.kind === 'waypoint' && o.alive);
    const centre = nearestWalkable(start, Math.floor(start.width / 2), Math.floor(start.height / 2), 8) ?? { x: 1, y: 1 };
    const base = wp ? { x: wp.x, y: wp.y } : centre;
    this.spawnPartyAt(start, base.x, base.y);
    this.addLog(`Started "${this.module.name}" in ${start.name}.`, 'system');
    this.runScript(this.module.scriptsModule.onStart, '@module', this.leaderRef(), 'start');
    if (this.started) this.runScript(start.scripts.onEnter, `@area:${start.id}`, this.leaderRef(), 'enter');
    this.emit();
  }

  private leaderRef(): string {
    const l = this.getLeader();
    return l ? `@${l.id}` : '@invalid';
  }

  private spawnPartyAt(areaDef: NonNullable<ReturnType<GameRuntime['getAreaDef']>>, x: number, y: number): void {
    const base = nearestWalkable(areaDef, Math.round(x), Math.round(y), 6) ?? { x: Math.round(x), y: Math.round(y) };
    const used = new Set<string>();
    const currentRt = this.areas[areaDef.id];
    if (currentRt) for (const c of currentRt.creatures) if (c.alive) used.add(`${Math.round(c.x)},${Math.round(c.y)}`);
    if (this.party.length === 0) {
      const bps: CreatureBlueprint[] = [];
      for (const id of this.module.party) {
        const bp = getCreatureBlueprint(this.module, id);
        if (bp) bps.push(bp);
      }
      if (bps.length === 0) {
        const fb = defaultCreatureBlueprint('bp_fallback_hero', 'Wanderer', 'hero');
        fb.faction = 'party'; fb.hp = 40; fb.attackBonus = 5; fb.defense = 14; fb.damageMin = 4; fb.damageMax = 8; fb.speed = 3.1;
        bps.push(fb);
      }
      bps.forEach((bp, idx) => {
        let pos: Pt;
        if (idx === 0) pos = { x: base.x, y: base.y };
        else pos = this.freeSpot(areaDef, base.x, base.y, used, idx + 1);
        used.add(`${pos.x},${pos.y}`);
        const c = this.makeCreature(bp, pos.x, pos.y);
        c.isParty = true; c.isLeader = idx === 0; c.companionIndex = idx;
        c.faction = 'party'; c.ai = idx === 0 ? 'passive' : 'defend';
        c.tag = idx === 0 ? slug('pc_' + bp.name, 'pc') : slug('companion_' + bp.name, 'companion');
        c.attackCd = 0.4 + idx * 0.15;
        this.party.push(c);
        if (idx === 0) this.selectedPartyRef = `@${c.id}`;
      });
    } else {
      let spotIdx = 0;
      for (const p of this.party) {
        p.queue = []; p.moving = false; p.attackCd = Math.min(p.attackCd, 0.5);
        if (!p.alive) continue;
        let pos: Pt;
        if (p.isLeader) pos = { x: base.x, y: base.y };
        else { pos = this.freeSpot(areaDef, base.x, base.y, used, 1 + (spotIdx % 3)); spotIdx++; }
        p.x = pos.x; p.y = pos.y; p.facing = 1;
        used.add(`${pos.x},${pos.y}`);
      }
    }
  }

  /* --------------------------- transitions -------------------------- */
  jumpToArea(areaId: string, waypointTag = ''): void {
    const dest = getArea(this.module, areaId);
    if (!dest) {
      this.addLog(`JumpToArea: area "${areaId}" does not exist.`, 'error');
      return;
    }
    if (areaId === this.currentAreaId) {
      // still allow re-positioning within the same area via waypoint
    }
    const prev = this.getAreaDef();
    const leader = this.getLeader();
    if (prev) this.runScript(prev.scripts.onExit, `@area:${prev.id}`, leader ? `@${leader.id}` : '@invalid', 'exit');
    if (!this.areas[areaId]) this.initArea(areaId);
    const rt = this.areas[areaId];
    if (!rt) return;
    this.currentAreaId = areaId;
    let wp: RtObject | undefined;
    if (waypointTag) wp = rt.objects.find(o => o.alive && o.kind === 'waypoint' && o.tag.toLowerCase() === waypointTag.toLowerCase());
    if (!wp) wp = rt.objects.find(o => o.alive && o.kind === 'waypoint' && o.tag.toUpperCase() === 'START');
    const centre = nearestWalkable(dest, Math.floor(dest.width / 2), Math.floor(dest.height / 2), 8) ?? { x: 1, y: 1 };
    const target = wp ? { x: wp.x, y: wp.y } : centre;
    this.spawnPartyAt(dest, target.x, target.y);
    rt.triggersInside = {};
    this.partyAttackTargetRef = null;
    this.dialogue = null; this.dialogueOwnerRef = null;
    this.floatTexts = []; this.bolts = [];
    this.fade = Math.max(this.fade, 0.6);
    this.addLog(`Entered ${dest.name}.`, 'system');
    this.runScript(dest.scripts.onEnter, `@area:${dest.id}`, this.leaderRef(), 'enter');
    this.emit();
  }

  /* ----------------------------- ticking ---------------------------- */
  tick(rawDt: number): void {
    if (!this.started) return;
    const dt = Math.max(0, Math.min(0.05, rawDt));
    if (!this.paused && !this.dialogue && !this.endScreen) {
      this.time += dt; this.playTime += dt;
      this.emitAcc += dt;
      if (this.shake > 0) this.shake = Math.max(0, this.shake - dt);
      for (const b of this.bolts) b.t += dt * 6;
      this.bolts = this.bolts.filter(b => b.t < 1);
      if (this.floatTexts.length) this.floatTexts = this.floatTexts.filter(f => f.until > this.time);
      if (this.toasts.length) this.toasts = this.toasts.filter(t => t.until > this.time - 0.5);
      this.updateWorld(dt);
      if (this.emitAcc >= 0.1) { this.emitAcc = 0; this.emit(); }
    }
    // Fade always clears, including while time is frozen (pause, dialogue, end screen).
    if (this.fade > 0) this.fade = Math.max(0, this.fade - dt);
  }

  private updateWorld(dt: number): void {
    let rt = this.ensureArea();
    const areaDef = this.getAreaDef();
    if (!rt || !areaDef) return;
    for (const a of this.party) this.processActor(a, dt);
    for (const a of [...rt.creatures]) this.processActor(a, dt);
    if (this.endScreen) return;
    rt = this.areas[this.currentAreaId];
    if (!rt) return;
    for (const a of this.party) this.updateAI(a, dt);
    for (const a of [...rt.creatures]) this.updateAI(a, dt);
    if (this.endScreen) return;
    this.updateTriggers();
    if (this.endScreen) return;
    this.heartbeatT += dt;
    if (this.heartbeatT >= 3) {
      this.heartbeatT = 0;
      this.runHeartbeats();
    }
  }

  private runHeartbeats(): void {
    const startArea = this.currentAreaId;
    const leaderRef = this.leaderRef();
    const modScript = this.module.scriptsModule.onHeartbeat;
    if (modScript) this.runScript(modScript, '@module', leaderRef, 'heartbeat');
    if (this.currentAreaId !== startArea || this.endScreen) return;
    const def = this.getAreaDef();
    if (def?.scripts.onHeartbeat) this.runScript(def.scripts.onHeartbeat, `@area:${def.id}`, leaderRef, 'heartbeat');
    if (this.currentAreaId !== startArea || this.endScreen) return;
    const actors = [...this.party, ...(this.areas[startArea]?.creatures ?? [])];
    for (const a of actors) {
      if (!a.alive) continue;
      const bp = this.bpOf(a);
      if (bp?.scripts.onHeartbeat) {
        this.runScript(bp.scripts.onHeartbeat, `@${a.id}`, leaderRef, 'heartbeat');
        if (this.currentAreaId !== startArea || this.endScreen) return;
      }
    }
  }

  private updateTriggers(): void {
    const def = this.getAreaDef();
    const rt = this.areas[this.currentAreaId];
    const leader = this.getLeader();
    if (!def || !rt || !leader || !leader.alive) return;
    for (const obj of [...rt.objects]) {
      if (obj.kind !== 'trigger') continue;
      const bp = getTriggerBlueprint(this.module, obj.blueprintId);
      if (!bp) continue;
      const inside = inTriggerShape({ kind: bp.shape, radius: bp.radius, width: bp.width, height: bp.height, x: obj.x, y: obj.y }, leader.x, leader.y);
      const was = !!rt.triggersInside[obj.id];
      if (inside && !was) {
        rt.triggersInside[obj.id] = true;
        if (obj.localVars._used === 1 || obj.localVars.disabled === 1) continue;
        if (bp.oneShot) obj.localVars._used = 1;
        if (bp.scripts.onEnter) this.runScript(bp.scripts.onEnter, `@${obj.id}`, `@${leader.id}`, 'enter');
        if (this.currentAreaId !== def.id || this.endScreen) return;
        if (bp.transitionAreaId && bp.transitionAreaId !== '') {
          this.jumpToArea(bp.transitionAreaId, bp.transitionTag ?? '');
          return;
        }
      } else if (!inside && was) {
        delete rt.triggersInside[obj.id];
        if (obj.localVars._used === 1 || obj.localVars.disabled === 1) continue;
        if (bp.scripts.onExit) this.runScript(bp.scripts.onExit, `@${obj.id}`, `@${leader.id}`, 'exit');
        if (this.currentAreaId !== def.id || this.endScreen) return;
      }
    }
  }

  /* --------------------------- actor actions ------------------------ */
  private actorRef(a: RtCreature): string { return `@${a.id}`; }
  private objRef(o: RtObject): string { return `@${o.id}`; }
  private isValidTarget(actor: RtCreature, target: RtCreature | null): target is RtCreature {
    if (!target || !target.alive) return false;
    if (actor.isParty) return !target.isParty && !!this.getAreaRt()?.creatures.includes(target);
    return target.isParty;
  }

  private computePath(actor: RtCreature, tx: number, ty: number): Pt[] | null {
    const def = this.getAreaDef();
    if (!def) return null;
    const origin = { x: Math.round(actor.x), y: Math.round(actor.y) };
    const raw = findPath(def, origin, { x: Math.round(tx), y: Math.round(ty) });
    if (raw === null) return null;
    return smoothPath(def, origin, raw);
  }

  /** Walk along action.path. Returns true when the path is finished. */
  private followPath(actor: RtCreature, act: RtAction, dt: number): boolean {
    if (!act.path || act.pathIdx === undefined) return false;
    let remaining = dt * Math.max(0.1, actor.speed);
    const ox = actor.x, oy = actor.y;
    actor.moving = true;
    while (remaining > 0 && act.path && act.pathIdx < act.path.length) {
      const p = act.path[act.pathIdx];
      const dx = p.x - actor.x, dy = p.y - actor.y;
      const d = Math.hypot(dx, dy);
      if (d <= 1e-6) { act.pathIdx++; continue; }
      if (d <= remaining) {
        actor.x = p.x; actor.y = p.y; act.pathIdx++; remaining -= d;
      } else {
        const s = remaining / d;
        actor.x += dx * s; actor.y += dy * s;
        remaining = 0;
      }
    }
    const sdx = (actor.x - actor.y) - (ox - oy);
    if (Math.abs(sdx) > 1e-5) actor.facing = sdx >= 0 ? 1 : -1;
    if (!act.path || act.pathIdx >= act.path.length) { actor.moving = false; return true; }
    return false;
  }

  private clearActorOrders(actor: RtCreature): void {
    actor.queue = [];
    actor.moving = false;
  }

  private processActor(actor: RtCreature, dt: number): void {
    actor.hitFlash = Math.max(0, actor.hitFlash - dt);
    actor.attackCd = Math.max(0, actor.attackCd - dt);
    actor.swing = Math.max(0, actor.swing - dt);
    if (!actor.alive) return;
    actor.moving = false;
    if (actor.queue.length === 0) return;
    const act = actor.queue[0];
    switch (act.type) {
      case 'move': {
        const tx = Math.round(act.x ?? actor.x), ty = Math.round(act.y ?? actor.y);
        if (!act.path) {
          const path = this.computePath(actor, tx, ty);
          if (!path || path.length === 0) { actor.queue.shift(); return; }
          act.path = path; act.pathIdx = 0;
        }
        if (this.followPath(actor, act, dt)) { actor.queue.shift(); actor.moving = false; }
        return;
      }
      case 'attack': {
        const target = this.resolveActor(act.targetRef);
        if (!this.isValidTarget(actor, target)) { actor.queue.shift(); actor.moving = false; return; }
        const dist = Math.hypot(actor.x - target.x, actor.y - target.y);
        if (dist <= actor.attackRange * 0.96) {
          actor.moving = false; act.path = undefined; act.pathIdx = 0;
          const sdx = (target.x - target.y) - (actor.x - actor.y);
          if (Math.abs(sdx) > 0.01) actor.facing = sdx >= 0 ? 1 : -1;
          if (actor.attackCd <= 0) this.performAttack(actor, target);
          return;
        }
        act.chaseT = (act.chaseT ?? 0) + dt;
        if (!act.path || (act.chaseT >= 0.45 && (act.pathIdx ?? 0) >= (act.path?.length ?? 0))) {
          const path = this.computePath(actor, Math.round(target.x), Math.round(target.y));
          act.chaseT = 0;
          if (!path) { actor.queue.shift(); return; }
          act.path = path; act.pathIdx = 0;
        }
        if (act.path && act.path.length > 0) {
          if (this.followPath(actor, act, dt)) { act.path = undefined; act.pathIdx = 0; }
        } else if (act.path && act.path.length === 0) {
          // already on the target tile, but still out of range for some reason: wait for cooldown/chase
          act.path = undefined;
        }
        return;
      }
      case 'interact': {
        const target = this.resolveActor(act.targetRef) ?? this.resolveObject(act.targetRef);
        if (!target || !this.isTargetInPlay(target) || !target.alive) { actor.queue.shift(); return; }
        if ('attackBonus' in target && target.faction === 'hostile') {
          actor.queue.shift();
          if (actor.isParty) { actor.queue.push({ type: 'attack', targetRef: this.actorRef(target) }); }
          return;
        }
        const dist = Math.hypot(actor.x - target.x, actor.y - target.y);
        if (dist > 1.75) {
          act.chaseT = (act.chaseT ?? 0) + dt;
          if (!act.path || act.chaseT >= 0.5) {
            const path = this.computePath(actor, Math.round(target.x), Math.round(target.y));
            act.chaseT = 0;
            if (!path) { actor.queue.shift(); return; }
            act.path = path; act.pathIdx = 0;
          }
          if (act.path && this.followPath(actor, act, dt)) { act.path = undefined; act.pathIdx = 0; }
          return;
        }
        actor.moving = false; act.path = undefined; act.pathIdx = 0;
        const sdx = (target.x - target.y) - (actor.x - actor.y);
        if (Math.abs(sdx) > 0.01) actor.facing = sdx >= 0 ? 1 : -1;
        this.runInteraction(actor, `@${target.id}`);
        actor.queue.shift();
        return;
      }
      case 'wait': {
        if (act.t === undefined) act.t = act.seconds ?? 1;
        act.t -= dt;
        if (act.t <= 0) actor.queue.shift();
        return;
      }
      case 'say': {
        if (!act.started) {
          act.started = true;
          const dur = act.seconds ?? 3;
          actor.speech = { text: act.text ?? '', until: this.time + dur };
          act.t = dur;
        } else {
          act.t = (act.t ?? 0) - dt;
          if (act.t <= 0) actor.queue.shift();
        }
        return;
      }
      case 'conversation': {
        actor.queue.shift();
        this.startDialogue(act.dialogueId ?? '', this.actorRef(actor));
        return;
      }
    }
  }

  private getPartyTarget(): RtCreature | null {
    if (!this.partyAttackTargetRef) return null;
    const t = this.resolveActor(this.partyAttackTargetRef);
    if (!t || !t.alive || t.faction !== 'hostile' || !this.getAreaRt()?.creatures.includes(t)) {
      this.partyAttackTargetRef = null;
      return null;
    }
    return t;
  }

  private updateAI(actor: RtCreature, _dt: number): void {
    if (!actor.alive || actor.queue.length > 0) return;
    if (actor.isParty) {
      const leader = this.getLeader();
      if (!leader) return;
      const target = this.getPartyTarget();
      if (!actor.isLeader) {
        if (target && Math.hypot(leader.x - target.x, leader.y - target.y) <= 11 && Math.hypot(actor.x - target.x, actor.y - target.y) <= 18) {
          actor.queue.push({ type: 'attack', targetRef: this.actorRef(target) });
          return;
        }
        if (leader.id !== actor.id) {
          const d = Math.hypot(actor.x - leader.x, actor.y - leader.y);
          if (d > 2.15) actor.queue.push({ type: 'move', x: Math.round(leader.x), y: Math.round(leader.y) });
        }
      } else if (target && actor.retaliateUntil > this.time && Math.hypot(actor.x - target.x, actor.y - target.y) <= 9) {
        actor.queue.push({ type: 'attack', targetRef: this.actorRef(target) });
      }
      return;
    }
    const hostile = actor.faction === 'hostile' || actor.provokedUntil > this.time;
    if (!hostile) return;
    if (actor.ai === 'passive' && actor.provokedUntil <= this.time) return;
    let nearest: RtCreature | null = null, nd = Infinity;
    for (const p of this.party) {
      if (!p.alive) continue;
      const d = Math.hypot(actor.x - p.x, actor.y - p.y);
      if (d < nd) { nd = d; nearest = p; }
    }
    if (!nearest) return;
    const baseR = actor.ai === 'defend' ? 4.0 : actor.aggroRadius;
    const maxR = actor.provokedUntil > this.time ? 18 : (actor.aggroed ? baseR + 5 : baseR);
    if (nd <= maxR) {
      actor.aggroed = true;
      actor.queue.push({ type: 'attack', targetRef: this.actorRef(nearest) });
    } else {
      actor.aggroed = false;
    }
  }

  private performAttack(actor: RtCreature, target: RtCreature): void {
    actor.attackCd = 2.12 + Math.random() * 0.12;
    actor.swing = 0.24;
    const roll = randInt(1, 20);
    const total = roll + actor.attackBonus;
    const crit = roll === 20;
    const hit = crit || (roll !== 1 && total >= target.defense);
    if (actor.ranged) {
      this.bolts.push({ x1: actor.x, y1: actor.y, x2: target.x, y2: target.y, t: 0, color: actor.faction === 'hostile' ? '#ff8a5a' : '#7fe8ff' });
    }
    if (!hit) {
      this.floatText(target, 'MISS', '#c7d2df', false);
      this.addLog(`${actor.name} attacks ${target.name}: miss (${total} vs DEF ${target.defense}).`, 'combat');
      return;
    }
    let dmg = randInt(actor.damageMin, actor.damageMax);
    const baseDmg = dmg;
    if (crit) dmg += randInt(actor.damageMin, actor.damageMax);
    this.floatText(target, crit ? `${dmg} CRIT!` : `${dmg}`, target.isParty ? '#ff766b' : '#ffe08a', crit);
    this.addLog(`${actor.name} ${crit ? 'lands a critical hit on' : 'hits'} ${target.name} for ${baseDmg + (dmg - baseDmg)} damage${crit ? ' (critical)' : ''}.`, crit ? 'success' : 'combat');
    if (crit) this.shake = Math.max(this.shake, 0.18);
    this.damageActor(target, dmg, actor);
  }

  floatText(target: { x: number; y: number }, text: string, color: string, big = false): void {
    this.floatTexts.push({ id: ++this.floatSeq, x: target.x, y: target.y, text, color, born: this.time, until: this.time + 1.15, big });
  }

  private damageActor(target: RtCreature, amount: number, source: RtCreature | null): void {
    if (!target.alive) return;
    target.hp = Math.max(0, target.hp - amount);
    target.hitFlash = 0.3;
    if (amount > 0) target.provokedUntil = this.time + 6;
    if (target.isParty) {
      if (source && !source.isParty && source.alive && source.faction === 'hostile') {
        const cur = this.getPartyTarget();
        if (!cur) this.partyAttackTargetRef = this.actorRef(source);
        const leader = this.getLeader();
        if (leader) leader.retaliateUntil = this.time + 5;
      }
      target.retaliateUntil = this.time + 5;
    } else if (source && source.isParty && target.faction !== 'hostile') {
      // Attacking a neutral creature provokes it and its nearby friends.
      target.faction = 'hostile'; target.aggroed = true; target.provokedUntil = this.time + 10;
    }
    const bp = this.bpOf(target);
    if (bp?.scripts.onDamaged) this.runScript(bp.scripts.onDamaged, this.actorRef(target), source ? this.actorRef(source) : '@invalid', 'damaged');
    if (target.hp <= 0) this.handleDeath(target, source);
  }

  private handleDeath(actor: RtCreature, killer: RtCreature | null): void {
    actor.alive = false; actor.hp = 0; actor.deadAt = this.time;
    actor.queue = []; actor.moving = false; actor.speech = undefined;
    this.addLog(`${actor.name} ${actor.isParty ? 'falls' : 'is slain'}.`, actor.isParty ? 'system' : 'combat');
    if (this.partyAttackTargetRef === this.actorRef(actor)) this.partyAttackTargetRef = null;
    if (actor.isParty) actor.retaliateUntil = 0;
    const bp = this.bpOf(actor);
    if (bp?.scripts.onDeath) this.runScript(bp.scripts.onDeath, this.actorRef(actor), killer ? this.actorRef(killer) : '@invalid', 'death');
    if (!actor.isParty && actor.faction === 'hostile' && !actor.xpAwarded) {
      actor.xpAwarded = true;
      if (bp && bp.xp > 0) this.awardXP(bp.xp, `${actor.name} defeated`);
    }
    if (actor.isParty) {
      const wasLeader = actor.isLeader;
      actor.isLeader = false;
      const anyAlive = this.party.some(p => p.alive);
      if (!anyAlive) {
        this.triggerDefeat();
      } else if (wasLeader) {
        const next = this.party.find(p => p.alive);
        if (next) {
          next.isLeader = true;
          this.selectedPartyRef = `@${next.id}`;
          this.addToast(`${next.name} takes the lead.`, 'info', 4);
        }
      } else if (this.selectedPartyRef === this.actorRef(actor)) {
        const l = this.getLeader();
        if (l) this.selectedPartyRef = `@${l.id}`;
      }
    }
    this.emit();
  }

  private triggerDefeat(): void {
    if (this.endScreen) return;
    this.endScreen = {
      kind: 'defeat', title: 'The Party Has Fallen',
      text: 'Darkness closes in over Saltwind Landing. Load a save, or return to the toolset and try a different approach.',
      stats: this.endStats(),
    };
    this.dialogue = null; this.dialogueOwnerRef = null;
    this.addLog('The party has fallen.', 'system');
    this.emit();
  }

  private endStats(): EndScreen['stats'] {
    return {
      xp: this.xp, gold: this.gold, playTime: this.playTime,
      questsCompleted: this.quests.filter(q => q.status === 'complete').length,
    };
  }

  awardXP(amount: number, label?: string): void {
    if (amount <= 0) return;
    this.xp += amount;
    this.addToast(`+${amount} XP${label ? ' · ' + label : ''}`, 'xp', 4.2);
    this.addLog(`Gained ${amount} XP${label ? ` (${label})` : ''}.`, 'success');
  }

  /* --------------------------- interactions ------------------------- */
  private runInteraction(actor: RtCreature, targetRef: string): void {
    const creature = this.resolveActor(targetRef);
    if (creature) {
      if (!creature.alive) return;
      if (creature.faction === 'hostile') { this.pushAttack(actor, creature); return; }
      const bp = this.bpOf(creature);
      if (!bp) return;
      if (bp.scripts.onClick) this.runScript(bp.scripts.onClick, targetRef, this.actorRef(actor), 'clicked');
      else if (bp.dialogue) this.startDialogue(bp.dialogue, targetRef);
      return;
    }
    const obj = this.resolveObject(targetRef);
    if (!obj || !obj.alive) return;
    if (obj.kind === 'placeable') {
      const bp = getPlaceableBlueprint(this.module, obj.blueprintId);
      if (bp && bp.usable) {
        if (bp.scripts.onClick) this.runScript(bp.scripts.onClick, targetRef, this.actorRef(actor), 'clicked');
        else this.addToast(`${obj.name}: nothing happens.`, 'info', 2.5);
      }
    }
  }

  private pushAttack(actor: RtCreature, target: RtCreature): void {
    this.clearActorOrders(actor);
    actor.queue.push({ type: 'attack', targetRef: this.actorRef(target) });
  }

  /** Ground click: move the party leader, companions follow and disengage. */
  commandMove(x: number, y: number): void {
    const def = this.getAreaDef();
    const leader = this.getLeader();
    if (!def || !leader) return;
    const tile = nearestWalkable(def, Math.round(x), Math.round(y), 5);
    if (!tile) return;
    for (const p of this.party) if (p.alive) this.clearActorOrders(p);
    leader.queue.push({ type: 'move', x: tile.x, y: tile.y });
    this.partyAttackTargetRef = null;
    leader.retaliateUntil = 0;
    this.emit();
  }

  /** Click an enemy: the leader and nearby companions attack it. */
  clickHostile(targetRef: string): void {
    const target = this.resolveActor(targetRef);
    const leader = this.getLeader();
    if (!target || !leader || !target.alive || target.faction !== 'hostile') return;
    if (!this.getAreaRt()?.creatures.includes(target)) return;
    this.partyAttackTargetRef = targetRef;
    leader.retaliateUntil = this.time + 12;
    for (const p of this.party) {
      if (!p.alive) continue;
      if (p.id === leader.id || Math.hypot(p.x - leader.x, p.y - leader.y) <= 11) {
        this.clearActorOrders(p);
        p.queue.push({ type: 'attack', targetRef });
      }
    }
    this.emit();
  }

  /** Click a friendly creature or usable placeable: walk over and interact. */
  commandInteract(targetRef: string): void {
    const actorT = this.resolveActor(targetRef);
    const objT = actorT ? null : this.resolveObject(targetRef);
    const target = actorT ?? objT;
    if (!target || !target.alive || !this.isTargetInPlay(target)) return;
    if (actorT) {
      if (actorT.faction === 'hostile') { this.clickHostile(targetRef); return; }
      const bp = this.bpOf(actorT);
      if (!bp || (!bp.scripts.onClick && !bp.dialogue)) return;
    } else if (objT) {
      if (objT.kind !== 'placeable') return;
      const bp = getPlaceableBlueprint(this.module, objT.blueprintId);
      if (!bp || !bp.usable) return;
    }
    const leader = this.getLeader();
    if (!leader) return;
    for (const p of this.party) if (p.alive) this.clearActorOrders(p);
    this.partyAttackTargetRef = null;
    leader.retaliateUntil = 0;
    leader.queue.push({ type: 'interact', targetRef });
    this.emit();
  }

  useMedpac(): void {
    const leader = this.getLeader();
    if (!leader) return;
    const sel = this.resolveActor(this.selectedPartyRef);
    const actor = sel && sel.isParty && sel.alive ? sel : leader;
    if (this.medpacs <= 0) { this.addToast('No medpacs left.', 'warn', 2.6); this.emit(); return; }
    if (actor.hp >= actor.maxHp) { this.addToast(`${actor.name} is already at full health.`, 'info', 2.6); this.emit(); return; }
    const heal = Math.min(actor.maxHp - actor.hp, MEDPAC_HEAL);
    actor.hp += heal; this.medpacs--;
    this.floatText(actor, `+${heal}`, '#7ee89b');
    this.addLog(`${actor.name} uses a medpac (+${heal} HP).`, 'success');
    this.emit();
  }

  selectPartyMember(ref: string): void {
    const actor = this.resolveActor(ref);
    if (actor && actor.isParty && actor.alive) { this.selectedPartyRef = ref; this.emit(); }
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.emit();
  }
  togglePause(): void {
    if (this.endScreen) return;
    this.paused = !this.paused;
    this.emit();
  }

  /* ----------------------------- dialogue --------------------------- */
  private speakerInfo(ownerRef: string): { name: string; role: string } {
    const c = this.resolveActor(ownerRef);
    if (c) return { name: c.name, role: this.bpOf(c)?.role ?? 'Creature' };
    const o = this.resolveObject(ownerRef);
    if (o) {
      const bp = getBlueprint(this.module, o.blueprintId);
      return { name: o.name, role: bp && bp.kind !== 'waypoint' ? bp.name : 'Object' };
    }
    return { name: 'Speaker', role: 'Unknown' };
  }

  startDialogue(dialogueId: string, ownerRef: string): boolean {
    if (this.endScreen || this.dialogue) return false;
    const dlg = this.module.dialogues.find(d => d.id === dialogueId);
    if (!dlg || !dlg.nodes.length) {
      this.addLog(`Dialogue "${dialogueId}" was not found.`, 'error');
      return false;
    }
    this.dialogueOwnerRef = ownerRef;
    this.enterDialogueNode(dlg.startId, dlg);
    return true;
  }

  private enterDialogueNode(nodeId: string, dlg: ModuleData['dialogues'][number]): void {
    const node = dlg.nodes.find(n => n.id === nodeId);
    if (!node) { this.endDialogue(); return; }
    const ownerRef = this.dialogueOwnerRef ?? '@invalid';
    const leader = this.getLeader();
    const listenerRef = leader ? this.actorRef(leader) : '@invalid';
    if (node.script) this.runScript(node.script, ownerRef, listenerRef, 'dialogue');
    if (this.endScreen) { this.endDialogue(); return; }
    const choices: DialogueChoiceView[] = [];
    node.choices.forEach((c, index) => {
      const visible = c.condition ? this.runCondition(c.condition, ownerRef, listenerRef) : true;
      if (visible) choices.push({ index, text: c.text });
    });
    const info = this.speakerInfo(ownerRef);
    this.dialogue = {
      dialogueId: dlg.id, nodeId: node.id, speaker: node.speaker, text: node.text,
      choices, canContinue: node.choices.length === 0 && !!node.next, isEnd: node.choices.length === 0 && !node.next,
      ownerRef, ownerName: info.name, ownerRole: info.role, playerName: leader?.name ?? 'You',
    };
    this.emit();
  }

  chooseDialogueChoice(index: number): void {
    const view = this.dialogue;
    if (!view) return;
    const visible = view.choices.find(c => c.index === index);
    if (!visible) return;
    const dlg = this.module.dialogues.find(d => d.id === view.dialogueId);
    const node = dlg?.nodes.find(n => n.id === view.nodeId);
    const choice = dlg && node ? node.choices[index] : undefined;
    if (!dlg || !choice) return;
    const ownerRef = this.dialogueOwnerRef ?? view.ownerRef;
    if (choice.script) this.runScript(choice.script, ownerRef, this.leaderRef(), 'dialogue');
    if (this.dialogue !== view) return; // a script opened/replaced the dialogue
    if (choice.next) this.enterDialogueNode(choice.next, dlg);
    else this.endDialogue();
  }

  advanceDialogue(): void {
    const view = this.dialogue;
    if (!view) return;
    const dlg = this.module.dialogues.find(d => d.id === view.dialogueId);
    const node = dlg?.nodes.find(n => n.id === view.nodeId);
    if (!dlg || !node) { this.endDialogue(); return; }
    if (view.canContinue && node.next) this.enterDialogueNode(node.next, dlg);
    else if (view.isEnd) this.endDialogue();
  }

  endDialogue(): void {
    if (!this.dialogue && !this.dialogueOwnerRef) return;
    this.dialogue = null; this.dialogueOwnerRef = null;
    this.emit();
  }

  /* ----------------------------- scripts ---------------------------- */
  private builtinsFor(selfRef: string): BuiltinTable {
    const S = (v: ScriptValue): string => (v === null || v === undefined) ? '' : typeof v === 'string' ? v : valueToString(v);
    const N = (v: ScriptValue): number => {
      const x = typeof v === 'boolean' ? (v ? 1 : 0) : Number(v);
      return Number.isFinite(x) ? x : 0;
    };
    const R = (v: ScriptValue): string => (typeof v === 'string' ? v : '@invalid');
    const actorOf = (v: ScriptValue) => this.resolveActor(R(v));
    const storeOf = (v: ScriptValue) => this.resolveStore(R(v));
    const B: BuiltinTable = {};

    // constants
    B.OBJECT_SELF = selfRef;
    B.OBJECT_INVALID = '@invalid';
    B.TRUE = 1; B.FALSE = 0;
    B.OBJECT_TYPE_CREATURE = 'creature';
    B.OBJECT_TYPE_PLACEABLE = 'placeable';
    B.OBJECT_TYPE_TRIGGER = 'trigger';
    B.OBJECT_TYPE_WAYPOINT = 'waypoint';

    const enqueue = (self: string, action: RtAction) => {
      const actor = this.resolveActor(self);
      if (actor) {
        if (actor.alive) actor.queue.push(action);
        return;
      }
      if (action.type === 'say') {
        const obj = this.resolveObject(self);
        const dur = action.seconds ?? 3;
        if (obj) obj.speech = { text: action.text ?? '', until: this.time + dur };
        else { this.addToast(action.text ?? '', 'info', Math.min(6, dur)); this.addLog(action.text ?? '', 'script'); }
      } else if (action.type === 'conversation') {
        this.startDialogue(action.dialogueId ?? '', self);
      }
    };

    /* --- object queries --- */
    B.Location = (a) => ({ __location: true, x: N(a[0]), y: N(a[1]), facing: N(a[2] ?? 0) } as LocationValue);
    B.GetFirstPC = () => this.leaderRef();
    B.GetPartyMember = (a) => {
      const list = this.party.filter(p => p.alive).sort((x, y) => Number(y.isLeader) - Number(x.isLeader));
      const i = Math.trunc(N(a[0]));
      return list[i] ? `@${list[i].id}` : '@invalid';
    };
    B.GetObjectByTag = (a) => {
      const tag = S(a[0]); const nth = Math.trunc(N(a[1] ?? 0)); let count = 0;
      const leader = this.getLeader();
      const checkActor = (x: RtCreature): string | null => {
        if (!x.alive || x.tag !== tag) return null;
        return count++ === nth ? `@${x.id}` : null;
      };
      if (leader) { const hit = checkActor(leader); if (hit) return hit; }
      const rt = this.getAreaRt();
      if (rt) {
        for (const c of rt.creatures) { const hit = checkActor(c); if (hit) return hit; }
        for (const o of rt.objects) { if (!o.alive || o.tag !== tag) continue; if (count++ === nth) return `@${o.id}`; }
      }
      for (const p of this.party) { if (p === leader) continue; const hit = checkActor(p); if (hit) return hit; }
      return '@invalid';
    };
    B.GetName = (a) => { const r = R(a[0]); return this.resolveActor(r)?.name ?? this.resolveObject(r)?.name ?? ''; };
    B.GetTag = (a) => { const r = R(a[0]); const x = this.resolveActor(r) ?? this.resolveObject(r); return x?.tag ?? ''; };
    B.GetHP = (a) => { const x = actorOf(a[0]); return x ? x.hp : 0; };
    B.GetMaxHP = (a) => { const x = actorOf(a[0]); return x ? x.maxHp : 0; };
    B.GetIsDead = (a) => { const x = actorOf(a[0]); return x ? (x.alive ? 0 : 1) : 0; };
    B.GetDistanceBetween = (a) => { const p = actorOf(a[0]), q = actorOf(a[1]); return p && q ? Math.hypot(p.x - q.x, p.y - q.y) : 999; };
    B.GetDistanceToObject = (a) => {
      const self = actorOf(selfRef), target = actorOf(a[0]);
      return self && target ? Math.hypot(self.x - target.x, self.y - target.y) : 999;
    };
    B.GetEventObject = (_a, ctx) => ctx.eventObject;
    B.GetEnteringObject = (_a, ctx) => ctx.eventObject;
    B.GetExitingObject = (_a, ctx) => ctx.eventObject;
    B.GetEventType = (_a, ctx) => ctx.eventType;
    B.ToString = (a) => S(a[0]);
    B.IntToString = (a) => S(a[0]);
    B.Random = (a) => randInt(Math.trunc(N(a[0])), Math.trunc(N(a[1])));

    /* --- local variables --- */
    B.GetLocalInt = (a) => { const st = storeOf(a[0]); const v = st ? st[S(a[1])] : undefined; return typeof v === 'number' ? Math.trunc(v) : Math.trunc(N(a[2] ?? 0)); };
    B.SetLocalInt = (a) => { const st = storeOf(a[0]); if (st) st[S(a[1])] = Math.trunc(N(a[2])); };
    B.GetLocalFloat = (a) => { const st = storeOf(a[0]); const v = st ? st[S(a[1])] : undefined; return typeof v === 'number' ? v : N(a[2] ?? 0); };
    B.SetLocalFloat = (a) => { const st = storeOf(a[0]); if (st) st[S(a[1])] = N(a[2]); };
    B.GetLocalString = (a) => { const st = storeOf(a[0]); const v = st ? st[S(a[1])] : undefined; return typeof v === 'string' ? v : S(a[2] ?? ''); };
    B.SetLocalString = (a) => { const st = storeOf(a[0]); if (st) st[S(a[1])] = S(a[2]); };

    /* --- global variables --- */
    B.GetGlobalInt = (a) => { const v = this.globals.ints[S(a[0])]; return typeof v === 'number' ? v : Math.trunc(N(a[1] ?? 0)); };
    B.SetGlobalInt = (a) => { this.globals.ints[S(a[0])] = Math.trunc(N(a[1])); };
    B.GetGlobalFloat = (a) => { const v = this.globals.floats[S(a[0])]; return typeof v === 'number' ? v : N(a[1] ?? 0); };
    B.SetGlobalFloat = (a) => { this.globals.floats[S(a[0])] = N(a[1]); };
    B.GetGlobalString = (a) => { const v = this.globals.strings[S(a[0])]; return typeof v === 'string' ? v : S(a[1] ?? ''); };
    B.SetGlobalString = (a) => { this.globals.strings[S(a[0])] = S(a[1]); };

    /* --- action queue --- */
    B.ActionMoveToLocation = (a, ctx) => {
      const l = a[0];
      if (!isLocation(l)) { this.addLog('ActionMoveToLocation: expected a Location(x, y).', 'error'); return; }
      enqueue(ctx.self, { type: 'move', x: l.x, y: l.y });
    };
    B.ActionMoveToObject = (a, ctx) => {
      const t = actorOf(a[0]) ?? this.resolveObject(R(a[0]));
      if (!t) return;
      enqueue(ctx.self, { type: 'move', x: t.x, y: t.y });
    };
    B.ActionAttack = (a, ctx) => { enqueue(ctx.self, { type: 'attack', targetRef: R(a[0]) }); };
    B.ActionStartConversation = (a, ctx) => { enqueue(ctx.self, { type: 'conversation', dialogueId: S(a[1]) }); };
    B.ActionWait = (a, ctx) => { enqueue(ctx.self, { type: 'wait', seconds: N(a[0] ?? 1) }); };
    B.ActionSpeakString = (a, ctx) => { enqueue(ctx.self, { type: 'say', text: S(a[0]), seconds: N(a[1] ?? 3) }); };
    B.ClearActions = (_a, ctx) => { const actor = actorOf(ctx.self); if (actor) this.clearActorOrders(actor); };

    /* --- direct world effects --- */
    B.SpeakString = (a, ctx) => {
      const text = S(a[0]), dur = N(a[1] ?? 4);
      const actor = actorOf(ctx.self), obj = actor ? null : this.resolveObject(ctx.self);
      if (actor) { if (actor.alive) actor.speech = { text, until: this.time + dur }; }
      else if (obj) obj.speech = { text, until: this.time + dur };
      else { this.addToast(text, 'info', Math.min(6, dur)); this.addLog(text, 'script'); }
    };
    B.SendMessageToPC = (a) => { const msg = S(a[1]); this.addToast(msg, 'info', 5.2); this.addLog(msg, 'script'); };
    B.ShowMessage = (a) => { const msg = S(a[0]); this.addToast(msg, 'info', 4.4); this.addLog(msg, 'script'); };
    B.Print = (a) => { this.addLog(S(a[0]), 'script'); };
    B.GiveXP = (a) => { this.awardXP(Math.trunc(N(a[0]))); };
    B.AdjustHP = (a) => {
      const actor = actorOf(a[0]); if (!actor || !actor.alive) return;
      const delta = Math.trunc(N(a[1]));
      if (delta >= 0) actor.hp = Math.min(actor.maxHp, actor.hp + delta);
      else this.damageActor(actor, -delta, null);
      this.emit();
    };
    B.HealParty = (a) => {
      const amount = Math.trunc(N(a[0]));
      for (const p of this.party) if (p.alive) p.hp = Math.min(p.maxHp, p.hp + Math.max(0, amount));
      this.emit();
    };
    B.DestroyObject = (a) => {
      const ref = R(a[0]);
      const actor = this.resolveActor(ref);
      if (actor) {
        if (actor.alive) {
          actor.alive = false; actor.hp = 0; actor.queue = []; actor.moving = false; actor.deadAt = this.time; actor.speech = undefined;
          if (this.partyAttackTargetRef === ref) this.partyAttackTargetRef = null;
          if (actor.isParty) { actor.isLeader = false; if (!this.party.some(p => p.alive)) this.triggerDefeat(); }
        }
        this.emit(); return;
      }
      const obj = this.resolveObject(ref);
      if (obj) { obj.alive = false; obj.speech = undefined; this.emit(); }
    };
    B.CreateObject = (a) => {
      const bpId = S(a[1]); const l = a[2];
      if (!isLocation(l)) { this.addLog('CreateObject: third argument must be a Location(x, y).', 'error'); return '@invalid'; }
      const bp = getBlueprint(this.module, bpId);
      if (!bp) { this.addLog(`CreateObject: blueprint "${bpId}" was not found.`, 'error'); return '@invalid'; }
      const rt = this.ensureArea(); const def = this.getAreaDef();
      if (!rt || !def) return '@invalid';
      if (bp.kind === 'creature') {
        const actor = this.spawnNonPartyActor(bp, l.x, l.y);
        if (!actor) { this.addLog(`CreateObject: no walkable tile near (${l.x}, ${l.y}).`, 'error'); return '@invalid'; }
        const run = N(a[3] ?? 1) !== 0;
        if (run && bp.scripts.onSpawn) this.runScript(bp.scripts.onSpawn, this.actorRef(actor), this.actorRef(actor), 'spawn');
        this.emit();
        return this.actorRef(actor);
      }
      const objRef = this.spawnObject(bp, l.x, l.y);
      this.emit();
      return objRef;
    };
    B.JumpToArea = (a) => { this.jumpToArea(S(a[0]), S(a[1] ?? '')); };

    /* --- journal & inventory --- */
    B.AddJournalEntry = (a) => {
      const q = this.ensureQuest(S(a[0])); const text = S(a[1]); const xp = Math.trunc(N(a[2] ?? 0));
      if (text && !q.entries.includes(text)) q.entries.push(text);
      if (q.status === 'complete' && !q.stage) q.status = 'active';
      if (xp > 0) this.awardXP(xp, q.name);
      this.emit();
    };
    B.SetQuestStage = (a) => {
      const q = this.ensureQuest(S(a[0])); const text = S(a[1]); const xp = Math.trunc(N(a[2] ?? 0));
      q.stage = text; q.status = 'active';
      if (text && !q.entries.includes(text)) q.entries.push(text);
      this.addToast(`Journal updated: ${q.name}`, 'info', 3.6);
      if (xp > 0) this.awardXP(xp, q.name);
      this.emit();
    };
    B.CompleteQuest = (a) => {
      const q = this.ensureQuest(S(a[0])); const xp = Math.trunc(N(a[1] ?? 0));
      q.status = 'complete'; q.stage = 'Complete';
      if (!q.entries.includes('Quest complete.')) q.entries.push('Quest complete.');
      this.addToast(`Quest complete: ${q.name}`, 'xp', 5);
      if (xp > 0) this.awardXP(xp, q.name);
      this.emit();
    };
    B.GiveGold = (a) => { this.gold = Math.max(0, this.gold + Math.trunc(N(a[0]))); this.emit(); };
    B.TakeGold = (a) => { this.gold = Math.max(0, this.gold - Math.trunc(N(a[0]))); this.emit(); };
    B.GiveMedpac = (a) => { this.medpacs = Math.max(0, this.medpacs + Math.trunc(N(a[0]))); this.emit(); };
    B.GetGold = () => this.gold;
    B.GetMedpacs = () => this.medpacs;

    /* --- 2DA tables --- */
    B.Get2DARowCount = (a) => { const t = this.getTable(S(a[0])); return t ? t.rowCount : 0; };
    B.Get2DAString = (a) => {
      const id = S(a[0]); const table = this.getTable(id); if (!table) return '';
      const col = S(a[1]); const row = Math.trunc(N(a[2]));
      if (!table.columns.some(c => c.toLowerCase() === col.toLowerCase())) { this.addLog(`2DA "${id}": column "${col}" not found.`, 'error'); return ''; }
      return lookup2DA(table, col, row) ?? '';
    };

    /* --- end screen --- */
    B.ShowEndScreen = (a) => { this.showEnd('victory', S(a[0]), S(a[1])); };
    B.EndGame = (a) => { this.showEnd('victory', S(a[0]), S(a[1])); };

    return B;
  }

  private spawnNonPartyActor(bp: CreatureBlueprint, x: number, y: number, tag?: string): RtCreature | null {
    const def = this.getAreaDef(); const rt = this.ensureArea();
    if (!def || !rt) return null;
    const tile = nearestWalkable(def, Math.round(x), Math.round(y), 6);
    if (!tile) return null;
    const c = this.makeCreature(bp, tile.x, tile.y);
    if (bp.faction === 'party') c.faction = 'friendly';
    c.tag = tag ?? this.uniqueRuntimeTag(rt, bp.id.replace(/^bp_/, ''));
    if (c.faction === 'hostile' && bp.ai === 'aggressive') c.aggroed = false;
    rt.creatures.push(c);
    return c;
  }

  private spawnObject(bp: Exclude<ReturnType<typeof getBlueprint>, CreatureBlueprint | undefined>, x: number, y: number): string {
    const def = this.getAreaDef(); const rt = this.ensureArea();
    if (!def || !rt) return '@invalid';
    const px = Math.max(0, Math.min(def.width - 1, Math.round(x)));
    const py = Math.max(0, Math.min(def.height - 1, Math.round(y)));
    const obj: RtObject = {
      id: `o${this.nextId++}`, kind: bp.kind, blueprintId: bp.id,
      tag: this.uniqueRuntimeTag(rt, bp.id.replace(/^bp_/, '')), name: bp.name, x: px, y: py, alive: true, localVars: {},
    };
    rt.objects.push(obj);
    return this.objRef(obj);
  }

  private ensureQuest(name: string): RtQuest {
    let q = this.quests.find(x => x.name === name);
    if (!q) { q = { name, status: 'active', stage: '', entries: [] }; this.quests.push(q); }
    return q;
  }

  private getTable(id: string): Parsed2DA | null {
    const def = this.module.tables.find(t => t.id === id || t.name.toLowerCase() === id.toLowerCase());
    if (!def) { this.addLog(`2DA table "${id}" was not found.`, 'error'); return null; }
    const cached = this.tableCache.get(def.id);
    if (cached && cached.text === def.text) return cached.table;
    const parsed = tryParse2DA(def.text);
    if (parsed.error) this.addLog(`2DA "${def.id}": line ${parsed.error.line}: ${parsed.error.message}`, 'error');
    this.tableCache.set(def.id, { text: def.text, table: parsed.table });
    return parsed.table;
  }

  private showEnd(kind: 'victory' | 'defeat', title: string, text: string): void {
    this.endScreen = { kind, title, text, stats: this.endStats() };
    this.dialogue = null; this.dialogueOwnerRef = null;
    this.addLog(title, kind === 'victory' ? 'success' : 'system');
    this.emit();
  }

  /* --------------------------- script running ----------------------- */
  runScript(
    scriptId: string | null | undefined, selfRef: string, eventObjectRef: string,
    eventType: string, entry?: string, args: ScriptValue[] = [],
  ): ScriptValue {
    if (!scriptId) return null;
    const def = this.module.scripts.find(s => s.id === scriptId);
    if (!def) {
      if (!this.reportedMissingScripts.has(scriptId)) {
        this.reportedMissingScripts.add(scriptId);
        this.addLog(`Script "${scriptId}" was not found.`, 'error');
      }
      return null;
    }
    let prog: Program;
    const cached = this.programCache.get(scriptId);
    if (cached && cached.source === def.source) prog = cached.prog;
    else {
      try {
        prog = parseScript(def.source);
        this.programCache.set(scriptId, { source: def.source, prog });
        this.reportedMissingScripts.delete(scriptId);
      } catch (err) {
        this.addLog(`[${scriptId}] ${formatScriptError(err)}`, 'error');
        return null;
      }
    }
    let entryName: string | undefined = entry;
    if (!entryName || entryName === '@auto') {
      if (entryName === '@auto') entryName = prog.funcs.StartingConditional ? 'StartingConditional' : 'main';
      else entryName = prog.funcs.main ? 'main' : prog.funcs.StartingConditional ? 'StartingConditional' : undefined;
    }
    if (entryName === '@condition') entryName = prog.funcs.StartingConditional ? 'StartingConditional' : 'main';
    if (!entryName || !prog.funcs[entryName]) {
      this.addLog(`[${scriptId}] No entry point found (expected main or StartingConditional).`, 'error');
      return null;
    }
    const ctx: ScriptContext = { self: selfRef, eventObject: eventObjectRef, eventType, args };
    try {
      const res = runScriptProgram(prog, entryName, this.builtinsFor(selfRef), {}, ctx, { maxSteps: 100000, maxDepth: 40 });
      return res.value;
    } catch (err) {
      this.addLog(`[${scriptId}] ${formatScriptError(err)}`, 'error');
      return null;
    }
  }

  runCondition(scriptId: string | null | undefined, selfRef: string, eventObjectRef: string): boolean {
    if (!scriptId) return true;
    const value = this.runScript(scriptId, selfRef, eventObjectRef, 'condition', '@condition');
    return isTruthy(value);
  }

  /** Toolset: run a script inside a temporary sandbox copy of the module. */
  testRun(scriptId: string, selfRef = '@module'): { ok: boolean; lines: string[]; result: string } {
    const tmp = new GameRuntime(this.module);
    tmp.startNew();
    const before = tmp.log.length;
    const value = tmp.runScript(scriptId, selfRef, tmp.leaderRef(), 'debug', '@auto');
    const lines = tmp.log.slice(before).map(l => `${l.kind === 'error' ? 'ERROR: ' : ''}${l.message}`);
    const ok = !tmp.log.slice(before).some(l => l.kind === 'error');
    return { ok, lines, result: value === null || value === undefined ? 'void' : valueToString(value) };
  }

  /* --------------------------- save / load -------------------------- */
  serialize(): RuntimeSave {
    return structuredClone({
      version: 1, moduleId: this.module.id, currentAreaId: this.currentAreaId, areas: this.areas,
      party: this.party, globals: this.globals, moduleVars: this.moduleVars, quests: this.quests,
      gold: this.gold, medpacs: this.medpacs, xp: this.xp, playTime: this.playTime,
      selectedPartyRef: this.selectedPartyRef, partyAttackTargetRef: this.partyAttackTargetRef,
      log: this.log, nextId: this.nextId, time: this.time,
    });
  }

  loadSave(save: RuntimeSave): boolean {
    if (!save || save.version !== 1 || save.moduleId !== this.module.id || !save.areas || !save.currentAreaId) return false;
    if (!getArea(this.module, save.currentAreaId)) return false;
    const data = structuredClone(save);
    this.currentAreaId = data.currentAreaId;
    this.areas = data.areas;
    this.party = data.party;
    this.globals = data.globals;
    this.moduleVars = data.moduleVars ?? {};
    this.quests = data.quests ?? [];
    this.gold = data.gold ?? 0; this.medpacs = data.medpacs ?? 0; this.xp = data.xp ?? 0;
    this.playTime = data.playTime ?? 0; this.selectedPartyRef = data.selectedPartyRef ?? null;
    this.partyAttackTargetRef = data.partyAttackTargetRef ?? null;
    this.log = (data.log ?? []).slice(-160); this.nextId = data.nextId ?? this.nextId + 1;
    this.time = data.time ?? 0;
    if (!this.areas[this.currentAreaId]) this.initArea(this.currentAreaId);
    this.dialogue = null; this.dialogueOwnerRef = null; this.endScreen = null;
    this.toasts = []; this.floatTexts = []; this.bolts = [];
    this.paused = false; this.started = true; this.heartbeatT = 0; this.fade = 0.5; this.emitAcc = 0;
    if (this.nextId <= 0) {
      let maxId = 0;
      const scan = (id: string) => { const m = /(\d+)$/.exec(id); if (m) maxId = Math.max(maxId, Number(m[1])); };
      for (const p of this.party) scan(p.id);
      for (const ar of Object.values(this.areas)) { for (const c of ar.creatures) scan(c.id); for (const o of ar.objects) scan(o.id); }
      this.nextId = maxId + 1;
    }
    const leader = this.party.find(p => p.alive && p.isLeader) ?? this.party.find(p => p.alive);
    if (leader) {
      for (const p of this.party) p.isLeader = p.id === leader.id;
      if (!this.selectedPartyRef || !this.resolveActor(this.selectedPartyRef)) this.selectedPartyRef = `@${leader.id}`;
    }
    this.emit();
    return true;
  }
}

/** Selects a friendly, useful test context for a script when the editor has one. */
export function dryRunScript(module: ModuleData, scriptId: string, selfRef = '@module'): { ok: boolean; lines: string[]; result: string } {
  return new GameRuntime(module).testRun(scriptId, selfRef);
}
