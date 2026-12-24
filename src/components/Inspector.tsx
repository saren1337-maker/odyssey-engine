import { Box, Map as MapIcon, MessageSquare, Radar, Trash2, UserRound, X } from 'lucide-react';
import type { AreaDef, Blueprint, CreatureBlueprint, EntityKind, InstanceDef, ModuleData, PlaceableKind, TriggerBlueprint, WaypointBlueprint } from '../engine/types';
import { STYLE_LABELS, TILE_LABEL, slug } from '../engine/helpers';

interface Props {
  module: ModuleData; area: AreaDef;
  selected: InstanceDef | null;
  updateModule: (fn: (draft: ModuleData) => void) => void;
  onSelectInstance: (id: string | null) => void;
}

const STYLES = Object.keys(STYLE_LABELS) as CreatureBlueprint['look']['style'][];
const PLACEABLE_KINDS: PlaceableKind[] = ['crate', 'chest', 'brazier', 'crystal', 'terminal', 'beacon_core', 'pillar', 'banner', 'gate'];
const PLACEABLE_LABEL: Record<PlaceableKind, string> = {
  crate: 'Cargo Crate', chest: 'Chest', brazier: 'Brazier', crystal: 'Crystal Cluster', terminal: 'Console / Terminal',
  beacon_core: 'Beacon Core', pillar: 'Stone Pillar', banner: 'Banner', gate: 'Rune Gate',
};

export function Inspector({ module, area, selected, updateModule, onSelectInstance }: Props) {
  const bp = selected ? module.blueprints.find(b => b.id === selected.blueprintId) ?? null : null;

  const patchBp = (fn: (b: Blueprint) => void) => {
    if (!bp) return;
    updateModule(d => { const b = d.blueprints.find(x => x.id === bp.id); if (b) fn(b); });
  };
  const patchInstance = (fn: (i: InstanceDef) => void) => {
    if (!selected) return;
    updateModule(d => { const a = d.areas.find(x => x.id === area.id); const i = a?.instances.find(x => x.id === selected.id); if (i) fn(i); });
  };
  const patchArea = (fn: (a: AreaDef) => void) => {
    updateModule(d => { const a = d.areas.find(x => x.id === area.id); if (a) fn(a); });
  };

  if (!selected) {
    return (
      <aside className="inspector">
        <InspectorHead icon={<MapIcon size={17} />} title={area.name} subtitle="Area properties" />
        <div className="insp-scroll">
          <div className="insp-section">
            <div className="insp-title">Area</div>
            <Field label="Name"><input className="input" value={area.name} onChange={e => patchArea(a => { a.name = e.target.value; })} /></Field>
            <Field label="Description"><textarea className="input textarea" rows={3} value={area.description} onChange={e => patchArea(a => { a.description = e.target.value; })} /></Field>
            <div className="row2">
              <Field label="Ambient light">
                <select className="select" value={area.ambient} onChange={e => patchArea(a => { a.ambient = e.target.value as AreaDef['ambient']; })}>
                  <option value="day">Day — bright</option><option value="dusk">Dusk — violet / warm</option><option value="night">Night — deep blue</option><option value="interior">Interior — dark + lights</option>
                </select>
              </Field>
              <Field label="Grid size"><div className="readout">{area.width} × {area.height} tiles</div></Field>
            </div>
          </div>
          <div className="insp-section">
            <div className="insp-title">Area event scripts</div>
            <ScriptField label="OnEnter" hint="Party leader enters the area" module={module} value={area.scripts.onEnter ?? null} onChange={v => patchArea(a => { a.scripts.onEnter = v; })} />
            <ScriptField label="OnExit" hint="Party leaves through a transition" module={module} value={area.scripts.onExit ?? null} onChange={v => patchArea(a => { a.scripts.onExit = v; })} />
            <ScriptField label="OnHeartbeat" hint="Every 3 seconds while inside" module={module} value={area.scripts.onHeartbeat ?? null} onChange={v => patchArea(a => { a.scripts.onHeartbeat = v; })} />
          </div>
          <div className="insp-section">
            <div className="insp-title">In this area</div>
            <div className="stat-grid">
              <div><strong>{area.instances.filter(i => i.kind === 'creature').length}</strong><span>creatures</span></div>
              <div><strong>{area.instances.filter(i => i.kind === 'placeable').length}</strong><span>placeables</span></div>
              <div><strong>{area.instances.filter(i => i.kind === 'trigger').length}</strong><span>triggers</span></div>
              <div><strong>{area.instances.filter(i => i.kind === 'waypoint').length}</strong><span>waypoints</span></div>
            </div>
            <p className="hint-text">Click an object on the map to inspect it. Its template settings are shared with every placed copy.</p>
          </div>
        </div>
      </aside>
    );
  }

  const kind = selected.kind;
  const headerTitle = bp ? bp.name : selected.tag;
  const headerSub = `${kind[0].toUpperCase() + kind.slice(1)} instance${bp ? ` · template ${bp.id}` : ' · MISSING TEMPLATE'}`;

  const deleteInstance = () => {
    if (!window.confirm(`Remove "${selected.tag}" from ${area.name}? The template will be kept.`)) return;
    const id = selected.id;
    updateModule(d => {
      const a = d.areas.find(x => x.id === area.id); if (!a) return;
      const idx = a.instances.findIndex(i => i.id === id); if (idx >= 0) a.instances.splice(idx, 1);
    });
    onSelectInstance(null);
  };

  return (
    <aside className="inspector">
      <InspectorHead icon={kind === 'creature' ? <UserRound size={17} /> : kind === 'placeable' ? <Box size={17} /> : kind === 'trigger' ? <Radar size={17} /> : <MapIcon size={17} />}
        title={headerTitle} subtitle={headerSub} onClose={() => onSelectInstance(null)} />
      <div className="insp-scroll">
        <div className="insp-section">
          <div className="insp-title">Instance <em>only this placed copy</em></div>
          <Field label="Tag" hint="Used by GetObjectByTag and triggers"><input className="input mono" value={selected.tag} onChange={e => patchInstance(i => { i.tag = e.target.value.replace(/\s+/g, '_'); })} /></Field>
          <div className="row2">
            <Field label="Position"><div className="readout">{selected.x.toFixed(1)} , {selected.y.toFixed(1)}</div></Field>
            <Field label="Instance ID"><div className="readout mono">{selected.id}</div></Field>
          </div>
          <button className="btn btn-danger btn-block" onClick={deleteInstance}><Trash2 size={14} /> Delete instance</button>
        </div>

        {bp && bp.kind === 'creature' && <CreatureTemplate bp={bp} module={module} patch={fn => patchBp(b => { if (b.kind === 'creature') fn(b); })} />}
        {bp && bp.kind === 'placeable' && <PlaceableTemplate bp={bp} module={module} patch={fn => patchBp(b => { if (b.kind === 'placeable') fn(b); })} />}
        {bp && bp.kind === 'trigger' && <TriggerTemplate bp={bp} module={module} area={area} patch={fn => patchBp(b => { if (b.kind === 'trigger') fn(b); })} />}
        {bp && bp.kind === 'waypoint' && <WaypointTemplate bp={bp} module={module} patch={fn => patchBp(b => { if (b.kind === 'waypoint') fn(b); })} />}
        {!bp && <div className="notice-line warn">This instance points at a template that no longer exists. Delete it or pick a valid one.</div>}
      </div>
    </aside>
  );
}

function InspectorHead({ icon, title, subtitle, onClose }: { icon: React.ReactNode; title: string; subtitle: string; onClose?: () => void }) {
  return (
    <div className="insp-head">
      <div className="insp-head-icon">{icon}</div>
      <div className="insp-head-text"><h3>{title}</h3><p>{subtitle}</p></div>
      {onClose && <button className="icon-btn" onClick={onClose} title="Deselect"><X size={16} /></button>}
    </div>
  );
}

function Field({ label, hint, children, span }: { label: string; hint?: string; children: React.ReactNode; span?: boolean }) {
  return <label className={`field ${span ? 'field-span' : ''}`} title={hint}><span>{label}</span>{children}</label>;
}

function ScriptField({ label, hint, module, value, onChange }: { label: string; hint?: string; module: ModuleData; value: string | null; onChange: (v: string | null) => void }) {
  const exists = !value || module.scripts.some(s => s.id === value);
  return (
    <Field label={label} hint={hint}>
      <select className="select" value={value ?? ''} onChange={e => onChange(e.target.value || null)}>
        <option value="">(none)</option>
        {!exists && <option value={value ?? ''}>{value} — missing</option>}
        {module.scripts.map(s => <option key={s.id} value={s.id}>{s.id}.nss</option>)}
      </select>
    </Field>
  );
}

function Num({ value, onChange, step = 1, min, max }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number }) {
  return <input className="input" type="number" value={Number.isFinite(value) ? value : 0} step={step} min={min} max={max}
    onChange={e => { let n = e.target.value === '' ? 0 : Number(e.target.value); if (!Number.isFinite(n)) n = 0; if (min !== undefined) n = Math.max(min, n); if (max !== undefined) n = Math.min(max, n); onChange(n); }} />;
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="check-row"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} /><span>{label}</span></label>;
}

/* ----------------------------- creature ------------------------------ */

function CreatureTemplate({ bp, module, patch }: { bp: CreatureBlueprint; module: ModuleData; patch: (fn: (b: CreatureBlueprint) => void) => void }) {
  return (
    <>
      <div className="insp-section">
        <div className="insp-title">Template <em>applies to every copy</em></div>
        <div className="row2">
          <Field label="Name"><input className="input" value={bp.name} onChange={e => patch(b => { b.name = e.target.value; })} /></Field>
          <Field label="Role"><input className="input" value={bp.role} onChange={e => patch(b => { b.role = e.target.value; })} /></Field>
        </div>
        <Field label="Appearance style">
          <select className="select" value={bp.look.style} onChange={e => patch(b => { b.look.style = e.target.value as CreatureBlueprint['look']['style']; })}>
            {STYLES.map(s => <option key={s} value={s}>{STYLE_LABELS[s]}</option>)}
          </select>
        </Field>
        <div className="row3 color-row">
          <ColorField label="Primary" value={bp.look.primary} onChange={v => patch(b => { b.look.primary = v; })} />
          <ColorField label="Secondary" value={bp.look.secondary} onChange={v => patch(b => { b.look.secondary = v; })} />
          <ColorField label="Accent" value={bp.look.accent} onChange={v => patch(b => { b.look.accent = v; })} />
        </div>
        <Field label={`Scale · ${bp.scale.toFixed(2)}×`}>
          <input className="range" type="range" min={0.7} max={1.8} step={0.02} value={bp.scale} onChange={e => patch(b => { b.scale = Number(e.target.value); })} />
        </Field>
      </div>

      <div className="insp-section">
        <div className="insp-title">Behavior</div>
        <div className="row2">
          <Field label="Faction">
            <select className="select" value={bp.faction} onChange={e => patch(b => { b.faction = e.target.value as CreatureBlueprint['faction']; })}>
              <option value="party">party</option><option value="friendly">friendly</option><option value="neutral">neutral</option><option value="hostile">hostile</option>
            </select>
          </Field>
          <Field label="AI">
            <select className="select" value={bp.ai} onChange={e => patch(b => { b.ai = e.target.value as CreatureBlueprint['ai']; })}>
              <option value="passive">Passive — never starts a fight</option><option value="defend">Defend — fights when provoked</option><option value="aggressive">Aggressive — attacks on sight</option>
            </select>
          </Field>
        </div>
        {bp.ai !== 'passive' && <Field label="Aggro radius (tiles)"><Num value={bp.aggroRadius} step={0.5} min={0} max={20} onChange={v => patch(b => { b.aggroRadius = v; })} /></Field>}
        <div className="row2">
          <Check label="Ranged attack" checked={bp.ranged} onChange={v => patch(b => { b.ranged = v; })} />
          <Check label="Show quest marker (◆)" checked={bp.questMarker} onChange={v => patch(b => { b.questMarker = v; })} />
        </div>
        <Field label="Conversation" hint="Used when OnClick has no script">
          <select className="select" value={bp.dialogue ?? ''} onChange={e => patch(b => { b.dialogue = e.target.value || null; })}>
            <option value="">(none)</option>
            {bp.dialogue && !module.dialogues.some(d => d.id === bp.dialogue) && <option value={bp.dialogue}>{bp.dialogue} — missing</option>}
            {module.dialogues.map(d => <option key={d.id} value={d.id}>{d.name} ({d.id})</option>)}
          </select>
        </Field>
      </div>

      <div className="insp-section">
        <div className="insp-title">Combat stats <em>d20-style</em></div>
        <div className="row3">
          <Field label="Max HP"><Num value={bp.hp} min={1} max={9999} onChange={v => patch(b => { b.hp = Math.round(v); })} /></Field>
          <Field label="Attack bonus"><Num value={bp.attackBonus} min={-10} max={99} onChange={v => patch(b => { b.attackBonus = v; })} /></Field>
          <Field label="Defense"><Num value={bp.defense} min={0} max={99} onChange={v => patch(b => { b.defense = v; })} /></Field>
        </div>
        <div className="row3">
          <Field label="Damage min"><Num value={bp.damageMin} min={0} max={999} onChange={v => patch(b => { b.damageMin = Math.round(v); })} /></Field>
          <Field label="Damage max"><Num value={bp.damageMax} min={0} max={999} onChange={v => patch(b => { b.damageMax = Math.round(v); })} /></Field>
          <Field label="XP reward"><Num value={bp.xp} min={0} max={99999} onChange={v => patch(b => { b.xp = Math.round(v); })} /></Field>
        </div>
        <div className="row3">
          <Field label="Range (tiles)"><Num value={bp.attackRange} step={0.1} min={0.5} max={20} onChange={v => patch(b => { b.attackRange = v; })} /></Field>
          <Field label="Speed (tiles/s)"><Num value={bp.speed} step={0.1} min={0.5} max={9} onChange={v => patch(b => { b.speed = v; })} /></Field>
          <Field label="Faction check"><div className="readout">{bp.faction === 'hostile' ? 'attacks party' : bp.faction === 'party' ? 'roster template' : 'non-hostile'}</div></Field>
        </div>
      </div>

      <div className="insp-section">
        <div className="insp-title">Event scripts</div>
        <ScriptField label="OnClick" hint="Runs when the party interacts with this creature" module={module} value={bp.scripts.onClick ?? null} onChange={v => patch(b => { b.scripts.onClick = v; })} />
        <ScriptField label="OnDeath" hint="Runs when this creature dies; the killer is the event object" module={module} value={bp.scripts.onDeath ?? null} onChange={v => patch(b => { b.scripts.onDeath = v; })} />
        <ScriptField label="OnDamaged" hint="Runs after damage is applied" module={module} value={bp.scripts.onDamaged ?? null} onChange={v => patch(b => { b.scripts.onDamaged = v; })} />
        <ScriptField label="OnHeartbeat" hint="Every 3 seconds in combat / exploration" module={module} value={bp.scripts.onHeartbeat ?? null} onChange={v => patch(b => { b.scripts.onHeartbeat = v; })} />
        <ScriptField label="OnSpawn" hint="When created with CreateObject(..., TRUE)" module={module} value={bp.scripts.onSpawn ?? null} onChange={v => patch(b => { b.scripts.onSpawn = v; })} />
      </div>
      <div className="insp-section">
        <div className="insp-title">Description</div>
        <textarea className="input textarea" rows={2} value={bp.description} onChange={e => patch(b => { b.description = e.target.value; })} />
      </div>
    </>
  );
}

/* ----------------------------- placeable ----------------------------- */

function PlaceableTemplate({ bp, module, patch }: { bp: Extract<Blueprint, { kind: 'placeable' }>; module: ModuleData; patch: (fn: (b: Extract<Blueprint, { kind: 'placeable' }>) => void) => void }) {
  return (
    <>
      <div className="insp-section">
        <div className="insp-title">Template <em>applies to every copy</em></div>
        <Field label="Name"><input className="input" value={bp.name} onChange={e => patch(b => { b.name = e.target.value; })} /></Field>
        <Field label="Appearance">
          <select className="select" value={bp.placeableKind} onChange={e => patch(b => { b.placeableKind = e.target.value as PlaceableKind; })}>
            {PLACEABLE_KINDS.map(k => <option key={k} value={k}>{PLACEABLE_LABEL[k]}</option>)}
          </select>
        </Field>
        <div className="row2">
          <Check label="Usable (clickable)" checked={bp.usable} onChange={v => patch(b => { b.usable = v; })} />
          <Check label="Show quest marker (◆)" checked={bp.questMarker} onChange={v => patch(b => { b.questMarker = v; })} />
        </div>
      </div>
      <div className="insp-section">
        <div className="insp-title">Event scripts</div>
        <ScriptField label="OnClick" hint="Runs when a usable placeable is clicked" module={module} value={bp.scripts.onClick ?? null} onChange={v => patch(b => { b.scripts.onClick = v; })} />
        <p className="hint-text">Inside OnClick, <code>OBJECT_SELF</code> is this placeable. Store state with <code>SetLocalInt(OBJECT_SELF, "key", 1)</code>.</p>
      </div>
      <div className="insp-section">
        <div className="insp-title">Description</div>
        <textarea className="input textarea" rows={2} value={bp.description} onChange={e => patch(b => { b.description = e.target.value; })} />
      </div>
    </>
  );
}

/* ------------------------------ trigger ------------------------------ */

function TriggerTemplate({ bp, module, area, patch }: { bp: TriggerBlueprint; module: ModuleData; area: AreaDef; patch: (fn: (b: TriggerBlueprint) => void) => void }) {
  const targetArea = bp.transitionAreaId ? module.areas.find(a => a.id === bp.transitionAreaId) : undefined;
  const waypointTags = targetArea ? targetArea.instances.filter(i => i.kind === 'waypoint').map(i => i.tag) : [];
  return (
    <>
      <div className="insp-section">
        <div className="insp-title">Template <em>applies to every copy</em></div>
        <Field label="Name"><input className="input" value={bp.name} onChange={e => patch(b => { b.name = e.target.value; })} /></Field>
        <div className="row2">
          <Field label="Shape">
            <select className="select" value={bp.shape} onChange={e => patch(b => { b.shape = e.target.value as TriggerBlueprint['shape']; })}>
              <option value="rect">Rectangle</option><option value="circle">Circle</option>
            </select>
          </Field>
          {bp.shape === 'circle'
            ? <Field label="Radius (tiles)"><Num value={bp.radius} step={0.5} min={0.5} max={20} onChange={v => patch(b => { b.radius = v; })} /></Field>
            : <Field label="Width / Height"><div className="inline-nums"><Num value={bp.width} step={0.5} min={1} max={40} onChange={v => patch(b => { b.width = v; })} /><span>×</span><Num value={bp.height} step={0.5} min={1} max={40} onChange={v => patch(b => { b.height = v; })} /></div></Field>}
        </div>
        <Check label="One-shot (fires OnEnter once, then disables)" checked={bp.oneShot} onChange={v => patch(b => { b.oneShot = v; })} />
      </div>
      <div className="insp-section">
        <div className="insp-title">Event scripts</div>
        <ScriptField label="OnEnter" hint="Leader enters the region; entering object is the event object" module={module} value={bp.scripts.onEnter ?? null} onChange={v => patch(b => { b.scripts.onEnter = v; })} />
        <ScriptField label="OnExit" hint="Leader leaves the region" module={module} value={bp.scripts.onExit ?? null} onChange={v => patch(b => { b.scripts.onExit = v; })} />
      </div>
      <div className="insp-section">
        <div className="insp-title">Area transition <em>optional</em></div>
        <Field label="Destination area">
          <select className="select" value={bp.transitionAreaId ?? ''} onChange={e => patch(b => { b.transitionAreaId = e.target.value || null; if (!e.target.value) b.transitionTag = null; })}>
            <option value="">(none — just run scripts)</option>
            {module.areas.map(a => <option key={a.id} value={a.id}>{a.name}{a.id === area.id ? ' (this area)' : ''}</option>)}
          </select>
        </Field>
        {bp.transitionAreaId && (
          <Field label="Destination waypoint tag" hint="Party is placed at this waypoint; if missing, the area's START waypoint is used">
            <input className="input mono" list="wp-tags" value={bp.transitionTag ?? ''} placeholder="START" onChange={e => patch(b => { b.transitionTag = e.target.value || null; })} />
            <datalist id="wp-tags">{waypointTags.map(t => <option key={t} value={t} />)}</datalist>
          </Field>
        )}
        <p className="hint-text">On step-in, OnEnter runs first. If the script calls JumpToArea, the automatic transition is skipped. Otherwise the party moves after the script.</p>
      </div>
      <div className="insp-section">
        <div className="insp-title">Description</div>
        <textarea className="input textarea" rows={2} value={bp.description} onChange={e => patch(b => { b.description = e.target.value; })} />
      </div>
    </>
  );
}

function WaypointTemplate({ bp, patch }: { bp: WaypointBlueprint; module: ModuleData; patch: (fn: (b: WaypointBlueprint) => void) => void }) {
  return (
    <div className="insp-section">
      <div className="insp-title">Template <em>applies to every copy</em></div>
      <Field label="Name"><input className="input" value={bp.name} onChange={e => patch(b => { b.name = e.target.value; })} /></Field>
      <p className="hint-text">Waypoints mark party starts and destinations. The tag <code>START</code> in the starting area is where the party spawns. Use any tag as the second argument of <code>JumpToArea(areaId, tag)</code>.</p>
    </div>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="field color-field">
      <span>{label}</span>
      <div className="color-input"><input type="color" value={value} onChange={e => onChange(e.target.value)} /><code>{value.toUpperCase()}</code></div>
    </label>
  );
}

function ReferenceField({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="field"><span>{label}</span>{children}</div>;
}
void MessageSquare; void TILE_LABEL; void slug; void ReferenceField; void (null as unknown as EntityKind);
