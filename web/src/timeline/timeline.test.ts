import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { eulerQuaternion } from '../bbmodel/skeleton';
import { IDENTITY_BONE, type Bone } from '../protocol/packets';
import { boneQuaternion, poseEulerFromQuaternion } from './boneRotation';
import {
  advanceFrame,
  cubicBezierEase,
  deleteKey,
  emptyTimeline,
  EASE_IN_OUT,
  findKey,
  moveKey,
  sampleTimeline,
  sampleTrack,
  setInterpolation,
  setKey,
  setLength,
  type Timeline,
} from './model';

const bone = (patch: Partial<Bone>): Bone => ({ ...IDENTITY_BONE, ...patch });

function twoKeys(): Timeline {
  let tl = emptyTimeline();
  tl = setKey(tl, 'arm', 0, bone({ rx: 0, py: 0 }));
  tl = setKey(tl, 'arm', 20, bone({ rx: 90, py: 4, sx: 2 }));
  return tl;
}

describe('sampling', () => {
  it('interpolates every channel linearly and holds outside the keyed range', () => {
    const track = twoKeys().tracks[0];
    const mid = sampleTrack(track, 10);
    expect(mid.rx).toBeCloseTo(45);
    expect(mid.py).toBeCloseTo(2);
    expect(mid.sx).toBeCloseTo(1.5);
    expect(sampleTrack(track, -5).rx).toBe(0);
    expect(sampleTrack(track, 99).rx).toBe(90);
    expect(sampleTrack(track, 5.5).rx).toBeCloseTo(24.75); // fractional frames: 60 Hz playback of a 30 fps timeline
  });

  it('returns every animated bone in one pose map', () => {
    const tl = setKey(twoKeys(), 'head', 5, bone({ ry: 30 }));
    const pose = sampleTimeline(tl, 20);
    expect(Object.keys(pose).sort()).toEqual(['arm', 'head']);
    expect(pose.arm.rx).toBe(90);
    expect(pose.head.ry).toBe(30);
  });

  it('bezier segments ease: slower at the ends, same value at the middle, exact at the ends', () => {
    const tl = setInterpolation(twoKeys(), 'arm', 0, { interp: 'bezier', bezier: EASE_IN_OUT });
    const track = tl.tracks[0];
    expect(sampleTrack(track, 0).rx).toBe(0);
    expect(sampleTrack(track, 20).rx).toBe(90);
    expect(sampleTrack(track, 10).rx).toBeCloseTo(45, 4);
    expect(sampleTrack(track, 4).rx).toBeLessThan(0.2 * 90); // linear would be 18
    expect(sampleTrack(track, 16).rx).toBeGreaterThan(0.8 * 90);
  });

  it('cubicBezierEase: (1/3, 1/3, 2/3, 2/3) is the identity, overshoot goes past 1, and it is monotonic in x', () => {
    for (const x of [0.1, 0.25, 0.5, 0.9]) expect(cubicBezierEase([1 / 3, 1 / 3, 2 / 3, 2 / 3], x)).toBeCloseTo(x, 5);
    const over = [0.34, 1.56, 0.64, 1] as const;
    expect(Math.max(...Array.from({ length: 99 }, (_, i) => cubicBezierEase(over, (i + 1) / 100)))).toBeGreaterThan(1);
    // known CSS ease-in-out value: cubic-bezier(0.42, 0, 0.58, 1) at x=0.25 is about 0.129
    expect(cubicBezierEase(EASE_IN_OUT, 0.25)).toBeCloseTo(0.129, 2);
  });
});

describe('editing', () => {
  it('setKey replaces the value at the same frame and keeps its interpolation settings', () => {
    let tl = setInterpolation(twoKeys(), 'arm', 20, { interp: 'bezier', bezier: [0.1, 0.2, 0.3, 0.4] });
    tl = setKey(tl, 'arm', 20, bone({ rx: 10 }));
    const k = findKey(tl, 'arm', 20)!;
    expect(k.value.rx).toBe(10);
    expect(k.interp).toBe('bezier');
    expect(k.bezier).toEqual([0.1, 0.2, 0.3, 0.4]);
    expect(tl.tracks[0].keys).toHaveLength(2);
  });

  it('keeps keys sorted and clamps frames to the range', () => {
    let tl = twoKeys();
    tl = setKey(tl, 'arm', 7, bone({ rx: 1 }));
    tl = setKey(tl, 'arm', 9999, bone({ rx: 2 }));
    expect(tl.tracks[0].keys.map((k) => k.frame)).toEqual([0, 7, 20, tl.length]);
  });

  it('deleting the last key removes the track', () => {
    let tl = setKey(emptyTimeline(), 'head', 3, bone({ ry: 5 }));
    tl = deleteKey(tl, 'head', 3);
    expect(tl.tracks).toEqual([]);
  });

  it('moveKey moves, replaces a key at the target, and ignores unknown keys', () => {
    let tl = moveKey(twoKeys(), 'arm', 20, 35);
    expect(tl.tracks[0].keys.map((k) => k.frame)).toEqual([0, 35]);
    expect(tl.tracks[0].keys[1].value.rx).toBe(90);
    tl = moveKey(tl, 'arm', 35, 0);
    expect(tl.tracks[0].keys.map((k) => k.frame)).toEqual([0]);
    expect(tl.tracks[0].keys[0].value.rx).toBe(90);
    expect(moveKey(tl, 'arm', 12, 13)).toBe(tl);
  });

  it('the length never drops below the last key', () => {
    expect(setLength(twoKeys(), 5).length).toBe(20);
    expect(setLength(twoKeys(), 300).length).toBe(300);
    expect(setLength(twoKeys(), Number.NaN).length).toBe(emptyTimeline().length);
  });
});

describe('playback clock', () => {
  const tl = { ...emptyTimeline(), fps: 30, length: 60 };
  it('advances by real time, loops, and stops at the end', () => {
    expect(advanceFrame(tl, 0, 500, false)).toEqual({ frame: 15, ended: false });
    expect(advanceFrame(tl, 55, 500, true).frame).toBeCloseTo(10);
    expect(advanceFrame(tl, 55, 500, false)).toEqual({ frame: 60, ended: true });
  });
});

describe('gizmo rotation conversion', () => {
  const rest = eulerQuaternion(0, 90, 0);
  const sameRotation = (a: THREE.Quaternion, b: THREE.Quaternion) => Math.abs(a.dot(b)) > 1 - 1e-6;

  it('recovers the pose angles from the dragged bone quaternion', () => {
    for (const [rx, ry, rz] of [[30, -20, 45], [-90, 10, 0], [0, 0, 170], [120, 30, -60]]) {
      const q = boneQuaternion(rest, rx, ry, rz);
      const [ax, ay, az] = poseEulerFromQuaternion(rest, q, [rx, ry, rz]);
      expect(sameRotation(boneQuaternion(rest, ax, ay, az), q)).toBe(true);
      expect([ax, ay, az].map(Math.round)).toEqual([rx, ry, rz]);
    }
  });

  it('stays on the branch nearest the current angles (no 180° flips when |ry| > 90)', () => {
    const q = boneQuaternion(rest, 10, 120, 20); // ZYX decomposition alone would return (-170, 60, -160)
    const near = poseEulerFromQuaternion(rest, q, [10, 120, 20]);
    expect(near.map(Math.round)).toEqual([10, 120, 20]);
    expect(sameRotation(boneQuaternion(rest, ...near), q)).toBe(true);
  });

  it('unwraps continuously across ±180° while dragging', () => {
    const q = boneQuaternion(rest, 0, 0, 185);
    const [, , z] = poseEulerFromQuaternion(rest, q, [0, 0, 175]);
    expect(z).toBeCloseTo(185, 3);
  });
});
