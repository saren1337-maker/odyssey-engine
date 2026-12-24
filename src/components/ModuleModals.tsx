import { useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, BookOpen, Boxes, Download, FilePlus2, FolderOpen, Gamepad2, Info,
  Plus, RotateCcw, Settings, Terminal, Trash2, Upload, X,
} from 'lucide-react';
import type { ModuleData } from '../engine/types';
import { getCreatureBlueprint, slug } from '../engine/helpers';
import { Modal } from './Modal';

/* --------------------------- Module manager --------------------------- */

interface ManagerProps {
  modules: ModuleData[];
  currentId: string;
  onOpen: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onExport: (id: string) => void;
  onImport: (text: string, filename: string) => void;
  onRestoreSample: () => void;
  onClose: () => void;
}

export function ModuleManagerModal(props: ManagerProps) {
  const { modules, currentId } = props;
  const fileRef = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const total = modules.reduce((acc, m) => ({ areas: acc.areas + m.areas.length, scripts: acc.scripts + m.scripts.length, dlgs: acc.dlgs + m.dialogues.length }), { areas: 0, scripts: 0, dlgs: 0 });

  const handleFile = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '');
      try { props.onImport(text, file.name); setNotice(`Imported ${file.name}.`); }
      catch (err) { setNotice(`Import failed: ${(err as Error).message}`); }
    };
    reader.onerror = () => setNotice('Could not read that file.');
    reader.readAsText(file);
  };

  return (
    <Modal
      title="Module Library" subtitle="Every module is stored locally in this browser. Open, create, import or export."
      icon={<Boxes size={20} />} onClose={props.onClose} size="lg"
      footer={<>
        <button className="btn btn-ghost" onClick={props.onRestoreSample} title="Add a fresh copy of the built-in sample module"><RotateCcw size={15} /> Restore Sample</button>
        <div className="spacer" />
        <button className="btn btn-ghost" onClick={() => fileRef.current?.click()}><Upload size={15} /> Import JSON</button>
        <button className="btn btn-primary" onClick={props.onNew}><Plus size={16} /> New Module</button>
        <input ref={fileRef} type="file" accept=".json,.odyssey,application/json" hidden onChange={e => { handleFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
      </>}
    >
      <div className="module-list">
        {modules.map(m => {
          const isCurrent = m.id === currentId;
          return (
            <div key={m.id} className={`module-row ${isCurrent ? 'module-row-current' : ''}`}>
              <div className="module-row-glyph"><BookOpen size={20} /></div>
              <div className="module-row-main">
                <div className="module-row-title">
                  <span>{m.name}</span>
                  {isCurrent && <em className="badge badge-gold">OPEN</em>}
                  {m.id === 'mod_silent_beacon' && <em className="badge badge-teal">SAMPLE</em>}
                </div>
                <p>{m.description || 'No description yet.'}</p>
                <div className="module-row-meta">
                  <span>{m.areas.length} areas</span><span>{m.scripts.length} scripts</span><span>{m.dialogues.length} dialogues</span><span>{m.blueprints.length} templates</span>
                  <span>updated {new Date(m.updatedAt).toLocaleDateString()}</span>
                </div>
              </div>
              <div className="module-row-actions">
                <button className="btn btn-small btn-primary" onClick={() => { props.onOpen(m.id); props.onClose(); }} disabled={isCurrent && modules.length === 1}>{isCurrent ? 'Continue' : 'Open'}</button>
                <button className="icon-btn" title="Export module JSON" onClick={() => props.onExport(m.id)}><Download size={16} /></button>
                <button className="icon-btn icon-btn-danger" title="Delete module (includes its saves)" onClick={() => { if (window.confirm(`Delete module "${m.name}" and all of its local save slots? This cannot be undone.`)) props.onDelete(m.id); }}><Trash2 size={16} /></button>
              </div>
            </div>
          );
        })}
        {modules.length === 0 && <div className="empty-state">No modules yet. Create one or restore the sample.</div>}
      </div>
      {notice && <div className="notice-line"><Info size={14} /> {notice}</div>}
      <div className="manager-stats">
        <div><strong>{modules.length}</strong><span>modules</span></div>
        <div><strong>{total.areas}</strong><span>areas</span></div>
        <div><strong>{total.scripts}</strong><span>scripts</span></div>
        <div><strong>{total.dlgs}</strong><span>dialogues</span></div>
        <p>Exports use the <code>.odyssey.json</code> module format. Saves stay in this browser's local storage.</p>
      </div>
    </Modal>
  );
}

/* --------------------------- Module settings -------------------------- */

interface SettingsProps {
  module: ModuleData;
  updateModule: (fn: (draft: ModuleData) => void) => void;
  onClose: () => void;
}

export function ModuleSettingsModal({ module, updateModule, onClose }: SettingsProps) {
  const creatures = module.blueprints.filter(b => b.kind === 'creature');
  const available = creatures.filter(c => !module.party.includes(c.id));
  const setField = (fn: (d: ModuleData) => void) => updateModule(fn);
  const moveParty = (idx: number, dir: -1 | 1) => {
    const j = idx + dir;
    if (j < 0 || j >= module.party.length) return;
    updateModule(d => { const t = d.party[idx]; d.party[idx] = d.party[j]; d.party[j] = t; });
  };

  return (
    <Modal
      title="Module Settings" subtitle="Entry point, party roster and module-level scripts." icon={<Settings size={20} />}
      onClose={onClose} size="md"
      footer={<><div className="spacer" /><button className="btn btn-primary" onClick={onClose}>Done</button></>}
    >
      <div className="form-grid">
        <label className="field field-span"><span>Module name</span>
          <input className="input" value={module.name} onChange={e => setField(d => { d.name = e.target.value; })} />
        </label>
        <label className="field field-span"><span>Description</span>
          <textarea className="input textarea" rows={2} value={module.description} onChange={e => setField(d => { d.description = e.target.value; })} />
        </label>
        <label className="field"><span>Author</span>
          <input className="input" value={module.author} placeholder="Your name" onChange={e => setField(d => { d.author = e.target.value; })} />
        </label>
        <label className="field"><span>Starting area</span>
          <select className="select" value={module.startAreaId} onChange={e => setField(d => { d.startAreaId = e.target.value; })}>
            {module.areas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Module OnStart script</span>
          <select className="select" value={module.scriptsModule.onStart ?? ''} onChange={e => setField(d => { d.scriptsModule.onStart = e.target.value || null; })}>
            <option value="">(none)</option>
            {module.scripts.map(s => <option key={s.id} value={s.id}>{s.id}.nss</option>)}
          </select>
        </label>
        <label className="field"><span>Module OnHeartbeat script <em>every 3s</em></span>
          <select className="select" value={module.scriptsModule.onHeartbeat ?? ''} onChange={e => setField(d => { d.scriptsModule.onHeartbeat = e.target.value || null; })}>
            <option value="">(none)</option>
            {module.scripts.map(s => <option key={s.id} value={s.id}>{s.id}.nss</option>)}
          </select>
        </label>
      </div>

      <div className="section-label">Party Roster <span>First entry is the player character · max 4</span></div>
      <div className="party-roster">
        {module.party.map((id, idx) => {
          const bp = getCreatureBlueprint(module, id);
          return (
            <div key={id + idx} className="roster-row">
              <span className="roster-index">{idx === 0 ? 'PC' : idx}</span>
              <div className="roster-main"><strong>{bp?.name ?? id}</strong><small>{bp ? `${bp.role} · ${bp.hp} HP · ${bp.faction}` : 'Missing template'}</small></div>
              <button className="icon-btn" disabled={idx === 0} title="Move up" onClick={() => moveParty(idx, -1)}><ArrowUp size={15} /></button>
              <button className="icon-btn" disabled={idx === module.party.length - 1} title="Move down" onClick={() => moveParty(idx, 1)}><ArrowDown size={15} /></button>
              <button className="icon-btn icon-btn-danger" title="Remove from party" onClick={() => updateModule(d => { d.party.splice(idx, 1); })}><X size={15} /></button>
            </div>
          );
        })}
        {module.party.length === 0 && <div className="notice-line warn"><Info size={14} /> No party members selected. Playtest will fall back to a default Wanderer.</div>}
      </div>
      {module.party.length < 4 && available.length > 0 && (
        <div className="add-party-row">
          <select className="select" id="add-party-select" defaultValue="">
            <option value="">Add a creature template to the party…</option>
            {available.map(c => <option key={c.id} value={c.id}>{c.name} — {c.role}</option>)}
          </select>
          <button className="btn btn-ghost" onClick={() => {
            const sel = document.getElementById('add-party-select') as HTMLSelectElement | null;
            if (!sel || !sel.value) return;
            const id = sel.value;
            updateModule(d => { if (!d.party.includes(id) && d.party.length < 4) d.party.push(id); });
            sel.value = '';
          }}><Plus size={15} /> Add</button>
        </div>
      )}
      <p className="hint-text">Party templates are spawned at the area's <code>START</code> waypoint. The first member is controlled by the player; the rest follow and fight automatically.</p>
    </Modal>
  );
}

/* ------------------------------- Manual ------------------------------- */

interface ManualProps { initialTab?: ManualTab; onClose: () => void; }
export type ManualTab = 'overview' | 'scripting' | 'formats' | 'controls';

const API_GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: 'Object queries & constants',
    items: [
      ['OBJECT_SELF', 'The object running the current event script.'],
      ['OBJECT_INVALID', 'Invalid object handle. Missing lookups return this.'],
      ['TRUE / FALSE', '1 / 0.'],
      ['OBJECT_TYPE_CREATURE · _PLACEABLE · _TRIGGER · _WAYPOINT', 'Type constants for CreateObject.'],
      ['Location(x, y, facing)', 'Builds a location value for CreateObject and movement actions.'],
      ['GetFirstPC()', 'Returns the current party leader.'],
      ['GetPartyMember(index)', 'Alive party member by index (leader first).'],
      ['GetObjectByTag(tag, nth)', 'Find a creature or object by tag in the current area. nth defaults to 0.'],
      ['GetName(obj) · GetTag(obj)', 'Display name / tag of an actor or object.'],
      ['GetHP(obj) · GetMaxHP(obj) · GetIsDead(obj)', 'Read current health and life state.'],
      ['GetDistanceBetween(a, b) · GetDistanceToObject(obj)', 'Distance in tiles.'],
      ['GetEventObject() · GetEnteringObject() · GetExitingObject() · GetEventType()', 'Information about the event that triggered this script.'],
    ],
  },
  {
    title: 'Variables',
    items: [
      ['GetLocalInt(obj, key, default) · SetLocalInt(obj, key, value)', 'Per-object integer (also Float / String variants).'],
      ['GetGlobalInt(key, default) · SetGlobalInt(key, value)', 'Module-wide persistent values (also Float / String variants).'],
      ['AddJournalEntry(quest, text, xp) · SetQuestStage(quest, text, xp)', 'Update the journal. xp is optional and awarded once per call.'],
      ['CompleteQuest(quest, xp)', 'Marks a quest complete and optionally awards XP.'],
    ],
  },
  {
    title: 'Action queue (runs on OBJECT_SELF)',
    items: [
      ['ActionMoveToLocation(loc, run) · ActionMoveToObject(obj, run)', 'Walk to a location or object.'],
      ['ActionAttack(target)', 'Chase and attack a target on cooldown.'],
      ['ActionStartConversation(target, dialogueResRef)', 'Open a conversation owned by OBJECT_SELF.'],
      ['ActionWait(seconds)', 'Pause this creature\'s action queue.'],
      ['ActionSpeakString(text, seconds)', 'Show a speech bubble. On a non-creature object it appears immediately.'],
      ['ClearActions()', 'Empty the action queue and stop moving.'],
    ],
  },
  {
    title: 'World, feedback & endings',
    items: [
      ['SpeakString(text, seconds) · ShowMessage(text) · SendMessageToPC(pc, text)', 'Speech bubble, toast + log, or toast + log (same as ShowMessage).'],
      ['Print(text)', 'Writes only to the combat / script log.'],
      ['GiveXP(amount) · GiveGold(amount) · TakeGold(amount) · GiveMedpac(count)', 'Rewards and party inventory.'],
      ['AdjustHP(obj, delta) · HealParty(amount) · DestroyObject(obj)', 'Health changes and removal. Negative AdjustHP can kill.'],
      ['CreateObject(type, blueprintId, Location(x, y), runScripts)', 'Spawns a creature, placeable, trigger or waypoint from a template.'],
      ['JumpToArea(areaId, waypointTag)', 'Moves the party to a waypoint in another area (runs OnExit / OnEnter).'],
      ['ShowEndScreen(title, text) · EndGame(title, text)', 'Shows the victory screen with final stats and stops the simulation.'],
    ],
  },
  {
    title: 'Data tables & utilities',
    items: [
      ['Get2DARowCount(tableId)', 'Number of data rows in a 2DA resource.'],
      ['Get2DAString(tableId, column, rowId)', 'Cell value as a string. Column lookup is case-insensitive.'],
      ['ToString(value) · IntToString(value) · Random(min, max)', 'Conversions and an inclusive random integer.'],
    ],
  },
];

export function ManualModal({ initialTab = 'overview', onClose }: ManualProps) {
  const [tab, setTab] = useState<ManualTab>(initialTab);
  const tabs: { id: ManualTab; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: 'Overview', icon: <Info size={15} /> },
    { id: 'scripting', label: 'Scripting', icon: <Terminal size={15} /> },
    { id: 'formats', label: 'Data & Formats', icon: <Boxes size={15} /> },
    { id: 'controls', label: 'Controls', icon: <Gamepad2 size={15} /> },
  ];
  return (
    <Modal title="Field Manual" subtitle="How the engine is put together, what scripts can do, and how to playtest." icon={<BookOpen size={20} />} onClose={onClose} size="xl" className="manual-modal">
      <div className="manual-tabs">
        {tabs.map(t => <button key={t.id} className={`manual-tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>{t.icon}{t.label}</button>)}
      </div>
      <div className="manual-content">
        {tab === 'overview' && (
          <div className="manual-grid">
            <section>
              <h3>An Odyssey-style toolkit</h3>
              <p>This is an original, self-contained implementation inspired by the structure of BioWare's Odyssey/Aurora engine lineage (Neverwinter Nights, Star Wars: Knights of the Old Republic). No BioWare code, assets or trademarks are included.</p>
              <p>It follows the same authoring model: a <strong>module</strong> is a package of resources; each <strong>area</strong> has a tile layout and placed <strong>instances</strong>; instances point at reusable <strong>templates</strong> (blueprints); <strong>scripts</strong> are attached to template and area events; <strong>conversations</strong> are node graphs with scripts and conditions; <strong>2DA</strong> tables hold designer data.</p>
            </section>
            <section>
              <h3>Layers</h3>
              <ul className="tick-list">
                <li><strong>Module</strong> — areas, party roster, resource database, OnStart / OnHeartbeat scripts.</li>
                <li><strong>Area</strong> — tile grid with elevation and solid blocks, ambient lighting, placed objects, OnEnter / OnExit / OnHeartbeat.</li>
                <li><strong>Templates</strong> — creatures, placeables, triggers and waypoints. Editing a template updates every copy.</li>
                <li><strong>Event scripts</strong> — expressed in OdysseyScript, an NWScript-like interpreted language.</li>
                <li><strong>Runtime</strong> — party, action queues, A* pathfinding, d20-style combat, dialogue, triggers, journal, saves.</li>
                <li><strong>3D stage</strong> — a WebGL renderer draws every area as a 3D world: terrain blocks, animated water, lights, props and animated character models, with an orbit camera in the toolset and playtest.</li>
              </ul>
            </section>
            <section>
              <h3>Author → Playtest loop</h3>
              <ol className="step-list">
                <li>Choose an area in the <strong>Library</strong> tab, or create a new one.</li>
                <li>Use <strong>Build</strong> tools to paint tiles, raise terrain and mark solid blocks.</li>
                <li>Pick a template from the object palette and click the map to place it. Use Select to drag things around.</li>
                <li>Edit tags, stats and event scripts in the Inspector; write code in the bottom Scripts panel and press <em>Test Run</em>.</li>
                <li>Press <strong>Playtest</strong>. Changes save automatically to local storage; export JSON to keep a backup.</li>
              </ol>
            </section>
            <section>
              <h3>What is simulated</h3>
              <p>Click-to-move party control with followers, real-time-with-pause d20 combat, medpacs, hostile AI, cleave-free simple attacks with crits, loot chests, local and global variables, area transitions through waypoints, triggers, condition-gated dialogue choices, journal stages, XP, victory and defeat screens, and three save slots plus a quick save.</p>
              <p className="muted">Saves live in this browser only. Exporting a module does not include save files.</p>
            </section>
          </div>
        )}
        {tab === 'scripting' && (
          <div className="manual-scripting">
            <section>
              <h3>OdysseyScript in one minute</h3>
              <p>Scripts are C-like. An event script needs <code>void main()</code>. A dialogue condition needs <code>int StartingConditional()</code> and should return a truthy value. Declare variables with <code>int</code>, <code>float</code>, <code>string</code>, <code>object</code> or <code>location</code>.</p>
              <pre className="code-sample">{`void main()
{
    // Runs when the event fires. OBJECT_SELF is the owner of the event.
    if (GetGlobalInt("quest_accepted", 0) == 0)
    {
        SetGlobalInt("quest_accepted", 1);
        ActionSpeakString("The Vault Gate lies east of the plaza.", 3.0);
        SendMessageToPC(GetFirstPC(), "Quest updated.");
    }

    int total = 0;
    for (int i = 0; i < 3; i++)
    {
        total += Get2DARowCount("loot");
    }
    Print("Loot rows checked: " + ToString(total));
}

int StartingConditional()
{
    return GetGlobalInt("quest_accepted", 0) == 0;
}`}</pre>
            </section>
            <section>
              <h3>Supported syntax</h3>
              <div className="tag-row">
                <span className="tag">int / float / string / object / location</span><span className="tag">functions with parameters</span><span className="tag">if / else if / else</span>
                <span className="tag">while · for</span><span className="tag">break · continue · return</span><span className="tag">= += -= *= /= %=</span>
                <span className="tag">++ · --</span><span className="tag">+ - * / %</span><span className="tag">== != &lt; &lt;= &gt; &gt;=</span>
                <span className="tag">&& · || · !</span><span className="tag">// and /* */ comments</span><span className="tag">string concatenation with +</span>
              </div>
              <p className="muted">Current limits: no arrays, switch, default parameters, closures, #include or user-defined global variables. Use local/global variables for persistence. Scripts have a step budget so an infinite loop stops with an error instead of freezing play.</p>
            </section>
            <section>
              <h3>Event hooks</h3>
              <div className="api-table">
                {[
                  ['Module', 'OnStart, OnHeartbeat (3s)'],
                  ['Area', 'OnEnter, OnExit, OnHeartbeat (3s)'],
                  ['Creature template', 'OnClick, OnDeath, OnDamaged, OnHeartbeat, OnSpawn'],
                  ['Placeable template', 'OnClick (when Usable is on)'],
                  ['Trigger template', 'OnEnter, OnExit; optional area transition with destination waypoint'],
                ].map(([a, b]) => <div key={a} className="api-row"><strong>{a}</strong><span>{b}</span></div>)}
              </div>
              <p className="muted">Area scripts run with OBJECT_SELF = the area and the entering/leaving party leader as the event object. OnDeath receives the killer when there is one.</p>
            </section>
            {API_GROUPS.map(g => (
              <section key={g.title}>
                <h3>{g.title}</h3>
                <div className="api-table">
                  {g.items.map(([k, v]) => <div key={k} className="api-row"><code>{k}</code><span>{v}</span></div>)}
                </div>
              </section>
            ))}
          </div>
        )}
        {tab === 'formats' && (
          <div className="manual-grid">
            <section>
              <h3>Module file (.odyssey.json)</h3>
              <p>A single JSON document containing every area and resource. Header fields: <code>format: "odyssey-module"</code>, <code>version: 1</code>, module metadata, <code>startAreaId</code>, <code>party</code>, <code>areas</code>, <code>blueprints</code>, <code>scripts</code>, <code>dialogues</code>, <code>tables</code> and <code>scriptsModule</code>. Export from the header, import from the Module Library.</p>
              <p>Areas store a flat row-major tile array (width × height) with <code>k</code> (tile kind), <code>h</code> (0–4 elevation) and optional <code>solid</code>. Instances store kind, blueprintId, tag and grid coordinates.</p>
            </section>
            <section>
              <h3>2DA V2.0 tables</h3>
              <p>The first line is <code>2DA V2.0</code>, then a column header row and rows that start with a numeric ID. End with <code>****</code>. Cells with spaces must be quoted. The first column is always <code>ID</code>.</p>
              <pre className="code-sample">{`2DA V2.0

ID Name Role HP
0 Kaelen_Voss Sentinel 52
1 Mira_Vance "Scout Captain" 36
****`}</pre>
              <p>Read tables from script using <code>Get2DAString("creatures", "Name", 0)</code> and <code>Get2DARowCount("creatures")</code>. The Tables editor validates on every keystroke and can reformat the table.</p>
            </section>
            <section>
              <h3>Templates and instances</h3>
              <p>Instances are lightweight: kind, blueprint reference, unique tag and position. Stats, appearance, conversation and scripts live on the template. That is why editing a template in the Inspector changes all placed copies, while the tag belongs to the instance.</p>
              <p>Triggers are defined in tile space: a circle radius or a rectangle width/height centred on the trigger position. One-shot triggers disable themselves after firing. An area transition fires after the OnEnter script unless that script already moved the party.</p>
            </section>
            <section>
              <h3>Save files</h3>
              <p>Playtest saves are snapshots of the runtime: party and creature state, every initialized area, local/global variables, module variables, journal, gold, medpacs, XP, log, RNG-independent timers and the action queues. They are stored under <code>odyssey.saves.v1.&lt;moduleId&gt;</code> in local storage. Loading restores the area you saved in.</p>
              <p className="muted">Because saves store runtime data, changing a module later does not retroactively change creatures in an old save unless you start a new game or jump to an unvisited area.</p>
            </section>
          </div>
        )}
        {tab === 'controls' && (
          <div className="manual-grid">
            <section>
              <h3>Toolset</h3>
              <div className="key-table">
                {[
                  ['Left click', 'Select an object / trigger, or use the active tool'],
                  ['Left drag on object', 'Move instance to another valid tile'],
                  ['Left drag on empty ground', 'Pan the camera (Select tool)'],
                  ['Middle drag', 'Pan the camera in any build tool'],
                  ['Right drag', 'Orbit and tilt the camera (right click resets a tile while painting)'],
                  ['Mouse wheel', 'Zoom in / out'],
                  ['Orbit / Fit buttons', 'Rotate the camera left or right; Fit resets the view'],
                  ['Esc', 'Cancel placement or close a dialog'],
                  ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo module edits'],
                  ['Delete', 'Delete selected instance'],
                  ['Ctrl+S', 'Save now (autosave is always on)'],
                ].map(([k, v]) => <div className="key-row" key={k}><kbd>{k}</kbd><span>{v}</span></div>)}
              </div>
            </section>
            <section>
              <h3>Playtest</h3>
              <div className="key-table">
                {[
                  ['Left click ground', 'Move the party leader; companions follow'],
                  ['Left click enemy', 'Order the party to attack'],
                  ['Left click NPC / usable object', 'Walk over and interact or talk'],
                  ['Left drag', 'Orbit and tilt the camera around the party'],
                  ['Right / middle drag', 'Pan the free camera'],
                  ['Mouse wheel', 'Zoom in / out'],
                  ['Space', 'Pause / resume real-time combat'],
                  ['H', 'Use a medpac on the selected party member'],
                  ['1 – 4', 'Select a party member'],
                  ['J', 'Open the journal'],
                  ['F5 / F9', 'Quick save / quick load'],
                  ['C', 'Re-center the camera on the party'],
                  ['Esc', 'Pause menu (save, load, journal, exit)'],
                ].map(([k, v]) => <div className="key-row" key={k}><kbd>{k}</kbd><span>{v}</span></div>)}
              </div>
            </section>
            <section>
              <h3>Combat rules</h3>
              <p>Attacks use a d20 roll plus the attacker's Attack bonus against the target's Defense. A natural 20 always hits and adds a second damage roll; a natural 1 always misses. Attacks take about 2.1 seconds. Melee attackers close to their range first; ranged attackers fire bolts from up to their listed range.</p>
              <p>Hostile creatures aggro when a party member enters their aggro radius (or when attacked). Companions auto-attack the party's current target. Moving by clicking the ground disengages the party. If the leader falls, the next living companion takes over. When everyone is down, the defeat screen appears.</p>
            </section>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function exportModuleFile(module: ModuleData, onClick?: () => void): void {
  // Lazy import avoids a circular dependency at module load.
  void import('../engine/storage').then(({ downloadText }) => {
    downloadText(`${slug(module.name, 'module')}.odyssey.json`, JSON.stringify(module, null, 2));
    onClick?.();
  });
}
