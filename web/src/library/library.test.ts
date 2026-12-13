import { describe, expect, it } from 'vitest';
import { createFormNode } from '../studio/state';
import { sampleActionPreset } from './actions';
import { formBoneNames, resolveFormBbModel } from './formBuilder';
import { PLAYER_TEMPLATES, templateBbModel, toProtocolModelId, VANILLA_MOB_TEMPLATES } from './templates';

describe('model library templates and actions', () => {
  it('builds valid BbModel structures for all player and vanilla mob templates', () => {
    const empty = new Map();
    for (const tpl of [...PLAYER_TEMPLATES, ...VANILLA_MOB_TEMPLATES]) {
      const bb = templateBbModel(tpl);
      expect(bb.textures.length).toBeGreaterThan(0);
      expect(bb.root.children.length).toBeGreaterThan(0);
      expect(formBoneNames(tpl, empty)).toContain('head');
    }
  });

  it('applies textureOverride to resolved BbModel', () => {
    const node = createFormNode({
      modelType: 'player',
      modelId: 'player',
      textureOverride: 'data:image/png;base64,AAAA',
    });
    const resolved = resolveFormBbModel(node, new Map());
    expect(resolved.textures[0].source).toBe('data:image/png;base64,AAAA');
  });

  it('maps FormNode to protocol model IDs cleanly', () => {
    expect(toProtocolModelId(createFormNode({ modelType: 'player', modelId: 'player:Notch' }))).toBe('player:Notch');
    expect(toProtocolModelId(createFormNode({ modelType: 'bbmodel', modelId: 'arm_rig' }))).toBe('bbmodel:arm_rig');
    expect(toProtocolModelId(createFormNode({ modelType: 'vanilla_mob', modelId: 'minecraft:zombie' }))).toBe('player');
  });

  it('samples procedural action presets without mutating basePose', () => {
    const base = {};
    const walk = sampleActionPreset('walk', 0.25, base);
    expect(walk.right_arm).toBeDefined();
    expect(walk.right_leg).toBeDefined();
    expect(base).toEqual({});
    expect(sampleActionPreset('none', 1.0, base)).toBe(base);
  });
});
