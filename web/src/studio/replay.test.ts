import { describe, expect, it } from 'vitest';
import type { ReplayFrame } from '../protocol/packets';
import { findKey } from '../timeline/model';
import { applyReplayFrameToActor, replayTickToFrame } from './replay';
import { createActor, createFormNode } from './state';

const frame = (bones: ReplayFrame['bones']): ReplayFrame => ({
  type: 'replayFrame',
  tickIndex: 0,
  camera: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 70 },
  playerX: 10.12345,
  playerY: 64,
  playerZ: -3,
  playerYaw: 45,
  playerPitch: -10,
  playerBodyYaw: 30,
  sneaking: false,
  sprinting: true,
  bones,
});

const limbs: ReplayFrame['bones'] = {
  head: { rx: -10, ry: 15, rz: 0, px: 0, py: 0, pz: 0 },
  body: { rx: 0, ry: 0, rz: 0, px: 0, py: 0, pz: 0 },
  right_arm: { rx: -40, ry: 5, rz: 2, px: 0, py: 0, pz: 0 },
  left_arm: { rx: 40, ry: -5, rz: -2, px: 0, py: 0, pz: 0 },
  right_leg: { rx: 35, ry: 0, rz: 0, px: 0, py: -0.2, pz: 4 },
  left_leg: { rx: -35, ry: 0, rz: 0, px: 0, py: -0.2, pz: 4 },
};

const none = { fixed: new Set<string>(), modelBones: null };

describe('F7 replay recording', () => {
  it('maps 20 Hz ticks onto the timeline fps so a take keeps its real length', () => {
    expect(replayTickToFrame(10, 0, 30)).toBe(10);
    expect(replayTickToFrame(10, 20, 30)).toBe(40); // 1 s later at 30 fps
    expect(replayTickToFrame(0, 1, 30)).toBe(2); // 1.5 rounded
    expect(replayTickToFrame(0, 20, 60)).toBe(60);
    expect(replayTickToFrame(5, 7, 20)).toBe(12);
  });

  it('keys position, rotation and every limb of a player actor', () => {
    const actor = applyReplayFrameToActor(createActor(), 12, frame(limbs), none);
    expect(actor.hasWorldTransform).toBe(true);
    expect(actor.propertyTracks?.x?.[0]).toMatchObject({ frame: 12, value: 10.123 });
    expect(actor.propertyTracks?.yaw?.[0]).toMatchObject({ frame: 12, value: 45 });
    expect(actor.propertyTracks?.body_yaw?.[0]).toMatchObject({ frame: 12, value: 30 });
    expect(actor.propertyTracks?.sprinting?.[0]).toMatchObject({ frame: 12, value: true });
    for (const name of Object.keys(limbs)) {
      expect(findKey(actor.poseTracks, name, 12), name).toBeDefined();
    }
    expect(findKey(actor.poseTracks, 'right_arm', 12)?.value).toEqual({
      rx: -40, ry: 5, rz: 2, px: 0, py: 0, pz: 0, sx: 1, sy: 1, sz: 1,
    });
    expect(findKey(actor.poseTracks, 'left_leg', 12)?.value).toMatchObject({ rx: -35, py: -0.2, pz: 4 });
  });

  it('does not record Fix parts and keeps their existing keys', () => {
    let actor = applyReplayFrameToActor(createActor(), 0, frame(limbs), none);
    const before = findKey(actor.poseTracks, 'left_arm', 0)?.value;
    const moved = { ...limbs, left_arm: { rx: 90, ry: 0, rz: 0, px: 0, py: 0, pz: 0 } };
    actor = applyReplayFrameToActor(actor, 0, frame(moved), { fixed: new Set(['left_arm', 'right_leg']), modelBones: null });
    expect(findKey(actor.poseTracks, 'left_arm', 0)?.value).toEqual(before);
    actor = applyReplayFrameToActor(actor, 5, frame(moved), { fixed: new Set(['left_arm', 'right_leg']), modelBones: null });
    expect(findKey(actor.poseTracks, 'left_arm', 5)).toBeUndefined();
    expect(findKey(actor.poseTracks, 'right_leg', 5)).toBeUndefined();
    expect(findKey(actor.poseTracks, 'right_arm', 5)).toBeDefined();
    // position and rotation are recorded regardless of Fix
    expect(actor.propertyTracks?.x?.map((k) => k.frame)).toEqual([0, 5]);
  });

  it('converts to Blockbench space for .bbmodel actors and skips parts the model lacks', () => {
    const actor = createActor({ form: createFormNode({ modelType: 'bbmodel', modelId: 'steve' }) });
    const out = applyReplayFrameToActor(actor, 3, frame(limbs), {
      fixed: new Set(),
      modelBones: new Set(['head', 'right_arm', 'left_arm']),
    });
    expect(findKey(out.poseTracks, 'right_arm', 3)?.value).toMatchObject({ rx: 40, ry: -5, rz: 2 });
    expect(findKey(out.poseTracks, 'right_leg', 3)).toBeUndefined();
    expect(findKey(out.poseTracks, 'body', 3)).toBeUndefined();
  });

  it('extends the timeline when the take runs past its end', () => {
    const actor = createActor();
    const end = actor.poseTracks.length + 50;
    const out = applyReplayFrameToActor(actor, end, frame(limbs), none);
    expect(out.poseTracks.length).toBeGreaterThanOrEqual(end);
    expect(findKey(out.poseTracks, 'head', end)).toBeDefined();
  });

  it('still records position from an older mod without limb data', () => {
    const out = applyReplayFrameToActor(createActor(), 1, frame({}), none);
    expect(out.poseTracks.tracks).toEqual([]);
    expect(out.propertyTracks?.y?.[0]).toMatchObject({ frame: 1, value: 64 });
  });
});
