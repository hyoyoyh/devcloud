import { describe, expect, it } from 'vitest';
import {
  comboFromKeyboardEvent,
  findShortcutConflict,
  formatShortcutLabel,
  getDefaultShortcutMap,
  matchShortcutEvent,
  normalizeCombo,
} from './shortcuts';

describe('studio shortcuts registry', () => {
  it('provides Premiere and Blender familiar defaults', () => {
    const map = getDefaultShortcutMap();
    expect(map.playToggle).toBe('Space');
    expect(map.addKeyframe).toBe('I');
    expect(map.gizmoTranslate).toBe('G');
    expect(map.gizmoRotate).toBe('R');
    expect(map.resetPose).toBe('Alt+R');
    expect(map.timelineZoomIn).toBe('=');
    expect(map.timelineZoomOut).toBe('-');
    expect(map.timelineZoomFit).toBe('\\');
    expect(map.toggleAlwaysOnTop).toBe('Alt+T');
  });

  it('normalizes keyboard events including physical codes (works with Korean IME)', () => {
    expect(
      comboFromKeyboardEvent({
        key: 'ㅎ',
        code: 'KeyG',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBe('G');

    expect(
      comboFromKeyboardEvent({
        key: 'z',
        code: 'KeyZ',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: true,
      }),
    ).toBe('Ctrl+Shift+Z');

    // Pure modifier presses are ignored
    expect(
      comboFromKeyboardEvent({
        key: 'Shift',
        code: 'ShiftLeft',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: true,
      }),
    ).toBeNull();
  });

  it('matches shortcuts and respects text input focus guard', () => {
    const map = getDefaultShortcutMap();

    // Space does not fire inside text inputs
    expect(
      matchShortcutEvent(
        { key: ' ', code: 'Space', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false },
        map,
        true,
      ),
    ).toBeNull();

    // Space fires outside text inputs
    expect(
      matchShortcutEvent(
        { key: ' ', code: 'Space', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false },
        map,
        false,
      ),
    ).toBe('playToggle');

    // Ctrl+S fires even in text inputs
    expect(
      matchShortcutEvent(
        { key: 's', code: 'KeyS', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false },
        map,
        true,
      ),
    ).toBe('save');

    // Ctrl+Shift+Z falls back to redo
    expect(
      matchShortcutEvent(
        { key: 'Z', code: 'KeyZ', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true },
        map,
        false,
      ),
    ).toBe('redo');
  });

  it('detects conflicts and formats readable labels', () => {
    const map = getDefaultShortcutMap();
    const conflict = findShortcutConflict(map, 'addKeyframe', 'g');
    expect(conflict?.id).toBe('gizmoTranslate');
    expect(findShortcutConflict(map, 'gizmoTranslate', 'G')).toBeNull();

    expect(normalizeCombo('shift + ctrl + arrowleft')).toBe('Ctrl+Shift+ArrowLeft');
    expect(formatShortcutLabel('Shift+ArrowLeft')).toBe('Shift + ←');
    expect(formatShortcutLabel('')).toBe('미지정');
  });
});
