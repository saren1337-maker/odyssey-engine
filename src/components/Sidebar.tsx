import { useMemo, useState } from 'react';
import {
  ArrowDown, ArrowUp, BookOpen, Box, Boxes, FileCode2, FolderOpen, Layers, Map as MapIcon, MapPin,
  MessageSquare, MousePointer2, Paintbrush, Plus, Radar, Sparkles, Square, Table2, Trash2, UserRound, Ban,
} from 'lucide-react';
import type { AreaDef, EntityKind, ModuleData, TileKind } from '../engine/types';
import {
  STYLE_LABELS, TILE_KINDS, TILE_LABEL, TILE_SWATCH, defaultCreatureBlueprint, defaultPlaceableBlueprint,
  defaultTriggerBlueprint, defaultWaypointBlueprint, getBlueprint, getCreatureBlueprint, uniqueResourceId,
} from '../engine/helpers';
import { checkScript } from '../engine/script';

export type Tool = 'select' | 'paint' | 'raise' | 'lower' | 'block' | 'place';
export interface ActiveBlueprint { kind: EntityKind; id: string; }

interface SidebarProps {
  sideTab: 'build' | 'library';
  setSideTab: (t: 'build' | 'library') => void;
  module: ModuleData;
  area: AreaDef;
  currentAreaId: string;
  updateModule: (fn: (draft: ModuleData) => void) => void;
  tool: Tool;
  paintTile: TileKind;
  setPaintTile: (k: TileKind) => void;
  brushHeight: number;
  setBrushHeight: (h: number) => void;
  brushSolid: boolean;
  setBrushSolid: (b: boolean) => void;
  activeBp: ActiveBlueprint | null;
  onSelectTool: (t: 'select' | 'paint' | 'raise' | 'lower' | 'block') => void;
  onPlaceBlueprint: (kind: EntityKind, id: string) => void;
  onOpenArea: (id: string) => void;
  onDeleteArea: (id: string) => void;
  onNewArea: () => void;
  onOpenScript: (id: string) => void;
  onNewScript: () => void;
  onOpenDialogue: (id: string) => void;
  onNewDialogue: () => void;
  onOpenTable: (id: string) => void;
  onNewTable: () => void;
}

const KIND_ICON: Record<EntityKind, typeof Box> = { creature: UserRound, placeable: Box, trigger: Radar, waypoint: MapPin };

export function Sidebar(props: SidebarProps) {
  const { module, area, tool } = props;
  return (
    <aside className="sidebar">
      <div className="side-tabs">
        <button className={`side-tab ${props.sideTab === 'build' ? 'active' : ''}`} onClick={() => props.setSideTab('build')}><Layers size={15} /> Build</button>
        <button className={`side-tab ${props.sideTab === 'library' ? 'active' : ''}`} onClick={() => props.setSideTab('library')}><FolderOpen size={15} /> Library</button>
      </div>
      <div className="sidebar-scroll">
        {props.sideTab === 'build' ? <BuildTab {...props} /> : <LibraryTab {...props} />}
      </div>
      <div className="sidebar-foot">
        <span><i className="status-dot" /> {area.name}</span>
        <span>{module.areas.length} areas · {module.blueprints.length} templates</span>
      </div>
    </aside>
  );
}

/* ------------------------------- Build ------------------------------- */

function BuildTab(props: SidebarProps) {
  const { module, tool, activeBp } = props;
  const creatures = module.blueprints.filter(b => b.kind === 'creature');
  const placeables = module.blueprints.filter(b => b.kind === 'placeable');
  const triggers = module.blueprints.filter(b => b.kind === 'trigger');
  const waypoints = module.blueprints.filter(b => b.kind === 'waypoint');

  const tools: { id: 'select' | 'paint' | 'raise' | 'lower' | 'block'; label: string; icon: React.ReactNode; hint: string }[] = [
    { id: 'select', label: 'Select', icon: <MousePointer2 size={16} />, hint: 'Select, drag and pan' },
    { id: 'paint', label: 'Paint', icon: <Paintbrush size={16} />, hint: 'Paint terrain tiles' },
    { id: 'raise', label: 'Raise', icon: <ArrowUp size={16} />, hint: 'Raise tile elevation' },
    { id: 'lower', label: 'Lower', icon: <ArrowDown size={16} />, hint: 'Lower tile elevation' },
    { id: 'block', label: 'Block', icon: <Ban size={16} />, hint: 'Toggle solid / walk blocked' },
  ];

  const newBlueprint = (kind: EntityKind) => {
    if (kind === 'creature') {
      const id = uniqueResourceId(module.blueprints, 'new_creature');
      const bp = defaultCreatureBlueprint(id, 'New Creature', 'trooper');
      bp.role = 'Custom'; bp.description = 'Custom creature template.'; bp.faction = 'hostile'; bp.ai = 'defend'; bp.hp = 18; bp.attackBonus = 3; bp.defense = 12; bp.xp = 15;
      props.updateModule(d => { d.blueprints.push(bp); });
      props.onPlaceBlueprint('creature', id);
    } else if (kind === 'placeable') {
      const id = uniqueResourceId(module.blueprints, 'new_placeable');
      const bp = defaultPlaceableBlueprint(id, 'New Placeable');
      props.updateModule(d => { d.blueprints.push(bp); });
      props.onPlaceBlueprint('placeable', id);
    } else if (kind === 'trigger') {
      const base = defaultTriggerBlueprint();
      const id = uniqueResourceId(module.blueprints, base.id);
      const bp = { ...base, id, name: 'Trigger Zone ' + (module.blueprints.filter(b => b.kind === 'trigger').length + 1) };
      props.updateModule(d => { d.blueprints.push(bp); });
      props.onPlaceBlueprint('trigger', id);
    } else {
      let id = 'bp_waypoint';
      if (!waypoints.length) {
        props.updateModule(d => { d.blueprints.push(defaultWaypointBlueprint()); });
        id = 'bp_waypoint';
      } else id = waypoints[0].id;
      props.onPlaceBlueprint('waypoint', id);
    }
  };

  const activeBpName = activeBp ? getBlueprint(module, activeBp.id)?.name ?? activeBp.id : null;

  return (
    <>
      <div className="side-section">
        <div className="side-heading"><span>Current Area</span><em>{props.area.width} × {props.area.height}</em></div>
        <div className="area-chip">
          <div className="area-chip-icon"><MapIcon size={17} /></div>
          <div><strong>{props.area.name}</strong><small>{props.area.instances.length} instances · {props.area.ambient}</small></div>
        </div>
      </div>

      <div className="side-section">
        <div className="side-heading"><span>Tools</span><em>click, then use map</em></div>
        <div className="tool-grid">
          {tools.map(t => (
            <button key={t.id} title={t.hint} className={`tool-btn ${tool === t.id ? 'active' : ''}`} onClick={() => props.onSelectTool(t.id)}>
              {t.icon}<span>{t.label}</span>
            </button>
          ))}
        </div>
        {(tool === 'paint' || tool === 'raise' || tool === 'lower' || tool === 'block') && (
          <p className="tool-tip">
            {tool === 'paint' && 'Drag to paint tiles. Right-click a tile to reset it to grass.'}
            {tool === 'raise' && 'Click or drag tiles to raise elevation by one level (max 4).'}
            {tool === 'lower' && 'Click or drag tiles to lower elevation by one level.'}
            {tool === 'block' && 'Click or drag tiles to toggle whether creatures can walk on them.'}
          </p>
        )}
        <div className="brush-panel">
          <div className="brush-row">
            <span className="brush-label">Tile</span>
            <div className="swatch-grid">
              {TILE_KINDS.map(k => (
                <button key={k} title={TILE_LABEL[k]} className={`swatch ${props.paintTile === k ? 'active' : ''}`} style={{ background: TILE_SWATCH[k] }} onClick={() => { props.setPaintTile(k); if (tool !== 'paint') props.onSelectTool('paint'); }} aria-label={TILE_LABEL[k]} />
              ))}
            </div>
          </div>
          <div className="brush-row">
            <span className="brush-label">Height</span>
            <div className="seg-control">
              {[0, 1, 2, 3, 4].map(h => <button key={h} className={props.brushHeight === h ? 'active' : ''} onClick={() => props.setBrushHeight(h)}>{h}</button>)}
            </div>
            <label className="mini-check" title="Make painted tiles solid (blocked for walking)">
              <input type="checkbox" checked={props.brushSolid} onChange={e => props.setBrushSolid(e.target.checked)} /> Solid
            </label>
          </div>
        </div>
      </div>

      {activeBp && (
        <div className="placing-banner">
          <Sparkles size={14} /> Placing <strong>{activeBpName}</strong> — click the map. <kbd>Esc</kbd> to stop.
        </div>
      )}

      <div className="side-section">
        <div className="side-heading"><span>Templates</span><em>pick one, then click the map</em></div>

        <PaletteGroup title="Creatures" icon={<UserRound size={14} />} count={creatures.length} onNew={() => newBlueprint('creature')}>
          {creatures.map(b => b.kind === 'creature' && (
            <button key={b.id} className={`palette-item ${tool === 'place' && activeBp?.id === b.id ? 'active' : ''}`} onClick={() => props.onPlaceBlueprint('creature', b.id)}>
              <span className="palette-avatar" style={{ background: `radial-gradient(circle at 35% 30%, ${b.look.primary}, #0b1218 85%)`, borderColor: b.look.accent }} />
              <span className="palette-text"><strong>{b.name}</strong><small>{STYLE_LABELS[b.look.style] ?? b.look.style} · {b.role} · {b.faction}</small></span>
              {module.party.includes(b.id) && <em className="mini-badge">PARTY</em>}
            </button>
          ))}
        </PaletteGroup>

        <PaletteGroup title="Placeables" icon={<Box size={14} />} count={placeables.length} onNew={() => newBlueprint('placeable')}>
          {placeables.map(b => b.kind === 'placeable' && (
            <button key={b.id} className={`palette-item ${tool === 'place' && activeBp?.id === b.id ? 'active' : ''}`} onClick={() => props.onPlaceBlueprint('placeable', b.id)}>
              <span className="palette-glyph"><Box size={15} /></span>
              <span className="palette-text"><strong>{b.name}</strong><small>{b.placeableKind.replace('_', ' ')}{b.usable ? ' · usable' : ''}</small></span>
            </button>
          ))}
        </PaletteGroup>

        <PaletteGroup title="Triggers" icon={<Radar size={14} />} count={triggers.length} onNew={() => newBlueprint('trigger')}>
          {triggers.map(b => b.kind === 'trigger' && (
            <button key={b.id} className={`palette-item ${tool === 'place' && activeBp?.id === b.id ? 'active' : ''}`} onClick={() => props.onPlaceBlueprint('trigger', b.id)}>
              <span className="palette-glyph teal"><Radar size={15} /></span>
              <span className="palette-text"><strong>{b.name}</strong><small>{b.shape === 'circle' ? `circle r ${b.radius}` : `rect ${b.width}×${b.height}`}{b.transitionAreaId ? ' · area transition' : ''}</small></span>
            </button>
          ))}
        </PaletteGroup>

        <PaletteGroup title="Waypoints" icon={<MapPin size={14} />} count={waypoints.length} onNew={() => newBlueprint('waypoint')}>
          {waypoints.map(b => (
            <button key={b.id} className={`palette-item ${tool === 'place' && activeBp?.id === b.id ? 'active' : ''}`} onClick={() => props.onPlaceBlueprint('waypoint', b.id)}>
              <span className="palette-glyph gold"><MapPin size={15} /></span>
              <span className="palette-text"><strong>{b.name}</strong><small>named marker · START, wp_…</small></span>
            </button>
          ))}
        </PaletteGroup>
      </div>
    </>
  );
}

function PaletteGroup({ title, icon, count, onNew, children }: { title: string; icon: React.ReactNode; count: number; onNew: () => void; children: React.ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="palette-group">
      <div className="palette-head">
        <button className="palette-toggle" onClick={() => setOpen(o => !o)}>{icon}<span>{title}</span><em>{count}</em></button>
        <button className="icon-btn icon-btn-small" title={`New ${title.replace(/s$/, '')} template`} onClick={onNew}><Plus size={14} /></button>
      </div>
      {open && <div className="palette-items">{children}</div>}
    </div>
  );
}

/* ------------------------------ Library ------------------------------ */

function LibraryTab(props: SidebarProps) {
  const { module } = props;
  const scriptErrors = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const s of module.scripts) map[s.id] = !checkScript(s.source).ok;
    return map;
  }, [module.scripts]);

  const delArea = (a: AreaDef) => {
    if (props.module.areas.length <= 1) return;
    if (window.confirm(`Delete area "${a.name}" and all of its placed instances?`)) props.onDeleteArea(a.id);
  };

  return (
    <>
      <div className="side-section">
        <div className="side-heading"><span>Areas</span><button className="side-add" onClick={props.onNewArea}><Plus size={13} /> New Area</button></div>
        <div className="lib-list">
          {module.areas.map(a => (
            <div key={a.id} className={`lib-row ${a.id === props.currentAreaId ? 'active' : ''}`}>
              <button className="lib-main" onClick={() => props.onOpenArea(a.id)}>
                <span className="lib-icon"><MapIcon size={15} /></span>
                <span className="lib-text"><strong>{a.name}</strong><small>{a.width}×{a.height} · {a.instances.length} instances{a.id === module.startAreaId ? ' · start' : ''}</small></span>
              </button>
              <button className="icon-btn icon-btn-small icon-btn-danger" title="Delete area" disabled={module.areas.length <= 1} onClick={() => delArea(a)}><Trash2 size={13} /></button>
            </div>
          ))}
        </div>
      </div>

      <div className="side-section">
        <div className="side-heading"><span>Scripts <em className="count-pill">{module.scripts.length}</em></span><button className="side-add" onClick={props.onNewScript}><Plus size={13} /> New</button></div>
        <div className="lib-list">
          {module.scripts.map(s => (
            <button key={s.id} className="lib-row-button" onClick={() => props.onOpenScript(s.id)} title={s.description || s.id}>
              <span className="lib-icon gold"><FileCode2 size={15} /></span>
              <span className="lib-text"><strong>{s.id}<i>.nss</i></strong>{s.description && <small>{s.description}</small>}</span>
              {scriptErrors[s.id] && <i className="error-dot" title="This script has a compile error" />}
            </button>
          ))}
          {module.scripts.length === 0 && <div className="lib-empty">No scripts yet.</div>}
        </div>
      </div>

      <div className="side-section">
        <div className="side-heading"><span>Conversations <em className="count-pill">{module.dialogues.length}</em></span><button className="side-add" onClick={props.onNewDialogue}><Plus size={13} /> New</button></div>
        <div className="lib-list">
          {module.dialogues.map(d => (
            <button key={d.id} className="lib-row-button" onClick={() => props.onOpenDialogue(d.id)} title={d.description || d.id}>
              <span className="lib-icon"><MessageSquare size={15} /></span>
              <span className="lib-text"><strong>{d.id}<i>.dlg</i></strong><small>{d.name} · {d.nodes.length} nodes</small></span>
            </button>
          ))}
          {module.dialogues.length === 0 && <div className="lib-empty">No conversations yet.</div>}
        </div>
      </div>

      <div className="side-section">
        <div className="side-heading"><span>2DA Tables <em className="count-pill">{module.tables.length}</em></span><button className="side-add" onClick={props.onNewTable}><Plus size={13} /> New</button></div>
        <div className="lib-list">
          {module.tables.map(t => (
            <button key={t.id} className="lib-row-button" onClick={() => props.onOpenTable(t.id)} title={t.description || t.id}>
              <span className="lib-icon violet"><Table2 size={15} /></span>
              <span className="lib-text"><strong>{t.id}<i>.2da</i></strong><small>{t.name}</small></span>
            </button>
          ))}
          {module.tables.length === 0 && <div className="lib-empty">No data tables yet.</div>}
        </div>
      </div>

      <div className="lib-tip">
        <Boxes size={15} />
        <p><strong>Template vs instance.</strong> The Library holds resources. Placed objects live in an area and point at templates. Edit a template in the Inspector to update every placed copy.</p>
      </div>
    </>
  );
}

export function blueprintKindLabel(kind: EntityKind): string {
  return kind === 'creature' ? 'Creature' : kind === 'placeable' ? 'Placeable' : kind === 'trigger' ? 'Trigger' : 'Waypoint';
}

export function creatureOptionLabel(m: ModuleData, id: string): string {
  const bp = getCreatureBlueprint(m, id);
  return bp ? `${bp.name} · ${bp.role}` : id;
}
