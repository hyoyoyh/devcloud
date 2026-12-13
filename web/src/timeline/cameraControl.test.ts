import { describe, expect, it } from 'vitest';
import type { CameraPose } from '../protocol/packets';
import { lookAtAngles } from './cameraEvaluator';
import {
  adjustCameraFov,
  adjustCameraRoll,
  cameraBasis,
  defaultOrbitTarget,
  distanceBetween,
  dollyCamera,
  flyCamera,
  lookCamera,
  orbitCamera,
  panCamera,
} from './cameraControl';

const BASE_POSE: CameraPose = { x: 0, y: 2, z: 4, yaw: 180, pitch: 0, roll: 0, fov: 70 };

describe('cameraControl', () => {
  it('computes orthonormal basis matching Minecraft yaw/pitch conventions', () => {
    // yaw 0 = South (+Z), right = West (-X), up = +Y
    const south = cameraBasis({ yaw: 0, pitch: 0, roll: 0 });
    expect(south.forward[0]).toBeCloseTo(0, 6);
    expect(south.forward[1]).toBeCloseTo(0, 6);
    expect(south.forward[2]).toBeCloseTo(1, 6);
    expect(south.right[0]).toBeCloseTo(-1, 6);
    expect(south.right[2]).toBeCloseTo(0, 6);
    expect(south.up[1]).toBeCloseTo(1, 6);

    // yaw 90 = West (-X), right = North (-Z)
    const west = cameraBasis({ yaw: 90, pitch: 0, roll: 0 });
    expect(west.forward[0]).toBeCloseTo(-1, 6);
    expect(west.forward[2]).toBeCloseTo(0, 6);
    expect(west.right[0]).toBeCloseTo(0, 6);
    expect(west.right[2]).toBeCloseTo(-1, 6);

    // pitch +45 looks down (-Y) and forward (+Z when yaw=0)
    const down = cameraBasis({ yaw: 0, pitch: 45, roll: 0 });
    expect(down.forward[1]).toBeCloseTo(-Math.SQRT1_2, 6);
    expect(down.forward[2]).toBeCloseTo(Math.SQRT1_2, 6);
    // right·forward = 0, up·forward = 0
    const dotRF = down.right[0] * down.forward[0] + down.right[1] * down.forward[1] + down.right[2] * down.forward[2];
    const dotUF = down.up[0] * down.forward[0] + down.up[1] * down.forward[1] + down.up[2] * down.forward[2];
    expect(dotRF).toBeCloseTo(0, 6);
    expect(dotUF).toBeCloseTo(0, 6);
  });

  it('orbits around target while preserving radius and looking at target', () => {
    const target: [number, number, number] = [0, 2, 0];
    const next = orbitCamera(BASE_POSE, target, 100, 50, 0.3);
    expect(distanceBetween([next.x, next.y, next.z], target)).toBeCloseTo(4, 5);
    const aimed = lookAtAngles([next.x, next.y, next.z], target);
    expect(next.yaw).toBeCloseTo(aimed.yaw, 4);
    expect(next.pitch).toBeCloseTo(aimed.pitch, 4);
    expect(next.pitch).toBeGreaterThan(0);
  });

  it('clamps pitch during orbit and look to avoid gimbal lock', () => {
    const target: [number, number, number] = [0, 2, 0];
    const orbited = orbitCamera(BASE_POSE, target, 0, 5000, 1);
    expect(orbited.pitch).toBe(89);
    const looked = lookCamera(BASE_POSE, 0, -5000, 1);
    expect(looked.pitch).toBe(-89);
  });

  it('dollies closer and farther along the target ray within bounds', () => {
    const target: [number, number, number] = [0, 2, 0];
    const closer = dollyCamera(BASE_POSE, target, -200);
    expect(distanceBetween([closer.x, closer.y, closer.z], target)).toBeLessThan(4);
    const farther = dollyCamera(BASE_POSE, target, 200);
    expect(distanceBetween([farther.x, farther.y, farther.z], target)).toBeGreaterThan(4);
    const clamped = dollyCamera(BASE_POSE, target, -100000);
    expect(distanceBetween([clamped.x, clamped.y, clamped.z], target)).toBeCloseTo(0.35, 4);
  });

  it('pans both camera and orbit target equally in camera plane', () => {
    const target: [number, number, number] = [0, 2, 0];
    const { pose, target: nextTarget } = panCamera(BASE_POSE, target, 40, 20, 360);
    // Relative offset from target to camera is unchanged
    expect(pose.x - nextTarget[0]).toBeCloseTo(BASE_POSE.x - target[0], 5);
    expect(pose.y - nextTarget[1]).toBeCloseTo(BASE_POSE.y - target[1], 5);
    expect(pose.z - nextTarget[2]).toBeCloseTo(BASE_POSE.z - target[2], 5);
    // Facing North (-Z), right is +X; dragging right moves camera toward -X; dragging down moves camera +Y
    expect(pose.x).toBeLessThan(BASE_POSE.x);
    expect(pose.y).toBeGreaterThan(BASE_POSE.y);
  });

  it('flies along forward, right, and world up normalized by speed*dt', () => {
    // Facing South (+Z, yaw=0)
    const p: CameraPose = { x: 0, y: 10, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 70 };
    const fwd = flyCamera(p, { forward: 1, right: 0, up: 0 }, 5, 0.5);
    expect(fwd.z).toBeCloseTo(2.5, 5);
    expect(fwd.x).toBeCloseTo(0, 5);

    // Diagonal forward + right still moves at exact speed * dt
    const diag = flyCamera(p, { forward: 1, right: 1, up: 0 }, 4, 0.5);
    expect(distanceBetween([diag.x, diag.y, diag.z], [0, 10, 0])).toBeCloseTo(2, 5);
  });

  it('clamps FOV, wraps roll, and computes default orbit target from anchor', () => {
    expect(adjustCameraFov(BASE_POSE, 100).fov).toBe(120);
    expect(adjustCameraFov(BASE_POSE, -100).fov).toBe(10);
    expect(adjustCameraRoll({ ...BASE_POSE, roll: 170 }, 20).roll).toBe(-170);

    const anchorTarget = defaultOrbitTarget(BASE_POSE, { x: 10, y: 64, z: -5, bodyYaw: 0 });
    expect(anchorTarget).toEqual([10, 65.5, -5]);

    const fallbackTarget = defaultOrbitTarget({ ...BASE_POSE, x: 0, y: 2, z: 0, yaw: 0, pitch: 0 }, null);
    expect(fallbackTarget[0]).toBeCloseTo(0, 5);
    expect(fallbackTarget[1]).toBeCloseTo(2, 5);
    expect(fallbackTarget[2]).toBeCloseTo(4, 5);
  });
});
