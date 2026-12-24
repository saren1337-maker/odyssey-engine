import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen, ChevronDown, ChevronUp, FileCode2, Maximize2, MessageSquarePlus, MessagesSquare, Minimize2,
  Play, Plus, Table2, Terminal, Trash2, X,
} from 'lucide-react';
import type { DialogueDef, DialogueNode, LogEntry, ModuleData } from '../engine/types';
import { uniqueResourceId, uid } from '../engine/helpers';
import { checkScript, formatScriptError, parseScript } from '../engine/script';
import { dryRunScript } from '../engine/runtime';
import { stringify2DA, tryParse2DA } from '../engine/twoDA';
import type { ManualTab } from './ModuleModals';
import { CodeEditor } from './CodeEditor';

export type DockTab = 'console' | 'scripts' | 'dialogue' | 'tables';
export type AddLog = (kind: LogEntry['kind'], message: string, source?: string) => void;

interface DockProps {
  module: ModuleData;
  updateModule: (fn: (draft: ModuleData) => void) => void;
  logs: LogEntry[];
  clearLogs: () => void;
  addLog: AddLog;
  tab: DockTab; setTab: (t: DockTab) => void;
  open: boolean; setOpen: (b: boolean) => void;
  max: boolean; setMax: (b: boolean) => void;
  activeScriptId: string | null; setActiveScriptId: (id: string | null) => void;
  activeDialogueId: string | null; setActiveDialogueId: (id: string | null) => void;
  activeTableId: string | null; setActiveTableId: (id: string | null) => void;
  onOpenManual: (tab: ManualTab) => void;
}

const TABS: { id: DockTab; label: string; icon: React.ReactNode }[] = [
  { id: 'console', label: 'Console', icon: <Terminal size={14} /> },
  { id: 'scripts', label: 'Scripts', icon: <FileCode2 size={14} /> },
  { id: 'dialogue', label: 'Conversations', icon: <MessagesSquare size={14} /> },
  { id: 'tables', label: '2DA Tables', icon: <Table2 size={14} /> },
];

export function Dock(props: DockProps) {
  const { module, tab, open, max } = props;
  const switchTab = (t: DockTab) => { if (!open) props.setOpen(true); props.setTab(t); };
  return (
    <section className={`dock ${open ? 'dock-open' : 'dock-closed'} ${max ? 'dock-max' : ''}`}>
      <div className="dock-head">
        <div className="dock-tabs">
          {TABS.map(t => (
            <button key={t.id} className={`dock-tab ${tab === t.id && open ? 'active' : ''}`} onClick={() => switchTab(t.id)}>
              {t.icon}<span>{t.label}</span>
              {t.id === 'scripts' && <em>{module.scripts.length}</em>}
              {t.id === 'dialogue' && <em>{module.dialogues.length}</em>}
              {t.id === 'tables' && <em>{module.tables.length}</em>}
              {t.id === 'console' && props.logs.length > 0 && <i className="log-dot" />}
            </button>
          ))}
        </div>
        <div className="dock-actions">
          <button className="icon-btn icon-btn-small" title={max ? 'Restore dock size' : 'Maximize editor dock'} onClick={() => { if (!open) props.setOpen(true); props.setMax(!max); }}>{max ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
          <button className="icon-btn icon-btn-small" title={open ? 'Collapse dock' : 'Expand dock'} onClick={() => props.setOpen(!open)}>{open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}</button>
        </div>
      </div>
      {open && (
        <div className="dock-body">
          {tab === 'console' && <ConsolePanel logs={props.logs} clearLogs={props.clearLogs} onOpenManual={() => props.onOpenManual('overview')} />}
          {tab === 'scripts' && <ScriptPanel {...props} />}
          {tab === 'dialogue' && <DialoguePanel {...props} />}
          {tab === 'tables' && <TablesPanel {...props} />}
        </div>
      )}
    </section>
  );
}

/* ------------------------------ console ------------------------------ */

function ConsolePanel({ logs, clearLogs, onOpenManual }: { logs: LogEntry[]; clearLogs: () => void; onOpenManual: () => void }) {
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [logs.length]);
  const fmt = (t: number) => new Date(t).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return (
    <div className="console-panel">
      <div className="panel-toolbar">
        <span className="panel-caption"><Terminal size={13} /> Build & script output</span>
        <div className="spacer" />
        <button className="btn btn-small btn-ghost" onClick={onOpenManual}><BookOpen size={13} /> Manual</button>
        <button className="btn btn-small btn-ghost" onClick={clearLogs}>Clear</button>
      </div>
      <div className="console-list">
        {logs.length === 0 && (
          <div className="console-empty">
            <p>No output yet.</p>
            <p>Script compile errors, Test Run output and save messages appear here. Press <strong>Test Run</strong> in the Scripts tab to try a script in a temporary sandbox.</p>
          </div>
        )}
        {logs.map(l => (
          <div key={l.id} className={`console-line log-${l.kind}`}>
            <span className="log-time">{fmt(l.time)}</span>
            <span className="log-kind">{l.kind === 'error' ? 'ERR' : l.kind === 'success' ? 'OK ' : l.kind === 'script' ? 'OUT' : l.kind === 'system' ? 'SYS' : 'INF'}</span>
            {l.source && <span className="log-source">{l.source}</span>}
            <span className="log-msg">{l.message}</span>
          </div>
        ))}
        <div ref={endRef} />
      </div>
    </div>
  );
}

/* ------------------------------ scripts ------------------------------ */

function ScriptPanel(props: DockProps) {
  const { module, updateModule, addLog } = props;
  const script = module.scripts.find(s => s.id === props.activeScriptId) ?? module.scripts[0] ?? null;
  const [output, setOutput] = useState<{ lines: string[]; result: string; ok: boolean } | null>(null);
  useEffect(() => { setOutput(null); }, [script?.id]);
  const status = useMemo(() => (script ? checkScript(script.source) : null), [script?.id, script?.source]);

  const patchSource = (source: string) => {
    if (!script) return;
    const id = script.id;
    updateModule(d => { const s = d.scripts.find(x => x.id === id); if (s) s.source = source; });
  };

  const newScript = () => {
    const id = uniqueResourceId(module.scripts, 'new_script');
    const source = `void main()\n{\n    // OBJECT_SELF is the object that owns this event.\n    // Print("text");  SendMessageToPC(GetFirstPC(), "text");\n    \n}\n`;
    updateModule(d => { d.scripts.push({ id, description: 'New script', source }); });
    props.setActiveScriptId(id); props.setOpen(true);
    addLog('info', `Created script ${id}.nss`, 'toolset');
  };

  const runTest = () => {
    if (!script) return;
    const st = checkScript(script.source);
    if (!st.ok) {
      const msg = `[${script.id}] ${st.line ? `Line ${st.line}: ` : ''}${st.error}`;
      setOutput({ lines: [`ERROR: ${msg}`], result: 'not run', ok: false });
      addLog('error', msg, 'test run');
      return;
    }
    const res = dryRunScript(module, script.id, '@module');
    setOutput({ lines: res.lines, result: res.result, ok: res.ok });
    if (res.lines.length === 0) addLog('script', `Test ran ${script.id}.nss → returned ${res.result} (no log output).`, 'test run');
    else for (const line of res.lines) addLog(line.startsWith('ERROR:') ? 'error' : 'script', line.replace(/^ERROR: /, ''), `test:${script.id}`);
  };

  const deleteScript = () => {
    if (!script) return;
    if (!window.confirm(`Delete script "${script.id}.nss"? Any template or dialogue that still references it will report a missing script during playtest.`)) return;
    const id = script.id;
    const remaining = module.scripts.filter(s => s.id !== id);
    updateModule(d => { const idx = d.scripts.findIndex(s => s.id === id); if (idx >= 0) d.scripts.splice(idx, 1); });
    props.setActiveScriptId(remaining[0]?.id ?? null);
    addLog('info', `Deleted script ${id}.nss`, 'toolset');
  };

  if (!script) {
    return (
      <div className="panel-empty">
        <FileCode2 size={26} />
        <h4>No scripts yet</h4>
        <p>Scripts drive events, conversations, quests and endings. Create one to start scripting.</p>
        <button className="btn btn-primary" onClick={newScript}><Plus size={15} /> New Script</button>
      </div>
    );
  }

  return (
    <div className="script-layout">
      <div className="resource-col">
        <div className="resource-col-head"><span>Scripts</span><button className="icon-btn icon-btn-small" title="New script" onClick={newScript}><Plus size={14} /></button></div>
        <div className="resource-list">
          {module.scripts.map(s => (
            <button key={s.id} className={`resource-item ${s.id === script.id ? 'active' : ''}`} onClick={() => props.setActiveScriptId(s.id)} title={s.description}>
              <FileCode2 size={13} /><span>{s.id}.nss</span>{!checkScript(s.source).ok && <i className="error-dot" />}
            </button>
          ))}
        </div>
      </div>
      <div className="script-main">
        <div className="panel-toolbar">
          <span className="editor-file"><FileCode2 size={14} /><strong>{script.id}</strong><i>.nss</i></span>
          {status && (status.ok
            ? <span className="compile-status ok"><i />Compiled</span>
            : <span className="compile-status err" title={status.error}><i />Line {status.line ?? '?'}: {status.error}</span>)}
          <div className="spacer" />
          <button className="btn btn-small btn-ghost" onClick={() => props.onOpenManual('scripting')} title="Open the scripting reference"><BookOpen size={13} /> API</button>
          <button className="btn btn-small btn-accent" onClick={runTest} title="Run this script against a temporary copy of the current module"><Play size={13} /> Test Run</button>
          <button className="icon-btn icon-btn-small icon-btn-danger" onClick={deleteScript} title="Delete script"><Trash2 size={14} /></button>
        </div>
        <CodeEditor value={script.source} onChange={patchSource} ariaLabel={`Script ${script.id}`} className="flex-fill" />
        <div className={`script-output ${output && !output.ok ? 'has-error' : ''}`}>
          {!output && <span className="out-hint">Test Run executes this script in a fresh sandbox copy of the module. Print / SendMessageToPC output and errors show here and in the Console tab.</span>}
          {output && (
            <>
              <div className="out-head"><span>Test output</span><span className="out-result">return: {output.result}</span></div>
              <div className="out-lines">
                {output.lines.length === 0 && <div className="out-line muted">(no log output)</div>}
                {output.lines.map((l, i) => <div key={i} className={`out-line ${l.startsWith('ERROR:') ? 'err' : ''}`}>{l}</div>)}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ----------------------------- conversations ----------------------------- */

const NODE_W = 178, NODE_H = 58, COL_GAP = 236, ROW_GAP = 76, PAD = 18;

function DialoguePanel(props: DockProps) {
  const { module, updateModule, addLog } = props;
  const dlg = module.dialogues.find(d => d.id === props.activeDialogueId) ?? module.dialogues[0] ?? null;
  const [selNodeId, setSelNodeId] = useState<string | null>(null);
  const graphRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelNodeId(dlg?.startId ?? dlg?.nodes[0]?.id ?? null);
  }, [dlg?.id]);

  const node: DialogueNode | null = dlg ? (dlg.nodes.find(n => n.id === selNodeId) ?? dlg.nodes.find(n => n.id === dlg.startId) ?? dlg.nodes[0] ?? null) : null;

  const layout = useMemo(() => {
    if (!dlg) return null;
    const nodes = dlg.nodes;
    const levels = new Map<string, number>();
    const has = (id: string) => nodes.some(n => n.id === id);
    if (has(dlg.startId)) levels.set(dlg.startId, 0);
    const queue: string[] = has(dlg.startId) ? [dlg.startId] : (nodes[0] ? [nodes[0].id] : []);
    if (queue.length) levels.set(queue[0], 0);
    for (let qi = 0; qi < queue.length; qi++) {
      const n = nodes.find(x => x.id === queue[qi]); if (!n) continue;
      const lv = levels.get(n.id) ?? 0;
      const targets: string[] = [];
      if (n.next) targets.push(n.next);
      for (const c of n.choices) if (c.next) targets.push(c.next);
      for (const t of targets) if (has(t) && !levels.has(t)) { levels.set(t, lv + 1); queue.push(t); }
    }
    let maxLv = 0; levels.forEach(v => { maxLv = Math.max(maxLv, v); });
    const un = nodes.filter(n => !levels.has(n.id));
    if (un.length) { const lv = maxLv + 1; for (const n of un) levels.set(n.id, lv); maxLv = lv; }
    const cols = new Map<number, string[]>();
    for (const n of nodes) { const lv = levels.get(n.id) ?? 0; const arr = cols.get(lv) ?? []; arr.push(n.id); cols.set(lv, arr); }
    const pos = new Map<string, { x: number; y: number }>();
    let maxRow = 0;
    cols.forEach((ids, lv) => ids.forEach((id, i) => { pos.set(id, { x: PAD + lv * COL_GAP, y: PAD + i * ROW_GAP }); maxRow = Math.max(maxRow, i); }));
    const edges: { key: string; from: string; to: string; kind: 'next' | 'choice' }[] = [];
    for (const n of nodes) {
      if (n.next && pos.has(n.next)) edges.push({ key: `${n.id}-n-${n.next}`, from: n.id, to: n.next, kind: 'next' });
      n.choices.forEach((c, i) => { if (c.next && pos.has(c.next)) edges.push({ key: `${n.id}-c-${i}-${c.next}`, from: n.id, to: c.next, kind: 'choice' }); });
    }
    return { pos, edges, width: Math.max(420, PAD * 2 + (maxLv + 1) * COL_GAP - (COL_GAP - NODE_W)), height: Math.max(180, PAD * 2 + (maxRow + 1) * ROW_GAP - (ROW_GAP - NODE_H)) };
  }, [dlg]);

  useEffect(() => {
    if (!node || !graphRef.current) return;
    const el = graphRef.current.querySelector(`[data-node="${CSS.escape(node.id)}"]`) as HTMLElement | null;
    if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [node?.id]);

  const patchDlg = (fn: (d: DialogueDef) => void) => {
    if (!dlg) return; const id = dlg.id;
    updateModule(d => { const x = d.dialogues.find(y => y.id === id); if (x) fn(x); });
  };
  const patchNode = (fn: (n: DialogueNode) => void) => {
    if (!node) return; const nid = node.id;
    patchDlg(d => { const n = d.nodes.find(x => x.id === nid); if (n) fn(n); });
  };

  const newDialogue = () => {
    const id = uniqueResourceId(module.dialogues, 'new_conversation');
    const def: DialogueDef = {
      id, name: 'New Conversation', description: 'New conversation.', startId: 'start',
      nodes: [{ id: 'start', speaker: 'npc', text: 'New conversation. Edit this line in the node form.', script: null, next: null, choices: [{ id: uid('c'), text: 'Goodbye.', next: null, condition: null, script: null }] }],
    };
    updateModule(d => { d.dialogues.push(def); });
    props.setActiveDialogueId(id); setSelNodeId('start'); props.setOpen(true);
    addLog('info', `Created conversation ${id}.dlg`, 'toolset');
  };

  const deleteDialogue = () => {
    if (!dlg) return;
    if (!window.confirm(`Delete conversation "${dlg.id}.dlg"? Creatures that reference it will lose their dialogue.`)) return;
    const id = dlg.id; const remaining = module.dialogues.filter(d => d.id !== id);
    updateModule(d => { const idx = d.dialogues.findIndex(x => x.id === id); if (idx >= 0) d.dialogues.splice(idx, 1); });
    props.setActiveDialogueId(remaining[0]?.id ?? null);
    addLog('info', `Deleted conversation ${id}.dlg`, 'toolset');
  };

  const addNode = () => {
    if (!dlg) return;
    let nid = uid('n'); while (dlg.nodes.some(n => n.id === nid)) nid = uid('n');
    patchDlg(d => { d.nodes.push({ id: nid, speaker: 'npc', text: 'New line.', script: null, next: null, choices: [] }); });
    setSelNodeId(nid);
  };

  const deleteNode = () => {
    if (!dlg || !node) return;
    if (dlg.nodes.length <= 1) { addLog('info', 'A conversation needs at least one node.', 'toolset'); return; }
    if (!window.confirm(`Delete node "${node.id}" and remove links to it?`)) return;
    const nid = node.id;
    let nextSel: string | null = null;
    patchDlg(d => {
      d.nodes = d.nodes.filter(n => n.id !== nid);
      for (const n of d.nodes) {
        if (n.next === nid) n.next = null;
        for (const c of n.choices) if (c.next === nid) c.next = null;
      }
      if (d.startId === nid) d.startId = d.nodes[0]?.id ?? '';
    });
    nextSel = selNodeId === nid ? null : selNodeId;
    setSelNodeId(nextSel);
  };

  if (!dlg) {
    return (
      <div className="panel-empty">
        <MessagesSquare size={26} />
        <h4>No conversations yet</h4>
        <p>Conversations are node graphs: NPC lines with branching player choices, conditions and scripts.</p>
        <button className="btn btn-primary" onClick={newDialogue}><MessageSquarePlus size={15} /> New Conversation</button>
      </div>
    );
  }

  const scriptSelect = (label: string, value: string | null, onChange: (v: string | null) => void) => (
    <label className="field field-compact"><span>{label}</span>
      <select className="select select-xs" value={value ?? ''} onChange={e => onChange(e.target.value || null)}>
        <option value="">(none)</option>
        {value && !module.scripts.some(s => s.id === value) && <option value={value}>{value} — missing</option>}
        {module.scripts.map(s => <option key={s.id} value={s.id}>{s.id}.nss</option>)}
      </select>
    </label>
  );
  const nodeSelect = (label: string, value: string | null, onChange: (v: string | null) => void, allowNone = true) => (
    <label className="field field-compact"><span>{label}</span>
      <select className="select select-xs" value={value ?? ''} onChange={e => onChange(e.target.value || null)}>
        {allowNone && <option value="">(end conversation)</option>}
        {dlg.nodes.map(n => <option key={n.id} value={n.id}>{n.id}{n.id === dlg.startId ? ' · start' : ''} — {n.text.slice(0, 26) || '(empty)'}</option>)}
      </select>
    </label>
  );

  return (
    <div className="dlg-layout">
      <div className="resource-col dlg-res-col">
        <div className="resource-col-head"><span>Conversations</span><button className="icon-btn icon-btn-small" title="New conversation" onClick={newDialogue}><Plus size={14} /></button></div>
        <div className="resource-list">
          {module.dialogues.map(d => (
            <button key={d.id} className={`resource-item ${d.id === dlg.id ? 'active' : ''}`} onClick={() => props.setActiveDialogueId(d.id)} title={d.description}>
              <MessagesSquare size={13} /><span>{d.id}.dlg</span>
            </button>
          ))}
        </div>
      </div>
      <div className="dlg-main">
        <div className="panel-toolbar">
          <span className="editor-file"><MessagesSquare size={14} /><strong>{dlg.name}</strong><i>{dlg.nodes.length} nodes</i></span>
          <button className="btn btn-small btn-ghost" onClick={addNode}><Plus size={13} /> Add Node</button>
          <div className="spacer" />
          <span className="dlg-legend"><i className="lg-npc" />NPC<i className="lg-player" />Player<i className="lg-start" />Start</span>
          <button className="icon-btn icon-btn-small icon-btn-danger" onClick={deleteDialogue} title="Delete conversation"><Trash2 size={14} /></button>
        </div>
        <div className="dlg-body">
          <div className="dlg-graph" ref={graphRef}>
            {layout && (
              <div className="dlg-graph-inner" style={{ width: layout.width, height: layout.height }}>
                <svg className="dlg-edges" width={layout.width} height={layout.height}>
                  {layout.edges.map(e => {
                    const a = layout.pos.get(e.from)!, b = layout.pos.get(e.to)!;
                    const fx = a.x + NODE_W, fy = a.y + NODE_H / 2;
                    const tx = b.x, ty = b.y + NODE_H / 2;
                    let d: string;
                    if (e.from === e.to) d = `M ${fx} ${fy} C ${fx + 46} ${fy - 46}, ${tx - 46} ${ty - 46}, ${tx} ${ty - 8}`;
                    else { const dx = Math.max(36, Math.abs(tx - fx) * 0.45); d = `M ${fx} ${fy} C ${fx + dx} ${fy}, ${tx - dx} ${ty}, ${tx} ${ty}`; }
                    return (
                      <g key={e.key}>
                        <path d={d} fill="none" stroke={e.kind === 'choice' ? 'rgba(226,184,104,0.55)' : 'rgba(120,155,180,0.52)'} strokeWidth={e.kind === 'choice' ? 1.7 : 1.4} strokeDasharray={e.kind === 'choice' ? '5 3' : undefined} />
                        <circle cx={tx} cy={ty} r={2.6} fill={e.kind === 'choice' ? '#e2b868' : '#84a6bb'} />
                      </g>
                    );
                  })}
                </svg>
                {dlg.nodes.map(n => {
                  const p = layout.pos.get(n.id); if (!p) return null;
                  const isSel = node?.id === n.id; const isStart = dlg.startId === n.id;
                  return (
                    <button key={n.id} data-node={n.id} className={`dlg-node speaker-${n.speaker} ${isSel ? 'selected' : ''}`} style={{ left: p.x, top: p.y, width: NODE_W, height: NODE_H }} onClick={() => setSelNodeId(n.id)}>
                      <div className="dlg-node-top"><span className={`speaker-chip ${n.speaker}`}>{n.speaker}</span><code>{n.id}</code>{isStart && <em className="start-chip">START</em>}</div>
                      <div className="dlg-node-text">{n.text || '(empty line)'}</div>
                      {n.choices.length > 0 && <span className="choice-count">{n.choices.length} choice{n.choices.length > 1 ? 's' : ''}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          {node && (
            <div className="dlg-form">
              <div className="dlg-form-head">
                <span className="speaker-chip">{node.id}</span>
                <div className="spacer" />
                <button className="btn btn-tiny btn-ghost" disabled={dlg.startId === node.id} onClick={() => patchDlg(d => { d.startId = node.id; })}>Set as start</button>
                <button className="icon-btn icon-btn-small icon-btn-danger" title="Delete node" onClick={deleteNode}><Trash2 size={13} /></button>
              </div>
              <div className="row2">
                <label className="field field-compact"><span>Speaker</span>
                  <select className="select select-xs" value={node.speaker} onChange={e => patchNode(n => { n.speaker = e.target.value as DialogueNode['speaker']; })}>
                    <option value="npc">NPC / owner</option><option value="player">Player</option><option value="narrator">Narrator</option>
                  </select>
                </label>
                {nodeSelect('On continue →', node.next, v => patchNode(n => { n.next = v; }))}
              </div>
              <label className="field field-compact"><span>Line</span>
                <textarea className="input textarea" rows={2} value={node.text} onChange={e => patchNode(n => { n.text = e.target.value; })} />
              </label>
              {scriptSelect('On show script', node.script, v => patchNode(n => { n.script = v; }))}
              <div className="dlg-choices-head"><span>Player choices</span><button className="btn btn-tiny btn-ghost" onClick={() => patchNode(n => { n.choices.push({ id: uid('c'), text: 'New choice.', next: null, condition: null, script: null }); })}><Plus size={12} /> Add choice</button></div>
              {node.choices.length === 0 && <p className="hint-text small">No choices. The player clicks Continue to follow the “On continue” link, or the conversation ends.</p>}
              {node.choices.map((c, i) => (
                <div className="choice-card" key={c.id}>
                  <div className="choice-card-head"><span>Choice {i + 1}</span><button className="icon-btn icon-btn-small icon-btn-danger" title="Remove choice" onClick={() => patchNode(n => { n.choices.splice(i, 1); })}><X size={12} /></button></div>
                  <input className="input" value={c.text} placeholder="What the player says…" onChange={e => patchNode(n => { n.choices[i].text = e.target.value; })} />
                  <div className="row2">
                    {nodeSelect('Go to', c.next, v => patchNode(n => { n.choices[i].next = v; }))}
                    {scriptSelect('When chosen', c.script, v => patchNode(n => { n.choices[i].script = v; }))}
                  </div>
                  {scriptSelect('Visible if StartingConditional is true', c.condition, v => patchNode(n => { n.choices[i].condition = v; }))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------- tables -------------------------------- */

function TablesPanel(props: DockProps) {
  const { module, updateModule, addLog } = props;
  const table = module.tables.find(t => t.id === props.activeTableId) ?? module.tables[0] ?? null;
  const parsed = useMemo(() => (table ? tryParse2DA(table.text) : { table: null, error: null }), [table?.id, table?.text]);

  const patchText = (text: string) => {
    if (!table) return; const id = table.id;
    updateModule(d => { const t = d.tables.find(x => x.id === id); if (t) t.text = text; });
  };

  const newTable = () => {
    const id = uniqueResourceId(module.tables, 'new_table');
    updateModule(d => { d.tables.push({ id, name: 'New Table', description: 'New 2DA table.', text: '2DA V2.0\n\nID Name Value\n0 First 1\n1 Second 2\n****\n' }); });
    props.setActiveTableId(id); props.setOpen(true);
    addLog('info', `Created table ${id}.2da`, 'toolset');
  };

  const deleteTable = () => {
    if (!table) return;
    if (!window.confirm(`Delete table "${table.id}.2da"?`)) return;
    const id = table.id; const remaining = module.tables.filter(t => t.id !== id);
    updateModule(d => { const idx = d.tables.findIndex(x => x.id === id); if (idx >= 0) d.tables.splice(idx, 1); });
    props.setActiveTableId(remaining[0]?.id ?? null);
    addLog('info', `Deleted table ${id}.2da`, 'toolset');
  };

  const formatTable = () => {
    if (!table || !parsed.table) return;
    patchText(stringify2DA(parsed.table));
    addLog('info', `Formatted ${table.id}.2da`, 'toolset');
  };

  if (!table) {
    return (
      <div className="panel-empty">
        <Table2 size={26} />
        <h4>No 2DA tables yet</h4>
        <p>2DA tables hold designer data — loot, bestiaries, encounter lists — that scripts can read at runtime.</p>
        <button className="btn btn-primary" onClick={newTable}><Plus size={15} /> New 2DA Table</button>
      </div>
    );
  }

  return (
    <div className="script-layout">
      <div className="resource-col">
        <div className="resource-col-head"><span>2DA Tables</span><button className="icon-btn icon-btn-small" title="New table" onClick={newTable}><Plus size={14} /></button></div>
        <div className="resource-list">
          {module.tables.map(t => (
            <button key={t.id} className={`resource-item ${t.id === table.id ? 'active' : ''}`} onClick={() => props.setActiveTableId(t.id)} title={t.description}>
              <Table2 size={13} /><span>{t.id}.2da</span>
            </button>
          ))}
        </div>
      </div>
      <div className="script-main">
        <div className="panel-toolbar">
          <span className="editor-file"><Table2 size={14} /><strong>{table.id}</strong><i>.2da</i></span>
          {parsed.table
            ? <span className="compile-status ok"><i />Valid · {parsed.table.columns.length} columns · {parsed.table.rowCount} rows</span>
            : <span className="compile-status err" title={parsed.error?.message}><i />Line {parsed.error?.line ?? '?'}: {parsed.error?.message ?? 'Parse error'}</span>}
          <div className="spacer" />
          <button className="btn btn-small btn-ghost" disabled={!parsed.table} onClick={formatTable} title="Normalize indentation and quoting">Format</button>
          <button className="icon-btn icon-btn-small icon-btn-danger" onClick={deleteTable} title="Delete table"><Trash2 size={14} /></button>
        </div>
        <CodeEditor value={table.text} onChange={patchText} ariaLabel={`2DA table ${table.id}`} className="flex-fill" />
        <div className="table-foot">
          <span>Format: <code>2DA V2.0</code> header, column row, numeric row IDs, <code>****</code> terminator.</span>
          <span>Read from script with <code>Get2DAString("&lt;table&gt;", "&lt;column&gt;", rowId)</code> and <code>Get2DARowCount("&lt;table&gt;")</code>.</span>
        </div>
      </div>
    </div>
  );
}

void formatScriptError; void parseScript;
