/**
 * Customizable Keyboard Shortcut Registry (Premiere Pro & Blender inspired defaults).
 * Persists user overrides in localStorage and provides normalized key-combo matching,
 * human-readable formatting, conflict detection, and event-to-combo capture.
 */

export type ShortcutCategory = 'playback' | 'timeline' | 'viewport' | 'file';

export type ShortcutActionId =
  | 'playToggle'
  | 'stepPrev'
  | 'stepNext'
  | 'jumpPrev'
  | 'jumpNext'
  | 'jumpStart'
  | 'jumpEnd'
  | 'prevKeyframe'
  | 'nextKeyframe'
  | 'toggleLoop'
  | 'addKeyframe'
  | 'deleteKeyframe'
  | 'toggleAutoKey'
  | 'timelineZoomIn'
  | 'timelineZoomOut'
  | 'timelineZoomFit'
  | 'toggleSnap'
  | 'splitClip'
  | 'duplicateSelected'
  | 'toggleTimelineTab'
  | 'toggleGraph'
  | 'gizmoTranslate'
  | 'gizmoRotate'
  | 'resetPose'
  | 'modeCamera'
  | 'modeModel'
  | 'undo'
  | 'redo'
  | 'save'
  | 'open'
  | 'openSettings'
  | 'toggleAlwaysOnTop';

export interface ShortcutDefinition {
  id: ShortcutActionId;
  category: ShortcutCategory;
  label: string;
  description: string;
  defaultKey: string;
  /** True when the shortcut should still fire even while a button/input has focus (modifier combos). */
  allowInInput?: boolean;
}

export const SHORTCUT_CATEGORY_LABELS: Record<ShortcutCategory, string> = {
  playback: '재생 / 탐색 (Premiere · Blender)',
  timeline: '타임라인 / 키프레임',
  viewport: '뷰포트 / 기즈모 (Blender)',
  file: '파일 / 창 / 일반',
};

export const SHORTCUT_DEFINITIONS: readonly ShortcutDefinition[] = [
  // Playback & Navigation
  {
    id: 'playToggle',
    category: 'playback',
    label: '재생 / 일시정지',
    description: '타임라인 재생을 시작하거나 일시정지합니다.',
    defaultKey: 'Space',
  },
  {
    id: 'stepPrev',
    category: 'playback',
    label: '이전 프레임 (-1f)',
    description: '플레이헤드를 1프레임 뒤로 이동합니다.',
    defaultKey: 'ArrowLeft',
  },
  {
    id: 'stepNext',
    category: 'playback',
    label: '다음 프레임 (+1f)',
    description: '플레이헤드를 1프레임 앞으로 이동합니다.',
    defaultKey: 'ArrowRight',
  },
  {
    id: 'jumpPrev',
    category: 'playback',
    label: '뒤로 10프레임 (-10f)',
    description: '플레이헤드를 10프레임 뒤로 빠르게 이동합니다.',
    defaultKey: 'Shift+ArrowLeft',
  },
  {
    id: 'jumpNext',
    category: 'playback',
    label: '앞으로 10프레임 (+10f)',
    description: '플레이헤드를 10프레임 앞으로 빠르게 이동합니다.',
    defaultKey: 'Shift+ArrowRight',
  },
  {
    id: 'jumpStart',
    category: 'playback',
    label: '타임라인 처음으로',
    description: '0 프레임으로 즉시 이동합니다.',
    defaultKey: 'Home',
  },
  {
    id: 'jumpEnd',
    category: 'playback',
    label: '타임라인 끝으로',
    description: '마지막 프레임으로 즉시 이동합니다.',
    defaultKey: 'End',
  },
  {
    id: 'prevKeyframe',
    category: 'playback',
    label: '이전 키프레임',
    description: '현재 트랙의 이전 키프레임으로 이동합니다.',
    defaultKey: 'ArrowUp',
  },
  {
    id: 'nextKeyframe',
    category: 'playback',
    label: '다음 키프레임',
    description: '현재 트랙의 다음 키프레임으로 이동합니다.',
    defaultKey: 'ArrowDown',
  },
  {
    id: 'toggleLoop',
    category: 'playback',
    label: '반복 재생 토글',
    description: '타임라인 루프 재생을 켜거나 끕니다.',
    defaultKey: 'L',
  },

  // Timeline & Keyframes
  {
    id: 'addKeyframe',
    category: 'timeline',
    label: '키프레임 추가 (Insert)',
    description: '현재 프레임에 키프레임을 추가합니다. (Blender: I)',
    defaultKey: 'I',
  },
  {
    id: 'deleteKeyframe',
    category: 'timeline',
    label: '키프레임 삭제',
    description: '현재 프레임의 키프레임을 삭제합니다.',
    defaultKey: 'Delete',
  },
  {
    id: 'toggleAutoKey',
    category: 'timeline',
    label: 'Auto-Key 토글',
    description: '자동 키프레임 기록을 켜거나 끕니다.',
    defaultKey: 'K',
  },
  {
    id: 'timelineZoomIn',
    category: 'timeline',
    label: '타임라인 확대',
    description: '타임라인 배율을 확대합니다. (Premiere: =)',
    defaultKey: '=',
  },
  {
    id: 'timelineZoomOut',
    category: 'timeline',
    label: '타임라인 축소',
    description: '타임라인 배율을 축소합니다. (Premiere: -)',
    defaultKey: '-',
  },
  {
    id: 'timelineZoomFit',
    category: 'timeline',
    label: '타임라인 전체 맞춤',
    description: '타임라인 전체 길이가 화면에 맞도록 배율을 초기화합니다. (Premiere: \\)',
    defaultKey: '\\',
  },
  {
    id: 'toggleSnap',
    category: 'timeline',
    label: '스냅 (자석) 토글',
    description: '클립/키프레임 드래그 시 플레이헤드·클립 끝선 스냅을 켜거나 끕니다. (Premiere: S)',
    defaultKey: 'S',
  },
  {
    id: 'splitClip',
    category: 'timeline',
    label: '클립 자르기 (Razor Cut)',
    description: '현재 플레이헤드 위치에서 선택한 클립을 분할합니다. (Premiere: Ctrl+K)',
    defaultKey: 'Ctrl+K',
  },
  {
    id: 'duplicateSelected',
    category: 'timeline',
    label: '선택 클립/키프레임 복제',
    description: '선택한 클립을 복제합니다. (Alt+드래그로도 복제 가능)',
    defaultKey: 'Ctrl+D',
  },
  {
    id: 'toggleTimelineTab',
    category: 'timeline',
    label: 'Clips ↔ Dope Sheet 전환',
    description: '타임라인 Clips 뷰와 Dope Sheet 뷰를 전환합니다.',
    defaultKey: 'T',
  },
  {
    id: 'toggleGraph',
    category: 'timeline',
    label: '그래프 에디터 토글',
    description: '타임라인 그래프 에디터를 열거나 닫습니다.',
    defaultKey: 'Shift+G',
  },

  // Viewport & Gizmo (Blender style)
  {
    id: 'gizmoTranslate',
    category: 'viewport',
    label: '이동 기즈모 (Grab)',
    description: '본/오브젝트 이동 기즈모로 전환합니다. (Blender: G)',
    defaultKey: 'G',
  },
  {
    id: 'gizmoRotate',
    category: 'viewport',
    label: '회전 기즈모 (Rotate)',
    description: '본/오브젝트 회전 기즈모로 전환합니다. (Blender: R)',
    defaultKey: 'R',
  },
  {
    id: 'resetPose',
    category: 'viewport',
    label: '포즈 초기화',
    description: '현재 액터 포즈를 기본 자세로 초기화합니다. (Blender: Alt+R)',
    defaultKey: 'Alt+R',
  },
  {
    id: 'modeCamera',
    category: 'viewport',
    label: '카메라 에디터 모드',
    description: '카메라 에디터 워크스페이스로 전환합니다.',
    defaultKey: '1',
  },
  {
    id: 'modeModel',
    category: 'viewport',
    label: '모델 에디터 모드',
    description: '모델 에디터 워크스페이스로 전환합니다.',
    defaultKey: '2',
  },

  // File / History / Window
  {
    id: 'undo',
    category: 'file',
    label: '실행 취소 (Undo)',
    description: '마지막 편집을 되돌립니다.',
    defaultKey: 'Ctrl+Z',
    allowInInput: true,
  },
  {
    id: 'redo',
    category: 'file',
    label: '다시 실행 (Redo)',
    description: '취소한 편집을 다시 적용합니다.',
    defaultKey: 'Ctrl+Y',
    allowInInput: true,
  },
  {
    id: 'save',
    category: 'file',
    label: '프로젝트 저장',
    description: '현재 프로젝트를 저장합니다.',
    defaultKey: 'Ctrl+S',
    allowInInput: true,
  },
  {
    id: 'open',
    category: 'file',
    label: '프로젝트 열기',
    description: '프로젝트 파일(.mcstudio)을 엽니다.',
    defaultKey: 'Ctrl+O',
    allowInInput: true,
  },
  {
    id: 'openSettings',
    category: 'file',
    label: '설정 창 열기',
    description: 'MC-Studio 설정 및 단축키 창을 열거나 닫습니다.',
    defaultKey: 'Ctrl+,',
    allowInInput: true,
  },
  {
    id: 'toggleAlwaysOnTop',
    category: 'file',
    label: '항상 위 (Always on Top) 토글',
    description: '데스크톱 메인 창의 항상 위 고정을 켜거나 끕니다.',
    defaultKey: 'Alt+T',
    allowInInput: true,
  },
];

export type ShortcutMap = Record<ShortcutActionId, string>;

export const SHORTCUT_STORAGE_KEY = 'mcstudio.shortcuts.v1';

export function getDefaultShortcutMap(): ShortcutMap {
  const map = {} as ShortcutMap;
  for (const def of SHORTCUT_DEFINITIONS) {
    map[def.id] = def.defaultKey;
  }
  return map;
}

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta']);

/** Normalize a raw KeyboardEvent.key / e.code into a canonical key token. */
export function normalizeKeyToken(key: string, code?: string): string | null {
  if (MODIFIER_KEYS.has(key)) return null;

  // Use physical code for letters/digits so Shift/Alt/Korean IME still map cleanly
  if (code) {
    if (/^Key([A-Z])$/.test(code)) return code.slice(3);
    if (/^Digit([0-9])$/.test(code)) return code.slice(5);
    if (code === 'Space') return 'Space';
    if (code === 'Equal') return '=';
    if (code === 'Minus') return '-';
    if (code === 'Backslash') return '\\';
    if (code === 'BracketLeft') return '[';
    if (code === 'BracketRight') return ']';
    if (code === 'Comma') return ',';
    if (code === 'Period') return '.';
    if (code === 'Slash') return '/';
    if (code === 'Semicolon') return ';';
    if (code === 'Quote') return "'";
    if (code === 'Backquote') return '`';
  }

  if (key === ' ') return 'Space';
  if (key === 'Esc') return 'Escape';
  if (key === 'Del') return 'Delete';
  if (key.length === 1) return key.toUpperCase();
  return key;
}

/** Build a canonical combo string like "Ctrl+Shift+Z", "Alt+R", "Space", "ArrowLeft". */
export function comboFromKeyboardEvent(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): string | null {
  const token = normalizeKeyToken(e.key, e.code);
  if (!token) return null;

  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(token);
  return parts.join('+');
}

const CANONICAL_NAMED_KEYS: Record<string, string> = {
  space: 'Space',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  home: 'Home',
  end: 'End',
  delete: 'Delete',
  del: 'Delete',
  backspace: 'Backspace',
  escape: 'Escape',
  esc: 'Escape',
  tab: 'Tab',
  enter: 'Enter',
};

/** Normalize any stored combo string into canonical modifier ordering. */
export function normalizeCombo(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const tokens = trimmed.split('+').map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) return '';

  let ctrl = false;
  let alt = false;
  let shift = false;
  let main = '';

  for (const t of tokens) {
    const lower = t.toLowerCase();
    if (lower === 'ctrl' || lower === 'control' || lower === 'cmd' || lower === 'meta') ctrl = true;
    else if (lower === 'alt' || lower === 'option') alt = true;
    else if (lower === 'shift') shift = true;
    else main = CANONICAL_NAMED_KEYS[lower] ?? (t.length === 1 ? t.toUpperCase() : t);
  }

  if (!main) return '';
  const parts: string[] = [];
  if (ctrl) parts.push('Ctrl');
  if (alt) parts.push('Alt');
  if (shift) parts.push('Shift');
  parts.push(main);
  return parts.join('+');
}

/** Format a canonical combo string for clean UI display (e.g. ArrowLeft -> ←). */
export function formatShortcutLabel(combo: string): string {
  if (!combo) return '미지정';
  return combo
    .split('+')
    .map((part) => {
      switch (part) {
        case 'ArrowLeft':
          return '←';
        case 'ArrowRight':
          return '→';
        case 'ArrowUp':
          return '↑';
        case 'ArrowDown':
          return '↓';
        case 'Space':
          return 'Space';
        case 'Delete':
          return 'Del';
        case 'Backspace':
          return 'Bksp';
        default:
          return part;
      }
    })
    .join(' + ');
}

export function loadShortcutMap(): ShortcutMap {
  const defaults = getDefaultShortcutMap();
  try {
    const raw = localStorage.getItem(SHORTCUT_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<ShortcutActionId, unknown>>;
    if (!parsed || typeof parsed !== 'object') return defaults;
    for (const def of SHORTCUT_DEFINITIONS) {
      const val = parsed[def.id];
      if (typeof val === 'string') {
        defaults[def.id] = val === '' ? '' : normalizeCombo(val);
      }
    }
  } catch {
    // ignore storage errors
  }
  return defaults;
}

export function saveShortcutMap(map: ShortcutMap): void {
  try {
    localStorage.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

/**
 * Match a KeyboardEvent against the active shortcut map.
 * Returns the matched ShortcutActionId or null.
 */
export function matchShortcutEvent(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
  map: ShortcutMap,
  inTextInput: boolean,
): ShortcutActionId | null {
  const combo = comboFromKeyboardEvent(e);
  if (!combo) return null;

  for (const def of SHORTCUT_DEFINITIONS) {
    if (inTextInput && !def.allowInInput) continue;
    const bound = map[def.id];
    if (bound && bound === combo) {
      return def.id;
    }
  }

  // Secondary standard alias: Ctrl+Shift+Z triggers redo when not explicitly bound elsewhere
  if (combo === 'Ctrl+Shift+Z') {
    const taken = SHORTCUT_DEFINITIONS.some((d) => map[d.id] === 'Ctrl+Shift+Z');
    if (!taken) return 'redo';
  }

  return null;
}

/** Find any other action already bound to the same combo. */
export function findShortcutConflict(
  map: ShortcutMap,
  actionId: ShortcutActionId,
  combo: string,
): ShortcutDefinition | null {
  const norm = normalizeCombo(combo);
  if (!norm) return null;
  for (const def of SHORTCUT_DEFINITIONS) {
    if (def.id === actionId) continue;
    if (map[def.id] === norm) return def;
  }
  return null;
}
