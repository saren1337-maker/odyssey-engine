import type { ModuleData, ModuleIndexEntry } from './types';

const INDEX_KEY = 'odyssey.index.v1';
const MODULE_PREFIX = 'odyssey.module.v1.';
const SAVE_PREFIX = 'odyssey.saves.v1.';
const INTRO_KEY = 'odyssey.tour.v1';

export interface SaveSlot {
  id: string; // 'quick' or 'slot1'..'slot3'
  name: string;
  timestamp: number;
  areaName: string;
  moduleName: string;
  playTime: number;
  level: number;
  data: unknown;
}

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJSON(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadIndex(): ModuleIndexEntry[] {
  const list = readJSON<ModuleIndexEntry[]>(INDEX_KEY, []);
  return Array.isArray(list) ? list.filter(e => e && typeof e.id === 'string') : [];
}

export function updateIndexEntry(entry: ModuleIndexEntry): ModuleIndexEntry[] {
  const list = loadIndex().filter(e => e.id !== entry.id);
  list.unshift(entry);
  writeJSON(INDEX_KEY, list);
  return list;
}

export function removeIndexEntry(id: string): ModuleIndexEntry[] {
  const list = loadIndex().filter(e => e.id !== id);
  writeJSON(INDEX_KEY, list);
  return list;
}

export function saveModuleLocal(module: ModuleData): boolean {
  const ok = writeJSON(MODULE_PREFIX + module.id, module);
  if (ok) updateIndexEntry({ id: module.id, name: module.name, updatedAt: module.updatedAt });
  return ok;
}

export function loadModuleLocal(id: string): ModuleData | null {
  const m = readJSON<ModuleData | null>(MODULE_PREFIX + id, null);
  if (!m || m.format !== 'odyssey-module') return null;
  return m;
}

export function deleteModuleLocal(id: string): void {
  try { localStorage.removeItem(MODULE_PREFIX + id); } catch { /* ignore */ }
  try { localStorage.removeItem(SAVE_PREFIX + id); } catch { /* ignore */ }
  removeIndexEntry(id);
}

export function loadSaves(moduleId: string): SaveSlot[] {
  const list = readJSON<SaveSlot[]>(SAVE_PREFIX + moduleId, []);
  return Array.isArray(list) ? list : [];
}

export function writeSave(moduleId: string, slot: SaveSlot): boolean {
  const saves = loadSaves(moduleId).filter(s => s.id !== slot.id);
  saves.unshift(slot);
  return writeJSON(SAVE_PREFIX + moduleId, saves.slice(0, 12));
}

export function deleteSave(moduleId: string, slotId: string): SaveSlot[] {
  const saves = loadSaves(moduleId).filter(s => s.id !== slotId);
  writeJSON(SAVE_PREFIX + moduleId, saves);
  return saves;
}

export function clearSaves(moduleId: string): void {
  try { localStorage.removeItem(SAVE_PREFIX + moduleId); } catch { /* ignore */ }
}

export function getTourSeen(): boolean {
  try { return localStorage.getItem(INTRO_KEY) === '1'; } catch { return true; }
}
export function setTourSeen(): void {
  try { localStorage.setItem(INTRO_KEY, '1'); } catch { /* ignore */ }
}

export function downloadText(filename: string, text: string, mime = 'application/json'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
