import { useEffect, useRef, useState } from 'react';
import {
  BookOpen, ChevronDown, Download, FileCode2, MessageSquarePlus, Play, Redo2, Save, Settings, Table2, Undo2,
} from 'lucide-react';
import type { AreaDef, DialogueDef, EntityKind, InstanceDef, LogEntry, ModuleData, TileKind } from './engine/types';
import {
  cloneModule, createBlankModule, defaultWaypointBlueprint, getBlueprint, makeTiles, mutateModule,
  uniqueResourceId, uid,
} from './engine/helpers';
import { createSampleModule } from './engine/sample';
import { loadIndex, loadModuleLocal, saveModuleLocal, deleteModuleLocal } from './engine/storage';
import { Sidebar, type ActiveBlueprint, type Tool } from './components/Sidebar';
import { ToolsetCanvas } from './components/ToolsetCanvas';
import { Inspector } from './components/Inspector';
import { Dock, type AddLog, type DockTab } from './components/Dock';
import { PlayView } from './components/PlayView';
import {
  ManualModal, ModuleManagerModal, ModuleSettingsModal, exportModuleFile, type ManualTab,
} from './components/ModuleModals';

type ModalKind = null | 'modules' | 'settings' | 'manual';

function loadInitialModules(): ModuleData[] {
  const index = loadIndex();
  const mods = index.map(e => loadModuleLocal(e.id)).filter((m): m is ModuleData => !!m);
  if (mods.length > 0) return mods;
  const sample = createSampleModule();
  saveModuleLocal(sample);
  return [sample];
}

const NEW_SCRIPT_SOURCE = `void main()\n{\n    // OBJECT_SELF is the object that owns this event.\n    // Print("text");  SendMessageToPC(GetFirstPC(), "text");\n    \n}\n`;

export default function App() {
  const initialRef = useRef<ModuleData[] | null>(null);
  if (!initialRef.current) initialRef.current = loadInitialModules();

  const [modules, setModules] = useState<ModuleData[]>(initialRef.current);
  const [currentId, setCurrentId] = useState<string>(initialRef.current[0].id);
  const modulesRef = useRef(modules); modulesRef.current = modules;
  const currentIdRef = useRef(currentId); currentIdRef.current = currentId;
  const [histTick, setHistTick] = useState(0); void histTick;
  const historyRef = useRef<{ past: ModuleData[]; future: ModuleData[] }>({ past: [], future: [] });

  const module = modules.find(m => m.id === currentId) ?? modules[0] as ModuleData | undefined;
  const moduleId = module?.id ?? '';
  const moduleReady = !!module;

  const initModules = modulesRef.current;
  const firstModule = initModules.find(m => m.id === currentId) ?? initModules[0];
  const [currentAreaId, setCurrentAreaId] = useState<string>(firstModule?.startAreaId || firstModule?.areas[0]?.id || '');
  const [mode, setMode] = useState<'toolset' | 'play'>('toolset');
  const [playSession, setPlaySession] = useState(0);
  const [savedState, setSavedState] = useState<'saved' | 'saving' | 'error'>('saved');

  /* toolset state */
  const [sideTab, setSideTab] = useState<'build' | 'library'>('build');
  const [tool, setTool] = useState<Tool>('select');
  const [paintTile, setPaintTile] = useState<TileKind>('stone');
  const [brushHeight, setBrushHeight] = useState(0);
  const [brushSolid, setBrushSolid] = useState(false);
  const [activeBp, setActiveBp] = useState<ActiveBlueprint | null>(null);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(null);
  const [showGrid, setShowGrid] = useState(false);

  /* dock state */
  const [dockTab, setDockTab] = useState<DockTab>('console');
  const [dockOpen, setDockOpen] = useState(true);
  const [dockMax, setDockMax] = useState(false);
  const [activeScriptId, setActiveScriptId] = useState<string | null>(firstModule?.scripts[0]?.id ?? null);
  const [activeDialogueId, setActiveDialogueId] = useState<string | null>(firstModule?.dialogues[0]?.id ?? null);
  const [activeTableId, setActiveTableId] = useState<string | null>(firstModule?.tables[0]?.id ?? null);

  /* modal + log state */
  const [modal, setModal] = useState<ModalKind>(null);
  const [manualTab, setManualTab] = useState<ManualTab>('overview');
  const [logs, setLogs] = useState<LogEntry[]>(() => [{
    id: 'boot', time: Date.now(), kind: 'info', source: 'engine',
    message: 'Odyssey Engine ready. Edits save to this browser automatically. Press Manual for the scripting reference and controls.',
  }]);

  const addLog: AddLog = (kind, message, source) => {
    setLogs(prev => [...prev, { id: uid('log'), time: Date.now(), kind, message, source }].slice(-300));
  };

  const area: AreaDef | undefined = module ? (module.areas.find(a => a.id === currentAreaId) ?? module.areas[0]) : undefined;
  const selected: InstanceDef | null = selectedInstanceId && area ? (area.instances.find(i => i.id === selectedInstanceId) ?? null) : null;

  /* Keep currentAreaId valid after deletes / undo / module switches. */
  useEffect(() => {
    if (!module) return;
    if (!module.areas.some(a => a.id === currentAreaId)) {
      const next = module.areas.find(a => a.id === module.startAreaId) ?? module.areas[0];
      if (next) setCurrentAreaId(next.id);
      setSelectedInstanceId(null);
    }
  }, [module, currentAreaId]);

  /* Autosave to local storage (debounced). */
  useEffect(() => {
    setSavedState('saving');
    const t = window.setTimeout(() => {
      let ok = true;
      for (const m of modulesRef.current) if (!saveModuleLocal(m)) ok = false;
      setSavedState(ok ? 'saved' : 'error');
    }, 320);
    return () => window.clearTimeout(t);
  }, [modules]);

  const saveNow = (announce = false) => {
    let ok = true;
    for (const m of modulesRef.current) if (!saveModuleLocal(m)) ok = false;
    setSavedState(ok ? 'saved' : 'error');
    if (announce) addLog(ok ? 'info' : 'error', ok ? `Saved "${currentIdRef.current}" modules to local storage.` : 'Save failed: browser storage is full.', 'toolset');
  };

  /* ------------------------- history + module edits ------------------------- */
  const pushHistory = () => {
    const m = modulesRef.current.find(x => x.id === currentIdRef.current);
    if (!m) return;
    const past = [...historyRef.current.past, cloneModule(m)].slice(-40);
    historyRef.current = { past, future: [] };
    setHistTick(t => t + 1);
  };
  const updateModule = (fn: (draft: ModuleData) => void, opts?: { history?: boolean }) => {
    const useHist = opts?.history !== false;
    setModules(prev => prev.map(m => {
      if (m.id !== currentIdRef.current) return m;
      if (useHist) {
        const past = [...historyRef.current.past, cloneModule(m)].slice(-40);
        historyRef.current = { past, future: [] };
      }
      return mutateModule(m, fn);
    }));
    if (useHist) setHistTick(t => t + 1);
  };
  const undo = () => {
    const prev = historyRef.current.past.pop();
    if (!prev) return;
    setModules(list => list.map(m => {
      if (m.id !== currentIdRef.current) return m;
      historyRef.current.future.push(cloneModule(m));
      return prev;
    }));
    setHistTick(t => t + 1); setSelectedInstanceId(null);
  };
  const redo = () => {
    const next = historyRef.current.future.pop();
    if (!next) return;
    setModules(list => list.map(m => {
      if (m.id !== currentIdRef.current) return m;
      historyRef.current.past.push(cloneModule(m));
      return next;
    }));
    setHistTick(t => t + 1); setSelectedInstanceId(null);
  };
  const canUndo = historyRef.current.past.length > 0;
  const canRedo = historyRef.current.future.length > 0;

  /* ------------------------- module switching ------------------------- */
  const resetEditorForModule = (m: ModuleData) => {
    setCurrentAreaId(m.startAreaId || m.areas[0]?.id || '');
    setSelectedInstanceId(null); setTool('select'); setActiveBp(null);
    setActiveScriptId(m.scripts[0]?.id ?? null);
    setActiveDialogueId(m.dialogues[0]?.id ?? null);
    setActiveTableId(m.tables[0]?.id ?? null);
    historyRef.current = { past: [], future: [] };
    setHistTick(t => t + 1);
  };

  const openModule = (id: string) => {
    const m = modulesRef.current.find(x => x.id === id);
    if (!m) return;
    if (id === currentIdRef.current) return;
    saveNow();
    setCurrentId(id);
    resetEditorForModule(m);
    addLog('info', `Opened module "${m.name}".`, 'toolset');
  };

  const createNewModule = () => {
    const n = modulesRef.current.filter(m => m.name.startsWith('Untitled Module')).length + 1;
    const blank = createBlankModule(`Untitled Module ${n}`, n);
    saveModuleLocal(blank);
    modulesRef.current = [blank, ...modulesRef.current];
    setModules(prev => [blank, ...prev]);
    setCurrentId(blank.id);
    resetEditorForModule(blank);
    setModal(null);
    setDockTab('console'); setDockOpen(true);
    addLog('info', `Created "${blank.name}". Paint terrain, place templates and press Playtest when ready.`, 'toolset');
  };

  const deleteModule = (id: string) => {
    const target = modulesRef.current.find(m => m.id === id);
    if (!target) return;
    deleteModuleLocal(id);
    let remaining = modulesRef.current.filter(m => m.id !== id);
    if (remaining.length === 0) {
      const blank = createBlankModule('Untitled Module 1', 1);
      saveModuleLocal(blank);
      remaining = [blank];
    }
    setModules(remaining);
    if (id === currentIdRef.current) {
      const next = remaining[0];
      setCurrentId(next.id);
      resetEditorForModule(next);
    }
    addLog('info', `Deleted module "${target.name}" and its local saves.`, 'toolset');
  };

  const restoreSample = () => {
    const existing = modulesRef.current.find(m => m.id === 'mod_silent_beacon');
    if (existing) {
      setCurrentId(existing.id); resetEditorForModule(existing); setModal(null);
      addLog('info', 'The sample module is already in your library. Opened "The Silent Beacon".', 'toolset');
      return;
    }
    const sample = createSampleModule();
    saveModuleLocal(sample);
    setModules(prev => [sample, ...prev.filter(m => m.id !== sample.id)]);
    setCurrentId(sample.id); resetEditorForModule(sample); setModal(null);
    addLog('info', 'Restored the built-in sample module "The Silent Beacon".', 'toolset');
  };

  const importModule = (text: string, filename: string) => {
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { throw new Error('File is not valid JSON.'); }
    if (!raw || typeof raw !== 'object') throw new Error('File does not contain a module object.');
    const obj = raw as Partial<ModuleData>;
    if (obj.format !== 'odyssey-module' || !Array.isArray(obj.areas) || obj.areas.length === 0) throw new Error('Not an Odyssey module file (missing format or areas).');
    if (!Array.isArray(obj.blueprints) || !Array.isArray(obj.scripts) || !Array.isArray(obj.dialogues) || !Array.isArray(obj.tables)) throw new Error('Module is missing one or more resource lists.');
    for (const a of obj.areas) {
      if (!a || typeof a.id !== 'string' || !Array.isArray(a.tiles) || typeof a.width !== 'number' || typeof a.height !== 'number' || a.tiles.length !== a.width * a.height || !Array.isArray(a.instances)) throw new Error('An area in this module is malformed.');
    }
    const imp = structuredClone(obj) as ModuleData;
    const collision = modulesRef.current.some(m => m.id === imp.id);
    if (collision) imp.id = uid('mod');
    imp.name = `${imp.name || filename || 'Imported Module'}${collision ? ' (Imported)' : ''}`;
    imp.format = 'odyssey-module'; imp.version = 1; imp.updatedAt = Date.now();
    imp.author = imp.author ?? ''; imp.description = imp.description ?? '';
    imp.party = Array.isArray(imp.party) ? imp.party : [];
    imp.scriptsModule = imp.scriptsModule ?? { onStart: null, onHeartbeat: null };
    if (!imp.areas.some(a => a.id === imp.startAreaId)) imp.startAreaId = imp.areas[0].id;
    saveModuleLocal(imp);
    setModules(prev => [...prev, imp]);
    addLog('info', `Imported module "${imp.name}" from ${filename}.`, 'toolset');
  };

  const exportCurrent = () => {
    if (!module) return;
    exportModuleFile(module, () => addLog('info', `Exported "${module.name}" as .odyssey.json.`, 'toolset'));
  };

  /* ------------------------------ editors ------------------------------ */
  const openScript = (id: string) => { setActiveScriptId(id); setDockTab('scripts'); setDockOpen(true); setDockMax(true); };
  const openDialogue = (id: string) => { setActiveDialogueId(id); setDockTab('dialogue'); setDockOpen(true); setDockMax(true); };
  const openTable = (id: string) => { setActiveTableId(id); setDockTab('tables'); setDockOpen(true); setDockMax(true); };

  const newScriptFromLibrary = () => {
    if (!module) return;
    const id = uniqueResourceId(module.scripts, 'new_script');
    updateModule(d => { d.scripts.push({ id, description: 'New script', source: NEW_SCRIPT_SOURCE }); });
    openScript(id);
    addLog('info', `Created script ${id}.nss`, 'toolset');
  };
  const newDialogueFromLibrary = () => {
    if (!module) return;
    const id = uniqueResourceId(module.dialogues, 'new_conversation');
    const def: DialogueDef = {
      id, name: 'New Conversation', description: 'New conversation.', startId: 'start',
      nodes: [{ id: 'start', speaker: 'npc', text: 'New conversation. Edit this line in the node form.', script: null, next: null, choices: [{ id: uid('c'), text: 'Goodbye.', next: null, condition: null, script: null }] }],
    };
    updateModule(d => { d.dialogues.push(def); });
    openDialogue(id);
    addLog('info', `Created conversation ${id}.dlg`, 'toolset');
  };
  const newTableFromLibrary = () => {
    if (!module) return;
    const id = uniqueResourceId(module.tables, 'new_table');
    updateModule(d => { d.tables.push({ id, name: 'New Table', description: 'New 2DA table.', text: '2DA V2.0\n\nID Name Value\n0 First 1\n1 Second 2\n****\n' }); });
    openTable(id);
    addLog('info', `Created table ${id}.2da`, 'toolset');
  };

  /* ------------------------------- areas ------------------------------- */
  const openArea = (id: string) => { setCurrentAreaId(id); setSelectedInstanceId(null); setTool('select'); setActiveBp(null); };

  const newArea = () => {
    if (!module) return;
    const id = uniqueResourceId(module.areas, 'area');
    const n = module.areas.length + 1;
    const w = 16, h = 12;
    const tiles = makeTiles(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = tiles[y * w + x];
      const border = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      if (border) { t.k = 'water'; }
      else if (x >= 6 && x <= 9 && y >= 4 && y <= 7) { t.k = 'stone'; }
      else if ((x === 7 || x === 8) && (y === 3 || y === 8)) { t.k = 'stone'; }
    }
    const wpBp = module.blueprints.find(b => b.kind === 'waypoint');
    const wpId = wpBp?.id ?? 'bp_waypoint';
    const wpInst: InstanceDef = { id: uid('in'), kind: 'waypoint', blueprintId: wpId, tag: 'START', x: 8, y: 7 };
    updateModule(d => {
      if (!d.blueprints.some(b => b.kind === 'waypoint')) d.blueprints.push(defaultWaypointBlueprint());
      d.areas.push({
        id, name: `New Area ${n}`, description: 'A fresh area. Paint terrain, then place templates.', width: w, height: h, tiles, ambient: 'day',
        scripts: { onEnter: null, onExit: null, onHeartbeat: null }, instances: [wpInst],
      });
    });
    setCurrentAreaId(id); setSelectedInstanceId(null); setTool('select'); setActiveBp(null); setSideTab('build');
    addLog('info', `Created area "${`New Area ${n}`}" with a START waypoint.`, 'toolset');
  };

  const deleteArea = (areaId: string) => {
    if (!module || module.areas.length <= 1) return;
    const removed = module.areas.find(a => a.id === areaId);
    const remaining = module.areas.filter(a => a.id !== areaId);
    const next = remaining[0];
    updateModule(d => {
      if (d.areas.length <= 1) return;
      d.areas = d.areas.filter(a => a.id !== areaId);
      if (d.startAreaId === areaId) d.startAreaId = next.id;
      for (const b of d.blueprints) if (b.kind === 'trigger' && b.transitionAreaId === areaId) { b.transitionAreaId = null; b.transitionTag = null; }
    });
    if (currentAreaId === areaId) { setCurrentAreaId(next.id); setSelectedInstanceId(null); setTool('select'); setActiveBp(null); }
    addLog('info', `Deleted area "${removed?.name ?? areaId}".`, 'toolset');
  };

  /* ------------------------------ toolset ------------------------------ */
  const selectTool = (t: 'select' | 'paint' | 'raise' | 'lower' | 'block') => { setTool(t); setActiveBp(null); };
  const placeBlueprint = (kind: EntityKind, id: string) => { setActiveBp({ kind, id }); setTool('place'); };
  const exitPlacement = () => { setTool('select'); setActiveBp(null); };
  const openManual = (tab: ManualTab) => { setManualTab(tab); setModal('manual'); };

  const deleteSelectedInstance = () => {
    if (!selected || !area) return;
    const id = selected.id; const name = selected.tag;
    updateModule(d => { const a = d.areas.find(x => x.id === area.id); if (!a) return; const idx = a.instances.findIndex(i => i.id === id); if (idx >= 0) a.instances.splice(idx, 1); });
    setSelectedInstanceId(null);
    addLog('info', `Removed instance "${name}" from ${area.name}.`, 'toolset');
  };

  /* ------------------------------ playtest ------------------------------ */
  const startPlaytest = () => {
    if (!moduleReady) return;
    saveNow();
    setMode('play'); setPlaySession(s => s + 1);
  };
  const handleExitPlay = (runtimeLog: LogEntry[]) => {
    if (runtimeLog.length) {
      const take = runtimeLog.slice(-45).map((l, i) => ({ ...l, id: `play_${Date.now()}_${i}`, source: 'playtest' }));
      setLogs(prev => [...prev, ...take].slice(-300));
    }
    setMode('toolset');
    setDockTab('console'); setDockOpen(true);
    addLog('info', 'Returned from playtest. Module data was not changed by the play session.', 'toolset');
  };

  /* -------------------------- keyboard shortcuts ------------------------ */
  useEffect(() => {
    if (mode !== 'toolset') return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveNow(true); return; }
      if (modal) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); redo(); return; }
      if (typing) return;
      if (e.key === 'Escape') {
        if (tool === 'place' || activeBp) { exitPlacement(); return; }
        if (selectedInstanceId) { setSelectedInstanceId(null); return; }
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedInstanceId) {
        e.preventDefault(); deleteSelectedInstance(); return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, modal, tool, activeBp, selectedInstanceId, currentId, currentAreaId]);

  /* ------------------------------- render ------------------------------- */
  if (!module || !area) {
    return (
      <div className="app-loading">
        <h1>Odyssey Engine</h1>
        <p>No module is open. Restore the sample or create a new module.</p>
        <button className="btn btn-primary" onClick={restoreSample}>Restore Sample Module</button>
      </div>
    );
  }

  if (mode === 'play') {
    return <PlayView key={`${module.id}:${playSession}`} module={module} onExit={handleExitPlay} />;
  }

  return (
    <div className="app toolset-app">
      <header className="app-header">
        <div className="brand" title="Odyssey Engine — an original local game engine and toolset inspired by BioWare's Odyssey/Aurora lineage">
          <BrandMark />
          <div className="brand-text"><div className="brand-name">ODYSSEY</div><div className="brand-sub">LOCAL GAME ENGINE</div></div>
        </div>
        <button className="module-btn" onClick={() => setModal('modules')} title="Open the Module Library">
          <div className="module-btn-text"><span>MODULE</span><strong>{module.name}</strong></div>
          <ChevronDown size={15} />
        </button>
        <div className={`save-state ${savedState}`} title={savedState === 'error' ? 'Browser storage is full or unavailable. Export the module to keep your work.' : 'Changes are saved automatically in this browser'}>
          <i />{savedState === 'saved' ? 'Saved locally' : savedState === 'saving' ? 'Saving…' : 'Save failed'}
        </div>
        <div className="header-spacer" />
        <button className="icon-btn" disabled={!canUndo} onClick={undo} title="Undo (Ctrl+Z)"><Undo2 size={17} /></button>
        <button className="icon-btn" disabled={!canRedo} onClick={redo} title="Redo (Ctrl+Shift+Z)"><Redo2 size={17} /></button>
        <div className="header-divider" />
        <button className="btn btn-ghost btn-small" onClick={() => openManual('overview')} title="Open the Field Manual"><BookOpen size={15} /> <span>Manual</span></button>
        <button className="icon-btn" onClick={() => setModal('settings')} title="Module settings: name, start area, party roster, OnStart"><Settings size={17} /></button>
        <button className="btn btn-ghost btn-small" onClick={exportCurrent} title="Download this module as .odyssey.json"><Download size={15} /> <span>Export</span></button>
        <div className="mode-switch" role="group" aria-label="Mode">
          <span className="mode-current"><Save size={13} /> Toolset</span>
          <button className="playtest-btn" onClick={startPlaytest} title="Run this module in playtest mode"><Play size={15} fill="currentColor" /> Playtest</button>
        </div>
      </header>

      <div className="workspace">
        <Sidebar
          sideTab={sideTab} setSideTab={setSideTab} module={module} area={area} currentAreaId={area.id}
          updateModule={fn => updateModule(fn)} tool={tool} paintTile={paintTile} setPaintTile={setPaintTile}
          brushHeight={brushHeight} setBrushHeight={setBrushHeight} brushSolid={brushSolid} setBrushSolid={setBrushSolid}
          activeBp={activeBp} onSelectTool={selectTool} onPlaceBlueprint={placeBlueprint}
          onOpenArea={openArea} onDeleteArea={deleteArea} onNewArea={newArea}
          onOpenScript={openScript} onNewScript={newScriptFromLibrary}
          onOpenDialogue={openDialogue} onNewDialogue={newDialogueFromLibrary}
          onOpenTable={openTable} onNewTable={newTableFromLibrary}
        />
        <main className="center-col">
          <div className="stage">
            <ToolsetCanvas
              module={module} area={area} tool={tool} paintTile={paintTile} brushHeight={brushHeight} brushSolid={brushSolid}
              activeBp={activeBp} selectedInstanceId={selectedInstanceId} onSelectInstance={setSelectedInstanceId}
              updateModule={updateModule} pushHistory={pushHistory} exitPlacement={exitPlacement}
              showGrid={showGrid} setShowGrid={setShowGrid}
            />
          </div>
          <Dock
            module={module} updateModule={fn => updateModule(fn)} logs={logs} clearLogs={() => setLogs([])} addLog={addLog}
            tab={dockTab} setTab={setDockTab} open={dockOpen} setOpen={setDockOpen} max={dockMax} setMax={setDockMax}
            activeScriptId={activeScriptId} setActiveScriptId={setActiveScriptId}
            activeDialogueId={activeDialogueId} setActiveDialogueId={setActiveDialogueId}
            activeTableId={activeTableId} setActiveTableId={setActiveTableId}
            onOpenManual={openManual}
          />
        </main>
        <Inspector module={module} area={area} selected={selected} updateModule={fn => updateModule(fn)} onSelectInstance={setSelectedInstanceId} />
      </div>

      {modal === 'modules' && (
        <ModuleManagerModal
          modules={modules} currentId={currentId}
          onOpen={openModule} onNew={createNewModule} onDelete={deleteModule}
          onExport={(id) => { const m = modulesRef.current.find(x => x.id === id); if (m) exportModuleFile(m, () => addLog('info', `Exported "${m.name}" as .odyssey.json.`, 'toolset')); }}
          onImport={importModule} onRestoreSample={restoreSample} onClose={() => setModal(null)}
        />
      )}
      {modal === 'settings' && (
        <ModuleSettingsModal module={module} updateModule={fn => updateModule(fn)} onClose={() => setModal(null)} />
      )}
      {modal === 'manual' && (
        <ManualModal key={manualTab} initialTab={manualTab} onClose={() => setModal(null)} />
      )}
    </div>
  );
}

function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 44 44" aria-hidden="true">
      <defs>
        <linearGradient id="bm-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f6d996" /><stop offset="0.5" stopColor="#d6a64e" /><stop offset="1" stopColor="#8b6528" /></linearGradient>
      </defs>
      <circle cx="22" cy="22" r="19" fill="none" stroke="url(#bm-gold)" strokeWidth="1.3" opacity="0.65" />
      <circle cx="22" cy="22" r="14.5" fill="none" stroke="url(#bm-gold)" strokeWidth="0.8" opacity="0.4" strokeDasharray="2 3" />
      <path d="M22 4.5 L39 22 L22 39.5 L5 22 Z" fill="rgba(10,16,24,0.7)" stroke="url(#bm-gold)" strokeWidth="1.8" />
      <path d="M22 9 L34.5 22 L22 35 L9.5 22 Z" fill="none" stroke="url(#bm-gold)" strokeWidth="0.9" opacity="0.7" />
      <circle cx="22" cy="22" r="4.6" fill="url(#bm-gold)" />
      <circle cx="22" cy="22" r="1.6" fill="#0a1118" />
      <path d="M22 13 L22 17 M22 27 L22 31 M13 22 L17 22 M27 22 L31 22" stroke="#e8c075" strokeWidth="1.2" strokeLinecap="round" opacity="0.8" />
    </svg>
  );
}

void getBlueprint;
void (null as unknown as TileKind);
void FileCode2; void MessageSquarePlus; void Table2;
