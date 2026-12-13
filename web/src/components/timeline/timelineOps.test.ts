import { describe, expect, it } from 'vitest';
import { createCameraClip } from '../../studio/state';
import type { TimelineClip } from '../../studio/types';
import {
  duplicateTimelineClip,
  KEYFRAME_INTERP_PRESETS,
  snapClipRange,
  snapFrame,
  splitCameraClip,
  splitTimelineClip,
} from './timelineOps';

describe('timelineOps (snap, razor cut, duplicate, interp presets)', () => {
  it('snaps single frames and clip start/end edges within threshold', () => {
    expect(snapFrame(29, [0, 30, 60], 2)).toEqual({ frame: 30, snappedTo: 30 });
    expect(snapFrame(25, [0, 30, 60], 2)).toEqual({ frame: 25, snappedTo: null });

    // Clip end edge snaps to playhead at 60 (start 41 + dur 20 = 61 -> snaps end to 60 => start 40)
    expect(snapClipRange(41, 20, [0, 60], 2)).toEqual({ frame: 40, snappedTo: 60 });
    // Clip start edge snaps to 30
    expect(snapClipRange(31, 20, [0, 30, 90], 2)).toEqual({ frame: 30, snappedTo: 30 });
  });

  it('splits FX timeline clips and rejects cuts too close to edges', () => {
    const clip: TimelineClip = {
      id: 'fx-1',
      type: 'movement',
      name: 'Move',
      layer: 0,
      startFrame: 10,
      duration: 40,
      params: { speed: 1 },
    };

    expect(splitTimelineClip(clip, 12, 'fx-2')).toBeNull();
    expect(splitTimelineClip(clip, 48, 'fx-2')).toBeNull();

    const pair = splitTimelineClip(clip, 30, 'fx-2');
    expect(pair).not.toBeNull();
    const [left, right] = pair!;
    expect(left.startFrame).toBe(10);
    expect(left.duration).toBe(20);
    expect(right.id).toBe('fx-2');
    expect(right.startFrame).toBe(30);
    expect(right.duration).toBe(20);
  });

  it('splits CameraClip and partitions keyframes into left and right clips', () => {
    const cam = createCameraClip({ id: 'cam-1', name: 'Shot 1', startFrame: 10, duration: 40 });
    cam.transformTrack.keys = [
      { frame: 0, pose: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 70 }, interp: 'linear', bezier: [0.42, 0, 0.58, 1] },
      { frame: 30, pose: { x: 5, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 70 }, interp: 'linear', bezier: [0.42, 0, 0.58, 1] },
    ];
    const pair = splitCameraClip(cam, 30, 'cam-2');
    expect(pair).not.toBeNull();
    const [left, right] = pair!;
    expect(left.duration).toBe(20);
    expect(left.transformTrack.keys.map((k) => k.frame)).toEqual([0]);
    expect(right.startFrame).toBe(30);
    expect(right.duration).toBe(20);
    expect(right.transformTrack.keys.map((k) => k.frame)).toEqual([10]);
  });

  it('duplicates clips and exposes interpolation presets', () => {
    const clip: TimelineClip = {
      id: 'fx-1',
      type: 'shake',
      name: 'Shake',
      layer: 1,
      startFrame: 15,
      duration: 20,
      params: { amp: 2 },
    };
    const dup = duplicateTimelineClip(clip, 'fx-copy', 20, 0);
    expect(dup.id).toBe('fx-copy');
    expect(dup.startFrame).toBe(35);
    expect(dup.layer).toBe(1);
    expect(KEYFRAME_INTERP_PRESETS.map((p) => p.id)).toContain('ease_in_out');
    expect(KEYFRAME_INTERP_PRESETS.map((p) => p.id)).toContain('constant');
  });
});
