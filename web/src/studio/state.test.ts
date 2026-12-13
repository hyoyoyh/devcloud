import { describe, expect, it } from 'vitest';
import {
  createDefaultStudioState,
  createFormNode,
  getActiveActor,
  getActiveCameraClip,
  parseFormModel,
  updateActiveActor,
  updateActiveCameraClip,
} from './state';
import { IDENTITY_BONE, Target } from '../protocol/packets';

describe('studio normalized state', () => {
  it('initializes with a valid default actor, camera clip, and model workspace', () => {
    const s = createDefaultStudioState();
    expect(s.workspace).toBe('model');
    expect(getActiveActor(s).targetEntity).toBe(Target.SELECTED);
    expect(getActiveCameraClip(s).mode).toBe('path');
    expect(getActiveCameraClip(s).targetActorId).toBe(getActiveActor(s).id);
  });

  it('supports recursive FormNode children attached to specific parent bones', () => {
    const sword = createFormNode({
      id: 'child-sword',
      name: 'Diamond Sword',
      modelType: 'bbmodel',
      modelId: 'sword',
      attachBone: 'right_arm',
    });
    const root = createFormNode({
      id: 'root-hero',
      name: 'Hero',
      modelType: 'player',
      modelId: 'player:Steve',
      children: [sword],
    });
    expect(root.children).toHaveLength(1);
    expect(root.children[0].attachBone).toBe('right_arm');
    expect(root.children[0].modelType).toBe('bbmodel');
  });

  it('updates active actor and camera clip immutably', () => {
    const s0 = createDefaultStudioState();
    const s1 = updateActiveActor(s0, (a) => ({
      ...a,
      form: { ...a.form, basePose: { head: { ...IDENTITY_BONE, rx: 25 } } },
    }));
    expect(getActiveActor(s1).form.basePose.head.rx).toBe(25);
    expect(getActiveActor(s0).form.basePose.head).toBeUndefined();

    const s2 = updateActiveCameraClip(s1, (c) => ({ ...c, mode: 'look_at', duration: 240 }));
    expect(getActiveCameraClip(s2).mode).toBe('look_at');
    expect(getActiveCameraClip(s2).duration).toBe(240);
  });

  it('parses protocol model ids into FormModelType', () => {
    expect(parseFormModel('player')).toEqual({ modelType: 'player', modelId: 'player' });
    expect(parseFormModel('player:Notch')).toEqual({ modelType: 'player', modelId: 'player:Notch' });
    expect(parseFormModel('bbmodel:arm_rig')).toEqual({ modelType: 'bbmodel', modelId: 'arm_rig' });
    expect(parseFormModel('minecraft:zombie')).toEqual({ modelType: 'vanilla_mob', modelId: 'minecraft:zombie' });
  });
});
