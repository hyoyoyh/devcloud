import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { parseBbModel } from '../bbmodel/parser';
import { buildSkeleton } from '../bbmodel/skeleton';
import { IDENTITY_BONE, type Bone } from '../protocol/packets';
import { bonePath, ikChain, maxRotated } from './chain';
import { fabrik, vdist, type V3 } from './fabrik';
import { solveChain } from './solveChain';
import fixture from '../../../docs/fixtures/arm_rig.bbmodel?raw';

const model = parseBbModel(fixture);

describe('fabrik', () => {
  const chain: V3[] = [[0, 0, 0], [0, 2, 0], [0, 3, 0], [0, 4.5, 0]]; // lengths 2, 1, 1.5

  it('reaches a reachable target, keeps segment lengths and the pinned root', () => {
    const target: V3 = [2, 2, 1.5];
    const r = fabrik(chain, target);
    expect(r.reached).toBe(true);
    expect(vdist(r.joints[3], target)).toBeLessThan(1e-4);
    expect(r.joints[0]).toEqual([0, 0, 0]);
    [2, 1, 1.5].forEach((len, i) => expect(vdist(r.joints[i], r.joints[i + 1])).toBeCloseTo(len, 6));
  });

  it('stretches straight towards an unreachable target', () => {
    const r = fabrik(chain, [10, 0, 0]);
    expect(r.reached).toBe(false);
    expect(r.joints[3][0]).toBeCloseTo(4.5, 6);
    expect(Math.abs(r.joints[3][1]) + Math.abs(r.joints[3][2])).toBeLessThan(1e-9);
    expect(vdist(r.joints[1], r.joints[2])).toBeCloseTo(1, 6);
  });

  it('is a no-op when the effector is already on the target', () => {
    const r = fabrik(chain, chain[3]);
    expect(r.iterations).toBe(0);
    expect(r.joints).toEqual(chain);
  });

  it('survives coincident joints and degenerate chains', () => {
    const r = fabrik([[0, 0, 0], [0, 0, 0], [1, 0, 0]], [0, 1, 0]);
    expect(r.joints.flat().every(Number.isFinite)).toBe(true);
    expect(fabrik([[1, 2, 3]], [0, 0, 0]).joints).toEqual([[1, 2, 3]]);
  });
});

describe('chain selection', () => {
  it('walks the named hierarchy', () => {
    expect(bonePath(model.root, 'hand')).toEqual(['body', 'arm', 'hand']);
    expect(bonePath(model.root, 'nope')).toBeNull();
    expect(ikChain(model.root, 'hand', 1)).toEqual(['arm', 'hand']);
    expect(ikChain(model.root, 'hand', 2)).toEqual(['body', 'arm', 'hand']);
    expect(ikChain(model.root, 'hand', 9)).toEqual(['body', 'arm', 'hand']); // runs out of parents
    expect(maxRotated(model.root, 'hand')).toBe(2);
    expect(maxRotated(model.root, 'body')).toBe(0);
  });
});

describe('solveChain on the arm_rig skeleton', () => {
  const skeleton = buildSkeleton(model, []);
  const node = (name: string) => skeleton.bones.find((b) => b.name === name)!;
  const worldOf = (name: string) => {
    skeleton.object.updateMatrixWorld(true);
    return node(name).object.getWorldPosition(new THREE.Vector3());
  };
  const toPose = (rot: Record<string, [number, number, number]>) => {
    const pose: Record<string, Bone> = {};
    for (const [n, [rx, ry, rz]] of Object.entries(rot)) pose[n] = { ...IDENTITY_BONE, rx, ry, rz };
    return pose;
  };

  it('moves the hand pivot onto a reachable target; applying the returned poses reproduces it', () => {
    skeleton.applyPose({});
    const start = worldOf('hand');
    const target = start.clone().add(new THREE.Vector3(0.15, 0.2, -0.1)); // blocks
    const res = solveChain(['body', 'arm', 'hand'].map(node), target, () => [0, 0, 0])!;
    expect(res.reached).toBe(true);
    expect(Object.keys(res.rotations)).toEqual(['body', 'arm']);
    // independent check: rebuild the pose purely from the reported Euler angles
    skeleton.applyPose(toPose(res.rotations));
    expect(worldOf('hand').distanceTo(target)).toBeLessThan(1e-3);
  });

  it('keeps the chain root pivot and the bone lengths', () => {
    skeleton.applyPose({});
    const rootBefore = worldOf('body');
    const lenBefore = worldOf('arm').distanceTo(worldOf('hand'));
    const target = worldOf('hand').add(new THREE.Vector3(-0.1, 0.1, 0.1));
    const res = solveChain(['body', 'arm', 'hand'].map(node), target, () => [0, 0, 0])!;
    skeleton.applyPose(toPose(res.rotations));
    expect(worldOf('body').distanceTo(rootBefore)).toBeLessThan(1e-6);
    expect(worldOf('arm').distanceTo(worldOf('hand'))).toBeCloseTo(lenBefore, 5);
  });

  it('points the chain at an unreachable target', () => {
    skeleton.applyPose({});
    const far = new THREE.Vector3(5, 1.0, 0);
    const res = solveChain(['arm', 'hand'].map(node), far, () => [0, 0, 0])!;
    expect(res.reached).toBe(false);
    skeleton.applyPose(toPose(res.rotations));
    const dir = worldOf('hand').sub(worldOf('arm')).normalize();
    expect(dir.dot(far.clone().sub(worldOf('arm')).normalize())).toBeGreaterThan(0.9999);
  });

  it('refuses a chain with nothing to rotate', () => {
    expect(solveChain([node('hand')], new THREE.Vector3(), () => [0, 0, 0])).toBeNull();
  });
});
