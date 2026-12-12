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

describe('pole target', () => {
  const sideOf = (joint: V3, root: V3, target: V3, pole: V3) => {
    const u = new THREE.Vector3(...target).sub(new THREE.Vector3(...root)).normalize();
    const off = (p: V3) => {
      const rel = new THREE.Vector3(...p).sub(new THREE.Vector3(...root));
      return rel.sub(u.clone().multiplyScalar(rel.dot(u)));
    };
    return off(joint).dot(off(pole));
  };
  const root: V3 = [0, 0, 0];

  it('bends a straight chain towards the pole on either side, and still reaches the target', () => {
    const straight: V3[] = [root, [0, 1, 0], [0, 2, 0]];
    const target: V3 = [0, 1.4, 0]; // closer than full reach: the chain has to fold
    for (const pole of [[1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1]] as V3[]) {
      const r = fabrik(straight, target, { pole });
      expect(r.reached).toBe(true);
      expect(vdist(r.joints[2], target)).toBeLessThan(1e-4);
      expect(vdist(r.joints[0], r.joints[1])).toBeCloseTo(1, 5);
      expect(vdist(r.joints[1], r.joints[2])).toBeCloseTo(1, 5);
      expect(sideOf(r.joints[1], root, target, pole)).toBeGreaterThan(0.1);
    }
  });

  it('flips an elbow that is on the wrong side, and leaves one on the right side alone', () => {
    const bent: V3[] = [root, [-0.8, 0.8, 0], [0, 1.6, 0]]; // elbow at -x
    const target: V3 = [0.2, 1.3, 0];
    const flipped = fabrik(bent, target, { pole: [2, 0.7, 0] });
    expect(flipped.joints[1][0]).toBeGreaterThan(0);
    const kept = fabrik(bent, target, { pole: [-2, 0.7, 0] });
    expect(kept.joints[1][0]).toBeLessThan(0);
  });

  it('without a pole the straight-chain case is unchanged (no behaviour change for existing callers)', () => {
    const r = fabrik([root, [0, 1, 0], [0, 2, 0]], [0, 1.4, 0]);
    expect(r.joints[1][0]).toBeCloseTo(0, 9); // collinear stays collinear: exactly the case a pole fixes
  });

  it('works on longer chains, ignores a pole on the axis, and moves the elbow even if the effector is already on target', () => {
    const chain: V3[] = [root, [0, 1, 0], [0, 2, 0], [0, 3, 0]];
    const r = fabrik(chain, [0, 2.2, 0], { pole: [0, 1, 2] });
    expect(r.reached).toBe(true);
    // The arch stays in the pole plane (x = 0) and on the pole's side.
    for (const j of r.joints) expect(Math.abs(j[0])).toBeLessThan(1e-6); // plane through the Y axis and the +Z pole: x = 0
    expect(r.joints[1][2]).toBeGreaterThan(0);
    expect(r.joints[2][2]).toBeGreaterThan(0);
    // pole on the root->target axis has no direction: falls back to plain FABRIK (identical result, no NaN)
    const degenerate = fabrik(chain, [0, 2.2, 0], { pole: [0, 5, 0] });
    expect(degenerate.joints).toEqual(fabrik(chain, [0, 2.2, 0]).joints);
    expect(degenerate.joints.flat().every(Number.isFinite)).toBe(true);
    const bent: V3[] = [root, [-0.8, 0.8, 0], [0, 1.6, 0]];
    const same = fabrik(bent, bent[2], { pole: [2, 0.8, 0] });
    expect(same.joints[1][0]).toBeGreaterThan(0); // pole drag with a stationary target
    expect(vdist(same.joints[2], bent[2])).toBeLessThan(1e-4);
  });

  it('partial strength blends the side instead of snapping', () => {
    const bent: V3[] = [root, [-0.8, 0.8, 0], [0, 1.6, 0]];
    const r = fabrik(bent, [0.2, 1.3, 0], { pole: [2, 0.7, 0], poleStrength: 0 });
    expect(r.joints[1][0]).toBeLessThan(0); // strength 0 = no nudge
  });
});

describe('solveChain with a pole on the arm_rig skeleton', () => {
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

  it('puts the middle joint on the pole side for opposite poles, with the hand on the target both times', () => {
    skeleton.applyPose({});
    const root = worldOf('body');
    const target = worldOf('hand').add(new THREE.Vector3(0.1, 0.05, 0));
    const axis = target.clone().sub(root).normalize();
    const elbowSides = [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)].map((dir) => {
      skeleton.applyPose({});
      const pole = root.clone().add(target).multiplyScalar(0.5).addScaledVector(dir, 0.6);
      const res = solveChain(['body', 'arm', 'hand'].map(node), target, () => [0, 0, 0], pole)!;
      skeleton.applyPose(toPose(res.rotations));
      expect(worldOf('hand').distanceTo(target)).toBeLessThan(1e-3);
      const off = worldOf('arm').sub(root);
      off.sub(axis.clone().multiplyScalar(off.dot(axis)));
      expect(off.dot(dir)).toBeGreaterThan(0.05); // on the pole's side
      return Math.sign(off.z);
    });
    expect(elbowSides).toEqual([1, -1]);
  });
});
