import { createDefaultStudioState } from './state';
import type { HistoryEntry, ProjectTab, RecentProjectMeta, StudioState } from './types';

export const MAX_HISTORY = 50;
const RECENT_STORAGE_KEY = 'mcstudio.recentProjects.v1';

let seq = 1;
const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${seq++}`;

export function createProjectTab(name = 'Project-1', state?: StudioState): ProjectTab {
  const now = Date.now();
  return {
    id: nextId('proj'),
    kind: 'project',
    name,
    dirty: false,
    state: state ?? createDefaultStudioState(),
    past: [],
    future: [],
    updatedAt: now,
  };
}

/** Creates a browser-style Lobby tab when clicking '+' on the top tab bar. */
export function createLobbyTab(label = 'New Tab'): ProjectTab {
  const now = Date.now();
  const base = createDefaultStudioState();
  return {
    id: nextId('lobby'),
    kind: 'lobby',
    name: label,
    dirty: false,
    state: { ...base, workspace: 'camera' },
    past: [],
    future: [],
    updatedAt: now,
  };
}

/** Converts a Lobby tab into an active Camera Editor project tab. */
export function promoteLobbyTab(tab: ProjectTab, projectName: string, state?: StudioState): ProjectTab {
  const base = state ?? createDefaultStudioState();
  return {
    ...tab,
    kind: 'project',
    name: projectName,
    dirty: false,
    state: { ...base, workspace: 'camera' },
    past: [],
    future: [],
    updatedAt: Date.now(),
  };
}

export const DEFAULT_COALESCE_MS = 800;

/**
 * Records a state mutation into the tab's independent Undo stack and marks it dirty (*).
 * When `coalesceKey` matches the most recent history entry within `coalesceMs`, the original pre-gesture
 * snapshot (`last.state`) is preserved so continuous drags/sliders (e.g. 1 -> 2 -> ... -> 10) undo straight to 1.
 */
export function commitProjectEdit(
  tab: ProjectTab,
  nextState: StudioState,
  label = '편집',
  coalesceKey?: string,
  coalesceMs = DEFAULT_COALESCE_MS,
): ProjectTab {
  if (nextState === tab.state) return tab;
  const now = Date.now();
  const prevTop = tab.past.length > 0 ? tab.past[tab.past.length - 1] : null;
  if (coalesceKey && prevTop && prevTop.coalesceKey === coalesceKey && now - prevTop.timestamp <= coalesceMs) {
    const past = [...tab.past.slice(0, -1), { ...prevTop, label, timestamp: now }];
    return {
      ...tab,
      state: nextState,
      dirty: true,
      past,
      future: [],
      updatedAt: now,
    };
  }
  const entry: HistoryEntry = {
    id: nextId('hist'),
    label,
    timestamp: now,
    state: tab.state,
    ...(coalesceKey ? { coalesceKey } : {}),
  };
  const past = [...tab.past, entry];
  if (past.length > MAX_HISTORY) past.shift();
  return {
    ...tab,
    state: nextState,
    dirty: true,
    past,
    future: [],
    updatedAt: now,
  };
}

/** Updates transient UI-only fields (like switching editor mode) without dirtying or polluting Undo. */
export function updateProjectStateSilent(tab: ProjectTab, nextState: StudioState): ProjectTab {
  if (nextState === tab.state) return tab;
  return { ...tab, state: nextState };
}

export function undoProjectTab(tab: ProjectTab): ProjectTab {
  if (tab.past.length === 0) return tab;
  const prev = tab.past[tab.past.length - 1];
  const redoEntry: HistoryEntry = {
    id: nextId('hist'),
    label: prev.label,
    timestamp: Date.now(),
    state: tab.state,
  };
  return {
    ...tab,
    state: prev.state,
    dirty: true,
    past: tab.past.slice(0, -1),
    future: [redoEntry, ...tab.future],
    updatedAt: Date.now(),
  };
}

export function redoProjectTab(tab: ProjectTab): ProjectTab {
  if (tab.future.length === 0) return tab;
  const next = tab.future[0];
  const undoEntry: HistoryEntry = {
    id: nextId('hist'),
    label: next.label,
    timestamp: Date.now(),
    state: tab.state,
  };
  return {
    ...tab,
    state: next.state,
    dirty: true,
    past: [...tab.past, undoEntry],
    future: tab.future.slice(1),
    updatedAt: Date.now(),
  };
}

/** Jumps directly to an index inside `tab.past` (0 = oldest). */
export function jumpToHistoryIndex(tab: ProjectTab, pastIndex: number): ProjectTab {
  if (pastIndex < 0 || pastIndex >= tab.past.length) return tab;
  const target = tab.past[pastIndex];
  const movedToFuture: HistoryEntry[] = [
    ...tab.past.slice(pastIndex + 1),
    { id: nextId('hist'), label: '현재 상태', timestamp: Date.now(), state: tab.state },
    ...tab.future,
  ];
  return {
    ...tab,
    state: target.state,
    dirty: true,
    past: tab.past.slice(0, pastIndex),
    future: movedToFuture,
    updatedAt: Date.now(),
  };
}

export function markProjectSaved(tab: ProjectTab): ProjectTab {
  return { ...tab, dirty: false, updatedAt: Date.now() };
}

export function loadRecentProjects(): RecentProjectMeta[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordRecentProject(tab: ProjectTab, filePath?: string): RecentProjectMeta[] {
  if (tab.kind === 'lobby') return loadRecentProjects();
  const prevList = loadRecentProjects();
  const prevMatch = prevList.find((r) => r.id === tab.id || r.name === tab.name);
  const resolvedPath = filePath ?? prevMatch?.filePath;
  const entry: RecentProjectMeta = {
    id: tab.id,
    name: tab.name,
    updatedAt: Date.now(),
    actorCount: tab.state.actors.length,
    clipCount: tab.state.cameraClips.length,
    ...(resolvedPath ? { filePath: resolvedPath } : {}),
  };
  const existing = prevList.filter((r) => r.id !== tab.id && r.name !== tab.name);
  const next = [entry, ...existing].slice(0, 12);
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}
