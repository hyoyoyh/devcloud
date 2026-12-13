import { describe, expect, it } from 'vitest';
import {
  commitProjectEdit,
  createProjectTab,
  jumpToHistoryIndex,
  markProjectSaved,
  redoProjectTab,
  undoProjectTab,
} from './projectTabs';

describe('projectTabs independent Undo/Redo/History & dirty tracking', () => {
  it('tracks dirty flag and independent undo/redo stacks per tab', () => {
    let tabA = createProjectTab('Project-1');
    let tabB = createProjectTab('Project-2');
    expect(tabA.dirty).toBe(false);

    tabA = commitProjectEdit(tabA, { ...tabA.state, aspectRatio: '16:9' }, '비율 16:9');
    tabA = commitProjectEdit(tabA, { ...tabA.state, aspectRatio: '2.35:1' }, '비율 2.35:1');
    expect(tabA.dirty).toBe(true);
    expect(tabA.past).toHaveLength(2);
    expect(tabB.dirty).toBe(false);
    expect(tabB.past).toHaveLength(0);

    tabA = undoProjectTab(tabA);
    expect(tabA.state.aspectRatio).toBe('16:9');
    expect(tabA.future).toHaveLength(1);

    tabA = redoProjectTab(tabA);
    expect(tabA.state.aspectRatio).toBe('2.35:1');
    expect(tabA.future).toHaveLength(0);

    tabA = markProjectSaved(tabA);
    expect(tabA.dirty).toBe(false);
  });

  it('jumps directly to a past history index', () => {
    let tab = createProjectTab('Project-1');
    tab = commitProjectEdit(tab, { ...tab.state, aspectRatio: '16:9' }, 'step 1');
    tab = commitProjectEdit(tab, { ...tab.state, aspectRatio: '9:16' }, 'step 2');
    tab = commitProjectEdit(tab, { ...tab.state, aspectRatio: '1:1' }, 'step 3');
    tab = jumpToHistoryIndex(tab, 0);
    expect(tab.state.aspectRatio).toBe('none');
    expect(tab.past).toHaveLength(0);
    expect(tab.future.length).toBeGreaterThanOrEqual(3);
  });

  it('coalesces continuous drag edits (1 -> 10) into a single Undo step back to 1', () => {
    let tab = createProjectTab('Project-1');
    // Start at x = 1
    tab = commitProjectEdit(tab, { ...tab.state, worldEnv: { lockTime: false, timeOfDay: 1, weather: 'clear' } }, '초기값');
    // Continuous drag from 2..10 within the same gesture epoch
    for (let v = 2; v <= 10; v++) {
      tab = commitProjectEdit(
        tab,
        { ...tab.state, worldEnv: { lockTime: false, timeOfDay: v, weather: 'clear' } },
        '드래그 이동',
        '1:world-env',
      );
    }
    expect(tab.state.worldEnv?.timeOfDay).toBe(10);
    // Undoing once must jump straight from 10 back to 1 (NOT 9)
    tab = undoProjectTab(tab);
    expect(tab.state.worldEnv?.timeOfDay).toBe(1);

    // Redo restores 10, then a new gesture (epoch 2) from 10 -> 20 creates a distinct Undo step
    tab = redoProjectTab(tab);
    expect(tab.state.worldEnv?.timeOfDay).toBe(10);
    for (let v = 11; v <= 20; v++) {
      tab = commitProjectEdit(
        tab,
        { ...tab.state, worldEnv: { lockTime: false, timeOfDay: v, weather: 'clear' } },
        '드래그 이동 2',
        '2:world-env',
      );
    }
    expect(tab.state.worldEnv?.timeOfDay).toBe(20);
    tab = undoProjectTab(tab);
    expect(tab.state.worldEnv?.timeOfDay).toBe(10);
    tab = undoProjectTab(tab);
    expect(tab.state.worldEnv?.timeOfDay).toBe(1);
  });
});
