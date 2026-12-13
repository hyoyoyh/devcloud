import { describe, expect, it } from 'vitest';
import { Target } from '../protocol/packets';
import {
  evaluateActorRuntimeProps,
  evaluateActorWorldTransform,
  hasTransformKeyframes,
  parseRgbaColor,
  sameActorRuntimeProps,
  sameActorTransform,
  setBbsKey,
} from './bbsEvaluator';
import { createActor, resolveActorProtocolTarget } from './state';

describe('parseRgbaColor', () => {
  it('parses #RRGGBB, #RRGGBBAA, #RGB, #RGBA and rgba() into packed ARGB', () => {
    expect(parseRgbaColor('#FF0000')).toEqual({ r: 255, g: 0, b: 0, a: 255, argb: 0xffff0000 });
    expect(parseRgbaColor('#FF000080')).toEqual({ r: 255, g: 0, b: 0, a: 128, argb: 0x80ff0000 });
    expect(parseRgbaColor('#0f8')).toEqual({ r: 0, g: 255, b: 136, a: 255, argb: 0xff00ff88 });
    expect(parseRgbaColor('#0f84')).toEqual({ r: 0, g: 255, b: 136, a: 68, argb: 0x4400ff88 });
    expect(parseRgbaColor('rgba(16, 32, 48, 0.5)')).toEqual({ r: 16, g: 32, b: 48, a: 128, argb: 0x80102030 });
    expect(parseRgbaColor('#FFFFFF', 0.5)).toEqual({ r: 255, g: 255, b: 255, a: 128, argb: 0x80ffffff });
  });
});

describe('evaluateActorRuntimeProps', () => {
  it('samples texture, visible, color(RGBA), lighting, and action_clip from propertyTracks', () => {
    let actor = createActor();
    actor = setBbsKey(actor, 'texture', 0, 'textures/skin_a.png');
    actor = setBbsKey(actor, 'texture', 20, 'textures/skin_b.png');
    actor = setBbsKey(actor, 'visible', 0, true);
    actor = setBbsKey(actor, 'visible', 15, false);
    actor = setBbsKey(actor, 'color', 0, '#FFFFFF');
    actor = setBbsKey(actor, 'color', 10, '#FF000080');
    actor = setBbsKey(actor, 'lighting', 0, 0, 'linear');
    actor = setBbsKey(actor, 'lighting', 10, 15, 'linear');
    actor = setBbsKey(actor, 'action_clip', 0, 'idle');
    actor = setBbsKey(actor, 'action_clip', 20, 'swing');

    const at0 = evaluateActorRuntimeProps(actor, 0);
    expect(at0.texture).toBe('textures/skin_a.png');
    expect(at0.visible).toBe(true);
    expect(at0.color.argb).toBe(0xffffffff);
    expect(at0.lighting).toBe(0);
    expect(at0.actionClip).toBe('idle');

    const at5 = evaluateActorRuntimeProps(actor, 5);
    expect(at5.lighting).toBe(8);
    expect(at5.visible).toBe(true);
    expect(sameActorRuntimeProps(at0, at5)).toBe(false);

    const at15 = evaluateActorRuntimeProps(actor, 15);
    expect(at15.visible).toBe(false);
    expect(at15.color.argb).toBe(0x80ff0000);
    expect(at15.lighting).toBe(15);

    const at25 = evaluateActorRuntimeProps(actor, 25);
    expect(at25.texture).toBe('textures/skin_b.png');
    expect(at25.actionClip).toBe('swing');

    const at26 = evaluateActorRuntimeProps(actor, 26);
    expect(sameActorRuntimeProps(at25, at26)).toBe(true);
  });
});

describe('evaluateActorWorldTransform & resolveActorProtocolTarget', () => {
  it('interpolates world position, rotation, and scale keyframes', () => {
    let actor = createActor({ position: [1, 64, 2] });
    expect(hasTransformKeyframes(actor)).toBe(false);
    actor = setBbsKey(actor, 'x', 0, 0, 'linear');
    actor = setBbsKey(actor, 'x', 10, 10, 'linear');
    actor = setBbsKey(actor, 'scale_y', 0, 1, 'linear');
    actor = setBbsKey(actor, 'scale_y', 10, 2, 'linear');
    expect(hasTransformKeyframes(actor)).toBe(true);

    const mid = evaluateActorWorldTransform(actor, 5);
    expect(mid.x).toBeCloseTo(5, 4);
    expect(mid.y).toBeCloseTo(64, 4);
    expect(mid.scaleY).toBeCloseTo(1.5, 4);
    expect(sameActorTransform(mid, evaluateActorWorldTransform(actor, 5))).toBe(true);
    expect(sameActorTransform(mid, evaluateActorWorldTransform(actor, 10))).toBe(false);
  });

  it('resolves PLAYER, compact slot ID, UUID string, and legacy SELECTED priority cleanly', () => {
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    expect(resolveActorProtocolTarget(createActor())).toBe(Target.SELECTED);
    expect(resolveActorProtocolTarget(createActor({ targetEntity: Target.PLAYER, actorSlot: 5, entityUuid: uuid }))).toBe(
      Target.PLAYER,
    );
    expect(resolveActorProtocolTarget(createActor({ actorSlot: 3, entityUuid: uuid }))).toBe(3);
    expect(resolveActorProtocolTarget(createActor({ entityUuid: uuid }))).toBe(uuid);
  });
});
