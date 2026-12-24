import type {
  AreaDef, Blueprint, CreatureBlueprint, EntityKind, InstanceDef, ModuleData,
  PlaceableBlueprint, Tile, TileKind, TriggerBlueprint, WaypointBlueprint,
} from './types';

export interface ModuleIndexEntry {
  id: string;
  name: string;
  updatedAt: number;
}

export const TILE_KINDS: TileKind[] = [
  'grass', 'moss', 'dirt', 'sand', 'stone', 'wood', 'marble', 'obsidian', 'carpet', 'water',
];

export const TILE_LABEL: Record<TileKind, string> = {
  grass: 'Grass', moss: 'Moss', dirt: 'Dirt', sand: 'Sand', stone: 'Flagstone', wood: 'Planks',
  marble: 'Marble', obsidian: 'Obsidian', carpet: 'Carpet', water: 'Water',
};

export const TILE_SWATCH: Record<TileKind, string> = {
  grass: '#4b7354', moss: '#3d5c42', dirt: '#7a6249', sand: '#a38e67', stone: '#797873',
  wood: '#7d583b', marble: '#a8a59e', obsidian: '#343146', carpet: '#77302f', water: '#2b6b82',
};

export const STYLE_LABELS: Record<string, string> = {
  hero: 'Sentinel / Hero', rogue: 'Scout / Rogue', mage: 'Mystic / Archivist', trooper: 'Trooper / Raider',
  brute: 'Brute / Warden', villager: 'Villager', construct: 'Construct',
};

export function uid(prefix = 'id'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;
}

export function slug(s: string, fallback = 'item'): string {
  const out = s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return out || fallback;
}

export function cloneModule(m: ModuleData): ModuleData {
  return structuredClone(m);
}

export function mutateModule(m: ModuleData, fn: (draft: ModuleData) => void): ModuleData {
  const next = cloneModule(m);
  fn(next);
  next.updatedAt = Date.now();
  return next;
}

export function getArea(m: ModuleData, id: string): AreaDef | undefined {
  return m.areas.find(a => a.id === id);
}

export function getBlueprint(m: ModuleData, id: string): Blueprint | undefined {
  return m.blueprints.find(b => b.id === id);
}

export function getCreatureBlueprint(m: ModuleData, id: string): CreatureBlueprint | undefined {
  const b = getBlueprint(m, id);
  return b && b.kind === 'creature' ? b : undefined;
}
export function getPlaceableBlueprint(m: ModuleData, id: string): PlaceableBlueprint | undefined {
  const b = getBlueprint(m, id);
  return b && b.kind === 'placeable' ? b : undefined;
}
export function getTriggerBlueprint(m: ModuleData, id: string): TriggerBlueprint | undefined {
  const b = getBlueprint(m, id);
  return b && b.kind === 'trigger' ? b : undefined;
}
export function getWaypointBlueprint(m: ModuleData, id: string): WaypointBlueprint | undefined {
  const b = getBlueprint(m, id);
  return b && b.kind === 'waypoint' ? b : undefined;
}

export function tileAt(area: AreaDef, x: number, y: number): Tile | undefined {
  if (x < 0 || y < 0 || x >= area.width || y >= area.height) return undefined;
  return area.tiles[y * area.width + x];
}

export function isBlocked(tile: Tile | undefined): boolean {
  return !tile || tile.k === 'water' || !!tile.solid;
}

export function collectTags(m: ModuleData): Set<string> {
  const tags = new Set<string>();
  for (const a of m.areas) for (const i of a.instances) tags.add(i.tag);
  return tags;
}

export function uniqueTag(m: ModuleData, base: string): string {
  const tags = collectTags(m);
  const root = slug(base.replace(/^bp_/, ''), 'object');
  if (!tags.has(root)) return root;
  let n = 2;
  while (tags.has(`${root}_${n}`)) n++;
  return `${root}_${n}`;
}

export function uniqueResourceId(existing: { id: string }[], base: string): string {
  const ids = new Set(existing.map(e => e.id));
  const root = slug(base.replace(/^bp_/, ''), 'resource');
  if (!ids.has(root)) return root;
  let n = 2;
  while (ids.has(`${root}_${n}`)) n++;
  return `${root}_${n}`;
}

export function makeTiles(width: number, height: number, fill: Tile = { k: 'grass', h: 0 }): Tile[] {
  return Array.from({ length: width * height }, () => ({ ...fill }));
}

export function defaultWaypointBlueprint(): WaypointBlueprint {
  return { id: 'bp_waypoint', kind: 'waypoint', name: 'Waypoint', description: 'A named marker for script destinations, party starts and transitions.' };
}

export function defaultTriggerBlueprint(): TriggerBlueprint {
  return {
    id: 'bp_trigger_zone', kind: 'trigger', name: 'Trigger Zone', description: 'Runs scripts when the party leader enters or leaves the marked region.',
    shape: 'rect', radius: 2, width: 3, height: 3, oneShot: false, transitionAreaId: null, transitionTag: null,
    scripts: { onEnter: null, onExit: null },
  };
}

export function defaultPlaceableBlueprint(id = 'bp_crate', name = 'Crate'): PlaceableBlueprint {
  return {
    id, kind: 'placeable', name, description: 'A placeable object in the world.', placeableKind: 'crate',
    usable: false, questMarker: false, scripts: { onClick: null },
  };
}

export function defaultCreatureBlueprint(id: string, name: string, style: CreatureBlueprint['look']['style']): CreatureBlueprint {
  return {
    id, kind: 'creature', name, role: 'Adventurer', description: 'A creature template.',
    look: { style, primary: '#3c627d', secondary: '#b09a72', accent: '#f0c56a' },
    scale: 1, faction: 'neutral', ai: 'passive', aggroRadius: 7,
    hp: 20, attackBonus: 3, defense: 12, damageMin: 2, damageMax: 5, attackRange: 1.5,
    ranged: false, speed: 2.8, xp: 0, dialogue: null, questMarker: false, scripts: {},
  };
}

export function newInstance(
  m: ModuleData, area: AreaDef, kind: EntityKind, blueprintId: string, x: number, y: number, tag?: string,
): InstanceDef {
  const bp = getBlueprint(m, blueprintId);
  const base = tag ?? (kind === 'trigger' ? 'trigger' : kind === 'waypoint' ? 'wp' : (bp?.name ?? 'object'));
  return { id: uid(kind.slice(0, 2)), kind, blueprintId, tag: uniqueTag(m, base), x, y };
}

export function createBlankModule(name?: string, index = 1): ModuleData {
  const id = uid('mod');
  const areaId = 'area_start';
  const w = 16, h = 12;
  const tiles = makeTiles(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = tiles[y * w + x];
      const border = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      if (border) { t.k = 'water'; t.h = 0; }
      else if (x >= 6 && x <= 9 && y >= 4 && y <= 7) { t.k = 'stone'; }
      else if ((x === 7 || x === 8) && (y === 3 || y === 8)) { t.k = 'stone'; }
    }
  }
  const hero: CreatureBlueprint = {
    ...defaultCreatureBlueprint('bp_hero', 'Wanderer', 'hero'),
    role: 'Freelancer', faction: 'party', ai: 'defend', hp: 40, attackBonus: 5, defense: 14,
    damageMin: 4, damageMax: 8, speed: 3.1, look: { style: 'hero', primary: '#315f7d', secondary: '#b9a37e', accent: '#f2c768' },
  };
  const waypoint = defaultWaypointBlueprint();
  const trigger = defaultTriggerBlueprint();
  const crate = defaultPlaceableBlueprint();
  const script = 'area_enter_sample';
  const module: ModuleData = {
    format: 'odyssey-module', version: 1, id, name: name ?? `Untitled Module ${index}`, description: 'A new module. Paint terrain, place templates and wire event scripts.',
    author: '', updatedAt: Date.now(), startAreaId: areaId, party: ['bp_hero'],
    areas: [{
      id: areaId, name: 'New Area', description: 'Starter area.', width: w, height: h, tiles, ambient: 'day',
      scripts: { onEnter: script, onExit: null, onHeartbeat: null },
      instances: [{ id: uid('in'), kind: 'waypoint', blueprintId: 'bp_waypoint', tag: 'START', x: 8, y: 7 }],
    }],
    blueprints: [hero, waypoint, trigger, crate],
    scripts: [{
      id: script, description: 'Runs when the starter area loads.',
      source: `void main()\n{\n    SendMessageToPC(GetFirstPC(), "Welcome to your new module.");\n    SetQuestStage("New Adventure", "Open the toolset and build your world.", 0);\n}\n`,
    }],
    dialogues: [],
    tables: [{
      id: 'creatures', name: 'Creatures', description: 'Example data table. Read it from script with Get2DAString.',
      text: `2DA V2.0\n\nID Name HP Attack Defense Faction\n0 Wanderer 40 5 14 party\n1 Practice Dummy 12 1 8 neutral\n****\n`,
    }],
    scriptsModule: { onStart: null, onHeartbeat: null },
  };
  return module;
}
