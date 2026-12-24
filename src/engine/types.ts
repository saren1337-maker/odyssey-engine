/* Core data model for the Odyssey-style local engine.
   A Module owns Areas (tiles + placed instances) and a resource database:
   templates (blueprints), scripts, conversations (dialogues) and 2DA tables. */

export type TileKind =
  | 'grass' | 'moss' | 'dirt' | 'sand' | 'stone' | 'wood'
  | 'marble' | 'obsidian' | 'carpet' | 'water';

export interface Tile {
  k: TileKind;
  h: number;       // elevation 0..4
  solid?: boolean; // blocks walking
}

export type Ambient = 'day' | 'dusk' | 'night' | 'interior';
export type EntityKind = 'creature' | 'placeable' | 'trigger' | 'waypoint';
export type Faction = 'party' | 'friendly' | 'neutral' | 'hostile';
export type CreatureStyle = 'hero' | 'rogue' | 'mage' | 'trooper' | 'brute' | 'villager' | 'construct';
export type PlaceableKind =
  | 'crate' | 'chest' | 'brazier' | 'crystal' | 'terminal'
  | 'beacon_core' | 'pillar' | 'banner' | 'gate';

export interface ScriptSlots {
  onClick?: string | null;
  onDeath?: string | null;
  onDamaged?: string | null;
  onHeartbeat?: string | null;
  onSpawn?: string | null;
  onEnter?: string | null;
  onExit?: string | null;
}

export interface CreatureLook {
  style: CreatureStyle;
  primary: string;
  secondary: string;
  accent: string;
}

export interface CreatureBlueprint {
  id: string;
  kind: 'creature';
  name: string;
  role: string;
  description: string;
  look: CreatureLook;
  scale: number;
  faction: Faction;
  ai: 'passive' | 'defend' | 'aggressive';
  aggroRadius: number;
  hp: number;
  attackBonus: number;
  defense: number;
  damageMin: number;
  damageMax: number;
  attackRange: number; // tiles
  ranged: boolean;
  speed: number; // tiles per second
  xp: number;
  dialogue: string | null;
  questMarker: boolean;
  scripts: ScriptSlots;
}

export interface PlaceableBlueprint {
  id: string;
  kind: 'placeable';
  name: string;
  description: string;
  placeableKind: PlaceableKind;
  usable: boolean;
  questMarker: boolean;
  scripts: ScriptSlots;
}

export interface TriggerBlueprint {
  id: string;
  kind: 'trigger';
  name: string;
  description: string;
  shape: 'circle' | 'rect';
  radius: number;
  width: number;
  height: number;
  oneShot: boolean;
  transitionAreaId: string | null;
  transitionTag: string | null;
  scripts: ScriptSlots;
}

export interface WaypointBlueprint {
  id: string;
  kind: 'waypoint';
  name: string;
  description: string;
}

export type Blueprint =
  | CreatureBlueprint | PlaceableBlueprint | TriggerBlueprint | WaypointBlueprint;

export interface InstanceDef {
  id: string;
  kind: EntityKind;
  blueprintId: string;
  tag: string;
  x: number;
  y: number;
}

export interface AreaDef {
  id: string;
  name: string;
  description: string;
  width: number;
  height: number;
  tiles: Tile[];
  ambient: Ambient;
  scripts: ScriptSlots;
  instances: InstanceDef[];
}

export interface ScriptDef {
  id: string; // resource name, without .nss
  description: string;
  source: string;
}

export interface DialogueChoice {
  id: string;
  text: string;
  next: string | null;
  condition: string | null; // StartingConditional script
  script: string | null;    // runs when chosen
}

export interface DialogueNode {
  id: string;
  speaker: 'npc' | 'player' | 'narrator';
  text: string;
  script: string | null; // runs when the node is entered
  next: string | null;
  choices: DialogueChoice[];
}

export interface DialogueDef {
  id: string; // resource name, without .dlg
  name: string;
  description: string;
  startId: string;
  nodes: DialogueNode[];
}

export interface TableDef {
  id: string; // resource name, without .2da
  name: string;
  description: string;
  text: string; // 2DA V2.0 source
}

export interface ModuleScripts {
  onStart?: string | null;
  onHeartbeat?: string | null;
}

export interface ModuleData {
  format: 'odyssey-module';
  version: 1;
  id: string;
  name: string;
  description: string;
  author: string;
  updatedAt: number;
  startAreaId: string;
  party: string[]; // creature blueprint ids; first is the player character
  areas: AreaDef[];
  blueprints: Blueprint[];
  scripts: ScriptDef[];
  dialogues: DialogueDef[];
  tables: TableDef[];
  scriptsModule: ModuleScripts;
}

export interface LogEntry {
  id: string;
  time: number;
  kind: 'info' | 'success' | 'error' | 'script' | 'system' | 'combat';
  source?: string;
  message: string;
}

export type { ModuleIndexEntry } from './helpers';
