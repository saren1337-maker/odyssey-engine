import type {
  AreaDef, Blueprint, CreatureBlueprint, DialogueDef, InstanceDef, ModuleData,
  PlaceableBlueprint, ScriptDef, TableDef, Tile, TriggerBlueprint, WaypointBlueprint,
} from './types';

/* Built-in sample module: "The Silent Beacon".
   Everything here is original content authored for this engine. */

function grid(w: number, h: number, fn: (x: number, y: number) => Tile): Tile[] {
  const out: Tile[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.push(fn(x, y));
  return out;
}

function inst(id: string, kind: InstanceDef['kind'], blueprintId: string, tag: string, x: number, y: number): InstanceDef {
  return { id, kind, blueprintId, tag, x, y };
}

const creatureBlueprints: CreatureBlueprint[] = [
  {
    id: 'bp_kaelen', kind: 'creature', name: 'Kaelen Voss', role: 'Sentinel',
    description: 'The player character. A steady blade with a talent for finishing lost causes.',
    look: { style: 'hero', primary: '#315f7d', secondary: '#b9a37e', accent: '#f2c768' },
    scale: 1.08, faction: 'party', ai: 'defend', aggroRadius: 0,
    hp: 52, attackBonus: 7, defense: 16, damageMin: 5, damageMax: 9, attackRange: 1.55,
    ranged: false, speed: 3.2, xp: 0, dialogue: null, questMarker: false, scripts: {},
  },
  {
    id: 'bp_mira', kind: 'creature', name: 'Mira Vance', role: 'Scout',
    description: 'A sharp-eyed companion who prefers a fight at a comfortable distance.',
    look: { style: 'rogue', primary: '#7a4332', secondary: '#2d3138', accent: '#f5a65b' },
    scale: 1.0, faction: 'party', ai: 'defend', aggroRadius: 0,
    hp: 36, attackBonus: 5, defense: 14, damageMin: 4, damageMax: 7, attackRange: 5.6,
    ranged: true, speed: 3.25, xp: 0, dialogue: null, questMarker: false, scripts: {},
  },
  {
    id: 'bp_orin', kind: 'creature', name: 'Dockmaster Orin', role: 'Dockmaster',
    description: 'Keeper of Saltwind Landing. He knows every ship and every rumor that reaches the harbor.',
    look: { style: 'villager', primary: '#4e5d45', secondary: '#8a6f4d', accent: '#e7b45a' },
    scale: 1.0, faction: 'friendly', ai: 'passive', aggroRadius: 0,
    hp: 14, attackBonus: 1, defense: 10, damageMin: 1, damageMax: 2, attackRange: 1.5,
    ranged: false, speed: 2.4, xp: 0, dialogue: 'conv_dockmaster', questMarker: true,
    scripts: { onClick: 'npc_orin_click' },
  },
  {
    id: 'bp_sella', kind: 'creature', name: 'Archivist Sella', role: 'Archivist',
    description: 'A scholar who catalogs the old survey records of Saltwind.',
    look: { style: 'mage', primary: '#3e3a70', secondary: '#716bb5', accent: '#7fe3e0' },
    scale: 0.98, faction: 'friendly', ai: 'passive', aggroRadius: 0,
    hp: 16, attackBonus: 2, defense: 11, damageMin: 2, damageMax: 4, attackRange: 1.5,
    ranged: false, speed: 2.5, xp: 0, dialogue: 'conv_sella', questMarker: false,
    scripts: { onClick: 'npc_sella_click' },
  },
  {
    id: 'bp_raider', kind: 'creature', name: 'Raider Scout', role: 'Reef Raider',
    description: 'A hostile marauder from the black reef. Fights with a cruel cleaver.',
    look: { style: 'trooper', primary: '#5c2626', secondary: '#332b2a', accent: '#ff6a45' },
    scale: 1.0, faction: 'hostile', ai: 'aggressive', aggroRadius: 7.5,
    hp: 18, attackBonus: 3, defense: 11, damageMin: 2, damageMax: 5, attackRange: 1.5,
    ranged: false, speed: 2.65, xp: 25, dialogue: null, questMarker: false, scripts: {},
  },
  {
    id: 'bp_warden', kind: 'creature', name: 'Vault Warden', role: 'Vault Warden',
    description: 'An ancient guardian bound to the Beacon Core. Slow, armored and very dangerous.',
    look: { style: 'brute', primary: '#2c2434', secondary: '#51405e', accent: '#ff503f' },
    scale: 1.42, faction: 'hostile', ai: 'aggressive', aggroRadius: 12,
    hp: 62, attackBonus: 5, defense: 14, damageMin: 5, damageMax: 9, attackRange: 1.85,
    ranged: false, speed: 2.35, xp: 80, dialogue: null, questMarker: false,
    scripts: { onDeath: 'warden_death' },
  },
];

const placeableBlueprints: PlaceableBlueprint[] = [
  {
    id: 'bp_gate_enter', kind: 'placeable', name: 'Vault Gate', description: 'A rune-carved gate that leads down into the Beacon Vault.',
    placeableKind: 'gate', usable: true, questMarker: true, scripts: { onClick: 'enter_vault' },
  },
  {
    id: 'bp_gate_exit', kind: 'placeable', name: 'Vault Gate', description: 'The way back up to Saltwind Landing.',
    placeableKind: 'gate', usable: true, questMarker: false, scripts: { onClick: 'exit_vault' },
  },
  {
    id: 'bp_beacon_core', kind: 'placeable', name: 'Beacon Core', description: 'The heart of the Beacon. It is sealed until the Vault Warden falls.',
    placeableKind: 'beacon_core', usable: true, questMarker: true, scripts: { onClick: 'beacon_core_use' },
  },
  {
    id: 'bp_chest_shore', kind: 'placeable', name: 'Harbor Strongbox', description: 'A weathered strongbox left beside the plaza.',
    placeableKind: 'chest', usable: true, questMarker: false, scripts: { onClick: 'loot_chest_shore' },
  },
  {
    id: 'bp_chest_vault', kind: 'placeable', name: 'Vault Reliquary', description: 'A dusty reliquary holding supplies from an older expedition.',
    placeableKind: 'chest', usable: true, questMarker: false, scripts: { onClick: 'loot_chest_vault' },
  },
  {
    id: 'bp_brazier', kind: 'placeable', name: 'Iron Brazier', description: 'A tall brazier that throws warm light.',
    placeableKind: 'brazier', usable: false, questMarker: false, scripts: {},
  },
  {
    id: 'bp_crystal', kind: 'placeable', name: 'Tide Crystal', description: 'A cluster of pale crystals that glows with a cool light.',
    placeableKind: 'crystal', usable: false, questMarker: false, scripts: {},
  },
  {
    id: 'bp_crate', kind: 'placeable', name: 'Cargo Crate', description: 'A sturdy crate of dock cargo.',
    placeableKind: 'crate', usable: false, questMarker: false, scripts: {},
  },
  {
    id: 'bp_banner', kind: 'placeable', name: 'Saltwind Banner', description: 'A weathered banner marking the old harbor watch.',
    placeableKind: 'banner', usable: false, questMarker: false, scripts: {},
  },
  {
    id: 'bp_pillar', kind: 'placeable', name: 'Vault Pillar', description: 'A carved pillar from the first builders of the Vault.',
    placeableKind: 'pillar', usable: false, questMarker: false, scripts: {},
  },
  {
    id: 'bp_terminal', kind: 'placeable', name: 'Survey Terminal', description: 'A pre-fall survey console. Its screen still flickers.',
    placeableKind: 'terminal', usable: false, questMarker: false, scripts: {},
  },
];

const triggerBlueprints: TriggerBlueprint[] = [
  {
    id: 'bp_trigger_zone', kind: 'trigger', name: 'Trigger Zone',
    description: 'Runs its OnEnter / OnExit scripts when the party leader enters or leaves. Can also transition to another area.',
    shape: 'rect', radius: 2, width: 3, height: 3, oneShot: false,
    transitionAreaId: null, transitionTag: null, scripts: { onEnter: null, onExit: null },
  },
];

const waypoint: WaypointBlueprint = {
  id: 'bp_waypoint', kind: 'waypoint', name: 'Waypoint',
  description: 'A named marker for script destinations, party starts and transitions.',
};

const scripts: ScriptDef[] = [
  {
    id: 'module_start', description: 'Module OnStart: runs once when a new game starts.',
    source: `void main()
{
    Print("Module started: The Silent Beacon");
    SetGlobalInt("module_runs", GetGlobalInt("module_runs", 0) + 1);
}
`,
  },
  {
    id: 'area_shore_enter', description: 'Saltwind Landing OnEnter: starts the quest on first visit.',
    source: `void main()
{
    if (GetGlobalInt("shore_visited", 0) == 0)
    {
        SetGlobalInt("shore_visited", 1);
        SetQuestStage("The Silent Beacon", "Speak with Dockmaster Orin in Saltwind Landing.", 0);
        SendMessageToPC(GetFirstPC(), "Saltwind Landing: the beacon on the hill has gone dark.");
    }
}
`,
  },
  {
    id: 'area_vault_enter', description: 'Beacon Vault OnEnter: updates the quest when first entered.',
    source: `void main()
{
    if (GetGlobalInt("vault_visited", 0) == 0)
    {
        SetGlobalInt("vault_visited", 1);
        SetQuestStage("The Silent Beacon", "Defeat the Vault Warden, then restore the Beacon Core.", 0);
        SendMessageToPC(GetFirstPC(), "The air is cold. Something ancient waits in the dark.");
    }
}
`,
  },
  {
    id: 'npc_orin_click', description: 'Orin OnClick: starts his conversation.',
    source: `void main()
{
    ActionStartConversation(GetFirstPC(), "conv_dockmaster");
}
`,
  },
  {
    id: 'npc_sella_click', description: 'Sella OnClick: starts her conversation.',
    source: `void main()
{
    ActionStartConversation(GetFirstPC(), "conv_sella");
}
`,
  },
  {
    id: 'quest_accept', description: 'Runs when the player accepts the quest from Orin. Gives 25 XP once.',
    source: `void main()
{
    if (GetGlobalInt("quest_accepted", 0) == 0)
    {
        SetGlobalInt("quest_accepted", 1);
        SetQuestStage("The Silent Beacon", "Enter the Beacon Vault and defeat the Vault Warden.", 25);
        SendMessageToPC(GetFirstPC(), "Quest updated: The Silent Beacon.");
    }
}
`,
  },
  {
    id: 'cond_quest_not_accepted', description: 'StartingConditional: true until the player accepts the quest.',
    source: `int StartingConditional()
{
    return GetGlobalInt("quest_accepted", 0) == 0;
}
`,
  },
  {
    id: 'sella_lore', description: 'Dialogue script: reads the creatures 2DA table and reports its row count.',
    source: `void main()
{
    int rows = Get2DARowCount("creatures");
    string note = "Our bestiary holds many creatures, but the Warden is the only one the old texts fear. The survey index lists " + ToString(rows) + " creature records.";
    Print("Sella lore: " + note);
}
`,
  },
  {
    id: 'enter_vault', description: 'Vault Gate OnClick: moves the party to the Beacon Vault.',
    source: `void main()
{
    SendMessageToPC(GetFirstPC(), "You pass through the Vault Gate.");
    JumpToArea("area_vault", "wp_vault_entry");
}
`,
  },
  {
    id: 'exit_vault', description: 'Vault exit gate OnClick: returns the party to Saltwind Landing.',
    source: `void main()
{
    JumpToArea("area_shore", "wp_return");
}
`,
  },
  {
    id: 'warden_death', description: 'Vault Warden OnDeath: removes the seal from the Beacon Core and rewards 50 XP.',
    source: `void main()
{
    SetGlobalInt("warden_slain", 1);
    SetQuestStage("The Silent Beacon", "The Warden is slain. Restore the Beacon Core.", 50);
    SendMessageToPC(GetFirstPC(), "The Vault Warden falls. The Beacon Core is unwarded.");
}
`,
  },
  {
    id: 'beacon_core_use', description: 'Beacon Core OnClick: checks the quest flag, completes the quest and ends the module with a victory screen.',
    source: `void main()
{
    if (GetGlobalInt("warden_slain", 0) == 0)
    {
        ActionSpeakString("The core is sealed by the Warden's oath. Defeat the Vault Warden first.", 4.0);
        SendMessageToPC(GetFirstPC(), "The Beacon Core is sealed. Defeat the Vault Warden first.");
        return;
    }

    SetGlobalInt("beacon_restored", 1);
    CompleteQuest("The Silent Beacon", 100);
    SendMessageToPC(GetFirstPC(), "The Beacon Core awakens. Light spills across Saltwind.");
    ActionSpeakString("Light returns to the Beacon.", 3.0);
    ShowEndScreen("The Beacon Burns Again", "The Vault Warden is fallen and the Beacon Core shines over Saltwind Landing. The Silent Beacon is complete.");
}
`,
  },
  {
    id: 'loot_chest_shore', description: 'Harbor Strongbox OnClick: gives 45 credits and a medpac once.',
    source: `void main()
{
    if (GetLocalInt(OBJECT_SELF, "looted", 0) == 0)
    {
        SetLocalInt(OBJECT_SELF, "looted", 1);
        GiveGold(45);
        GiveMedpac(1);
        ActionSpeakString("The lock gives way.", 2.5);
        SendMessageToPC(GetFirstPC(), "Found 45 credits and 1 medpac.");
    }
    else
    {
        ActionSpeakString("Empty.", 1.5);
    }
}
`,
  },
  {
    id: 'loot_chest_vault', description: 'Vault Reliquary OnClick: gives 80 credits and two medpacs once.',
    source: `void main()
{
    if (GetLocalInt(OBJECT_SELF, "looted", 0) == 0)
    {
        SetLocalInt(OBJECT_SELF, "looted", 1);
        GiveGold(80);
        GiveMedpac(2);
        ActionSpeakString("Dust and old silver.", 2.5);
        SendMessageToPC(GetFirstPC(), "Found 80 credits and 2 medpacs.");
    }
    else
    {
        ActionSpeakString("Nothing but dust.", 1.5);
    }
}
`,
  },
];

const dialogues: DialogueDef[] = [
  {
    id: 'conv_dockmaster', name: 'Dockmaster Orin', description: 'Main quest conversation in Saltwind Landing.',
    startId: 'start',
    nodes: [
      {
        id: 'start', speaker: 'npc',
        text: 'You picked a poor night to drop anchor, stranger. The Beacon on the hill has gone dark, and red sails were seen near the Vault.',
        script: null, next: null,
        choices: [
          { id: 'c_ask', text: 'What happened to the Beacon?', next: 'beacon', condition: 'cond_quest_not_accepted', script: null },
          { id: 'c_who', text: 'Who are you?', next: 'orin', condition: null, script: null },
          { id: 'c_leave', text: 'I should go.', next: null, condition: null, script: null },
        ],
      },
      {
        id: 'beacon', speaker: 'npc',
        text: 'Raiders from the black reef broke the old seal. Now a Vault Warden guards the Beacon Core. I am too old to stop it, but you have the look of someone who finishes things.',
        script: null, next: null,
        choices: [
          { id: 'c_accept', text: 'I will restore the Beacon.', next: 'accept', condition: null, script: 'quest_accept' },
          { id: 'c_where', text: 'Where is the Vault?', next: 'where', condition: null, script: null },
          { id: 'c_think', text: 'Let me think on it.', next: null, condition: null, script: null },
        ],
      },
      {
        id: 'where', speaker: 'npc',
        text: 'The Vault Gate stands on the east side of this plaza. Step through, and the Warden will find you soon enough.',
        script: null, next: null,
        choices: [
          { id: 'c_deal', text: 'Then I will deal with the Warden.', next: 'accept', condition: null, script: 'quest_accept' },
          { id: 'c_prep', text: 'I need to prepare.', next: null, condition: null, script: null },
        ],
      },
      {
        id: 'accept', speaker: 'npc',
        text: 'Then go with the tide, stranger. Restore the Core, and Saltwind will owe you a debt we cannot pay.',
        script: null, next: null,
        choices: [
          { id: 'c_go', text: 'I will return with the light.', next: null, condition: null, script: null },
        ],
      },
      {
        id: 'orin', speaker: 'npc',
        text: 'Orin Halloway, dockmaster of Saltwind Landing. I keep the lanterns lit and the ships honest.',
        script: null, next: null,
        choices: [
          { id: 'c_about', text: 'About the Beacon...', next: 'start', condition: null, script: null },
          { id: 'c_bye', text: 'Farewell.', next: null, condition: null, script: null },
        ],
      },
    ],
  },
  {
    id: 'conv_sella', name: 'Archivist Sella', description: 'Optional lore conversation with a 2DA-powered line.',
    startId: 's1',
    nodes: [
      {
        id: 's1', speaker: 'npc',
        text: 'The Beacon was not built by the Vault Wardens. They merely learned how to chain it.',
        script: null, next: null,
        choices: [
          { id: 'c_records', text: 'What do the records say?', next: 's2', condition: null, script: null },
          { id: 'c_bye', text: 'Farewell.', next: null, condition: null, script: null },
        ],
      },
      {
        id: 's2', speaker: 'npc',
        text: 'Our bestiary holds every creature the old surveyors logged. The Warden is the only entry marked with a warning instead of a description.',
        script: 'sella_lore', next: null,
        choices: [
          { id: 'c_bye2', text: 'Thank you, Archivist.', next: null, condition: null, script: null },
        ],
      },
    ],
  },
];

const tables: TableDef[] = [
  {
    id: 'creatures', name: 'Creatures', description: 'Bestiary data read by Sella lore script. Try Get2DAString("creatures", "Name", 3).',
    text: `2DA V2.0

ID Name Role HP Attack Defense Faction
0 Kaelen_Voss Sentinel 52 7 16 party
1 Mira_Vance Scout 36 5 14 party
2 Raider_Scout Raider 18 3 11 hostile
3 Vault_Warden Warden 62 5 14 hostile
4 Dockmaster_Orin Dockmaster 14 1 10 friendly
5 Archivist_Sella Archivist 16 2 11 friendly
****
`,
  },
  {
    id: 'loot', name: 'Loot', description: 'Example loot table for your own scripts.',
    text: `2DA V2.0

ID Container Gold Medpacs
0 harbor_strongbox 45 1
1 vault_reliquary 80 2
****
`,
  },
];

function buildShore(): AreaDef {
  const w = 22, h = 18;
  const tiles = grid(w, h, (x, y) => {
    // open water + bay
    let t: Tile = { k: 'water', h: 0 };
    const land = x >= 2 && x <= 19 && y >= 2 && y <= 15 && !(x >= 17 && y >= 14);
    if (!land) return t;
    // sandy shoreline
    t = { k: 'sand', h: 0 };
    const inner = x >= 3 && x <= 18 && y >= 3 && y <= 14 && !(x >= 17 && y >= 13);
    if (inner) t = { k: 'grass', h: 0 };
    // L-shaped rock mass behind the plaza (top-left of the view)
    const cliff = (x >= 2 && x <= 5 && y >= 2 && y <= 10) || (y >= 2 && y <= 5 && x >= 2 && x <= 12);
    if (cliff) return { k: 'stone', h: 2, solid: true };
    // lower stone terrace stepping down from the cliff
    const terrace = (x >= 6 && x <= 7 && y >= 6 && y <= 11) || (y >= 6 && y <= 7 && x >= 8 && x <= 13);
    if (terrace) return { k: 'stone', h: 1 };
    // main plaza
    if (x >= 11 && x <= 16 && y >= 8 && y <= 12) return { k: 'stone', h: 0 };
    // road from plaza to the landing
    if ((x >= 12 && x <= 16 && y === 13) || (x >= 13 && x <= 14 && y === 14)) return { k: 'stone', h: 0 };
    // timber dock reaching into the bay
    if (x >= 17 && x <= 19 && y >= 12 && y <= 13) return { k: 'wood', h: 0 };
    return t;
  });
  const instances: InstanceDef[] = [
    inst('i_start', 'waypoint', 'bp_waypoint', 'START', 13, 14),
    inst('i_return', 'waypoint', 'bp_waypoint', 'wp_return', 15, 10),
    inst('i_orin', 'creature', 'bp_orin', 'dockmaster_orin', 12, 11),
    inst('i_sella', 'creature', 'bp_sella', 'archivist_sella', 11, 9),
    inst('i_gate', 'placeable', 'bp_gate_enter', 'vault_gate', 16, 8),
    inst('i_chest', 'placeable', 'bp_chest_shore', 'supply_chest_shore', 10, 9),
    inst('i_brazier_a', 'placeable', 'bp_brazier', 'brazier_plaza_a', 10, 8),
    inst('i_brazier_b', 'placeable', 'bp_brazier', 'brazier_plaza_b', 16, 11),
    inst('i_crate_a', 'placeable', 'bp_crate', 'cargo_crate_a', 17, 11),
    inst('i_crate_b', 'placeable', 'bp_crate', 'cargo_crate_b', 18, 12),
    inst('i_banner_a', 'placeable', 'bp_banner', 'banner_plaza_a', 15, 7),
    inst('i_banner_b', 'placeable', 'bp_banner', 'banner_plaza_b', 10, 10),
    inst('i_crystal', 'placeable', 'bp_crystal', 'tide_crystal', 8, 10),
  ];
  return {
    id: 'area_shore', name: 'Saltwind Landing', description: 'A harbor outpost beneath a darkened beacon. Dusk settles over the water.',
    width: w, height: h, tiles, ambient: 'dusk',
    scripts: { onEnter: 'area_shore_enter', onExit: null, onHeartbeat: null },
    instances,
  };
}

function buildVault(): AreaDef {
  const w = 15, h = 13;
  const tiles = grid(w, h, (x, y) => {
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) return { k: 'obsidian', h: 3, solid: true };
    if (y === 2 && x >= 5 && x <= 9) return { k: 'marble', h: 0 };
    if (x >= 6 && x <= 8 && y >= 3 && y <= 10) return { k: 'carpet', h: 0 };
    if (y === 9 && x >= 9 && x <= 11) return { k: 'carpet', h: 0 };
    if (x === 11 && y === 10) return { k: 'carpet', h: 0 };
    return { k: 'obsidian', h: 0 };
  });
  const instances: InstanceDef[] = [
    inst('v_wp', 'waypoint', 'bp_waypoint', 'wp_vault_entry', 11, 9),
    inst('v_gate', 'placeable', 'bp_gate_exit', 'vault_exit', 12, 10),
    inst('v_warden', 'creature', 'bp_warden', 'vault_warden', 7, 4),
    inst('v_raider_a', 'creature', 'bp_raider', 'raider_left', 5, 6),
    inst('v_raider_b', 'creature', 'bp_raider', 'raider_right', 9, 6),
    inst('v_core', 'placeable', 'bp_beacon_core', 'beacon_core', 7, 2),
    inst('v_chest', 'placeable', 'bp_chest_vault', 'reliquary_vault', 2, 10),
    inst('v_brazier_a', 'placeable', 'bp_brazier', 'brazier_vault_a', 5, 2),
    inst('v_brazier_b', 'placeable', 'bp_brazier', 'brazier_vault_b', 9, 2),
    inst('v_brazier_c', 'placeable', 'bp_brazier', 'brazier_vault_c', 4, 4),
    inst('v_brazier_d', 'placeable', 'bp_brazier', 'brazier_vault_d', 10, 4),
    inst('v_brazier_e', 'placeable', 'bp_brazier', 'brazier_vault_e', 4, 10),
    inst('v_brazier_f', 'placeable', 'bp_brazier', 'brazier_vault_f', 10, 10),
    inst('v_pillar_a', 'placeable', 'bp_pillar', 'pillar_left', 3, 6),
    inst('v_pillar_b', 'placeable', 'bp_pillar', 'pillar_right', 11, 6),
    inst('v_banner_a', 'placeable', 'bp_banner', 'banner_vault_a', 5, 1),
    inst('v_banner_b', 'placeable', 'bp_banner', 'banner_vault_b', 9, 1),
  ];
  return {
    id: 'area_vault', name: 'The Beacon Vault', description: 'A sealed hall of black stone. The Beacon Core waits at the far end, guarded by the Vault Warden.',
    width: w, height: h, tiles, ambient: 'interior',
    scripts: { onEnter: 'area_vault_enter', onExit: null, onHeartbeat: null },
    instances,
  };
}

export function createSampleModule(): ModuleData {
  const blueprints: Blueprint[] = [...creatureBlueprints, ...placeableBlueprints, ...triggerBlueprints, waypoint];
  return {
    format: 'odyssey-module', version: 1,
    id: 'mod_silent_beacon', name: 'The Silent Beacon',
    description: 'A short harbor adventure: question the dockmaster, breach the Beacon Vault, defeat the Vault Warden and relight the Beacon Core.',
    author: 'Odyssey Engine sample', updatedAt: Date.now(),
    startAreaId: 'area_shore', party: ['bp_kaelen', 'bp_mira'],
    areas: [buildShore(), buildVault()],
    blueprints, scripts, dialogues, tables,
    scriptsModule: { onStart: 'module_start', onHeartbeat: null },
  };
}
