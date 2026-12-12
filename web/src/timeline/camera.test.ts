import { describe, expect, it } from 'vitest';
import type { CameraPose } from '../protocol/packets';
import {
  cameraPath,
  deleteCameraKey,
  emptyCameraTrack,
  moveCameraKey,
  sampleCamera,
  sceneCameraEuler,
  sceneFrame,
  segmentControlPoints,
  setCameraInterp,
  setCameraKey,
  worldToScene,
  wrapDegrees,
  type CameraTrack,
  type Vec3,
} from './camera';

const pose = (p: Partial<CameraPose>): CameraPose => ({ x: 0, y: 64, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 70, ...p });
const close = (a: readonly number[], b: readonly number[], eps = 1e-6) =>
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i], -Math.log10(eps)));

function track(...keys: [number, Partial<CameraPose>][]): CameraTrack {
  return keys.reduce((t, [f, p]) => setCameraKey(t, f, pose(p), 1000), emptyCameraTrack());
}

/** Three.js / JOML Euler 'YXZ' (R = Ry·Rx·Rz) applied to the view direction −Z. */
function forward([x, y, z]: Vec3): Vec3 {
  const v = [0, 0, -1];
  const rz = [v[0] * Math.cos(z) - v[1] * Math.sin(z), v[0] * Math.sin(z) + v[1] * Math.cos(z), v[2]];
  const rx = [rz[0], rz[1] * Math.cos(x) - rz[2] * Math.sin(x), rz[1] * Math.sin(x) + rz[2] * Math.cos(x)];
  return [rx[0] * Math.cos(y) + rx[2] * Math.sin(y), rx[1], -rx[0] * Math.sin(y) + rx[2] * Math.cos(y)];
}

describe('camera keys', () => {
  it('inserts sorted, replaces in place, moves and deletes', () => {
    let t = track([20, { x: 2 }], [0, { x: 0 }], [10, { x: 1 }]);
    expect(t.keys.map((k) => k.frame)).toEqual([0, 10, 20]);
    t = setCameraInterp(t, 10, { interp: 'bezier' });
    t = setCameraKey(t, 10, pose({ x: 5 }), 1000);
    expect(t.keys[1]).toMatchObject({ frame: 10, interp: 'bezier', pose: { x: 5 } }); // timing kept
    t = moveCameraKey(t, 10, 15, 1000);
    expect(t.keys.map((k) => k.frame)).toEqual([0, 15, 20]);
    t = moveCameraKey(t, 15, 20, 1000); // onto another key: replaces it
    expect(t.keys.map((k) => [k.frame, k.pose.x])).toEqual([[0, 0], [20, 5]]);
    expect(deleteCameraKey(t, 0).keys.map((k) => k.frame)).toEqual([20]);
    expect(setCameraKey(emptyCameraTrack(), 500, pose({}), 120).keys[0].frame).toBe(120); // clamped to the length
  });

  it('stores wrapped yaw and a valid fov', () => {
    const k = setCameraKey(emptyCameraTrack(), 0, pose({ yaw: 7200 + 190, fov: 400 }), 10).keys[0];
    expect(k.pose.yaw).toBeCloseTo(-170);
    expect(k.pose.fov).toBe(170);
    expect(wrapDegrees(-180)).toBe(180);
    expect(wrapDegrees(540)).toBe(180);
  });
});

describe('sampleCamera', () => {
  it('returns null without keys and holds the end keys outside the range', () => {
    expect(sampleCamera(emptyCameraTrack(), 3)).toBeNull();
    const t = track([10, { x: 1 }], [20, { x: 2 }]);
    expect(sampleCamera(t, 0)?.x).toBe(1);
    expect(sampleCamera(t, 99)?.x).toBe(2);
  });

  it('hits every key exactly and interpolates angles and fov linearly', () => {
    const t = track([0, { x: 0, pitch: -10, fov: 30 }], [10, { x: 4, y: 70, pitch: 30, roll: 20, fov: 90 }], [30, { x: 4, z: 8 }]);
    for (const k of t.keys) close(Object.values(sampleCamera(t, k.frame)!), Object.values(k.pose));
    const mid = sampleCamera({ ...t, smooth: false }, 5)!;
    expect(mid).toMatchObject({ x: 2, y: 67, pitch: 10, roll: 10, fov: 60 });
  });

  it('turns the short way across ±180°', () => {
    const t = track([0, { yaw: 170 }], [10, { yaw: -170 }], [20, { yaw: -100 }]);
    expect(Math.abs(sampleCamera(t, 5)!.yaw)).toBeCloseTo(180);
    expect(sampleCamera(t, 15)!.yaw).toBeCloseTo(-135);
  });

  it('follows the key timing curve', () => {
    const linear = track([0, { x: 0 }], [10, { x: 10 }]);
    const eased = setCameraInterp({ ...linear, smooth: false }, 0, { interp: 'bezier', bezier: [0.42, 0, 1, 1] });
    expect(sampleCamera({ ...linear, smooth: false }, 2.5)!.x).toBeCloseTo(2.5);
    expect(sampleCamera(eased, 2.5)!.x).toBeLessThan(1.5); // ease-in starts slowly
    expect(sampleCamera(eased, 10)!.x).toBe(10);
  });
});

describe('Bezier path', () => {
  it('is a straight line through equally spaced collinear keys', () => {
    const t = track([0, { x: 0 }], [10, { x: 2 }], [20, { x: 4 }], [30, { x: 6 }]);
    for (let f = 0; f <= 30; f += 2.5) close([sampleCamera(t, f)!.x, sampleCamera(t, f)!.z], [f / 5, 0]);
  });

  it('bends smoothly through a corner with a continuous direction', () => {
    const t = track([0, { x: 0, z: 0 }], [10, { x: 4, z: 0 }], [20, { x: 4, z: 4 }]);
    const [, , c2] = segmentControlPoints(t, 0);
    const [p1, c1] = segmentControlPoints(t, 1);
    // incoming and outgoing tangents at the middle key are parallel (C1 continuity in direction)
    const inDir = [p1[0] - c2[0], p1[2] - c2[2]];
    const outDir = [c1[0] - p1[0], c1[2] - p1[2]];
    expect(inDir[0] * outDir[1] - inDir[1] * outDir[0]).toBeCloseTo(0);
    expect(inDir[0] * outDir[0] + inDir[1] * outDir[1]).toBeGreaterThan(0);
    // the corner is rounded: halfway through the first segment the curve leaves the straight edge
    expect(sampleCamera(t, 5)!.z).toBeLessThan(-0.01);
    expect(sampleCamera({ ...t, smooth: false }, 5)!.z).toBe(0);
    const path = cameraPath(t, 8);
    expect(path.length).toBe(17);
    close(path[0], [0, 64, 0]);
    close(path[16], [4, 64, 4]);
  });
});

describe('world → viewport', () => {
  it('uses the selected entity as origin, or the first key without rotation', () => {
    const t = track([0, { x: 10, y: 70, z: -5 }]);
    expect(sceneFrame(null, emptyCameraTrack())).toBeNull();
    expect(sceneFrame(null, t)).toEqual({ origin: [10, 70, -5], bodyYaw: 180 });
    expect(sceneFrame({ x: 1, y: 2, z: 3, bodyYaw: 45 }, t)).toEqual({ origin: [1, 2, 3], bodyYaw: 45 });
    close(worldToScene({ origin: [10, 70, -5], bodyYaw: 180 }, [11, 71, -7]), [1, 1, -2]);
  });

  it("puts a point in front of the entity in front of the model (model front = −Z)", () => {
    // bodyYaw 0: the entity faces south (+Z); a point 3 blocks south of it is 3 blocks in front of the model
    close(worldToScene({ origin: [0, 64, 0], bodyYaw: 0 }, [0, 64, 3]), [0, 0, -3]);
    // bodyYaw 90: faces west (−X)
    close(worldToScene({ origin: [0, 64, 0], bodyYaw: 90 }, [-3, 64, 0]), [0, 0, -3]);
  });

  it('orients the camera like Minecraft (yaw 0 = south, positive pitch = down)', () => {
    const frame = { origin: [0, 0, 0] as Vec3, bodyYaw: 180 }; // identity
    close(forward(sceneCameraEuler(frame, pose({ yaw: 0 }))), [0, 0, 1]);
    close(forward(sceneCameraEuler(frame, pose({ yaw: 90 }))), [-1, 0, 0]);
    close(forward(sceneCameraEuler(frame, pose({ yaw: 0, pitch: 90 }))), [0, -1, 0]);
    // a camera in front of an entity facing south (bodyYaw 0), looking back north at it, looks at the model's face:
    // in model space it sits at −Z and looks toward +Z
    const entityFrame = { origin: [0, 64, 0] as Vec3, bodyYaw: 0 };
    close(worldToScene(entityFrame, [0, 65, 3]), [0, 1, -3]);
    close(forward(sceneCameraEuler(entityFrame, pose({ yaw: 180 }))), [0, 0, 1]);
  });
});
