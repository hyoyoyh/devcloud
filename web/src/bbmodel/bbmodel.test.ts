import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { IDENTITY_BONE, type Bone } from '../protocol/packets';
import { bakeFaces } from './mesh';
import { boneNames, parseBbModel } from './parser';
import { buildSkeleton } from './skeleton';
import fixture from '../../../docs/fixtures/arm_rig.bbmodel?raw';

// Same fixture and the same expected numbers as mod/.../BbModelGoldenTest.java
// (reference values computed independently with plain Rz·Ry·Rx matrices).
const model = parseBbModel(fixture);

const pose = (b: Partial<Bone>): Bone => ({ ...IDENTITY_BONE, ...b });

/** World position of a model-pixel point given in the model's absolute coordinates. */
function world(skeleton: ReturnType<typeof buildSkeleton>, pose: Record<string, Bone>, bone: string, point: [number, number, number]) {
  skeleton.applyPose(pose);
  skeleton.object.updateMatrixWorld(true);
  const node = skeleton.bones.find((b) => b.name === bone)!;
  // Point in the bone's pivot frame: absolute coordinate minus the bone's absolute origin (the sum of rest offsets).
  let origin = new THREE.Vector3();
  for (let o: THREE.Object3D | null = node.object; o && o !== skeleton.object; o = o.parent) {
    const n = skeleton.bones.find((b) => b.object === o);
    if (n) origin = origin.add(n.restPosition);
  }
  const local = new THREE.Vector3(...point).sub(origin);
  return local.applyMatrix4(node.object.matrixWorld).multiplyScalar(16); // blocks -> pixels
}

function expectPoint(actual: THREE.Vector3, [x, y, z]: [number, number, number]) {
  expect(actual.x).toBeCloseTo(x, 3);
  expect(actual.y).toBeCloseTo(y, 3);
  expect(actual.z).toBeCloseTo(z, 3);
}

describe('bbmodel parser', () => {
  it('reads the bone tree, cubes and the embedded texture', () => {
    expect(boneNames(model.root)).toEqual(['body', 'arm', 'hand']);
    const arm = model.root.children[0].children[0];
    expect(arm.origin).toEqual([6, 22, 0]);
    expect(arm.rotation).toEqual([0, 0, 10]);
    expect(model.root.cubes).toHaveLength(1); // top-level cube stays in the unnamed root
    expect(model.textures[0].uvWidth).toBe(16);
    expect(model.textures[0].source.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('supports Blockbench 5 separate "groups" and rejects garbage', () => {
    const bb5 = parseBbModel(
      JSON.stringify({
        elements: [{ uuid: 'c', type: 'cube', from: [0, 0, 0], to: [1, 1, 1], origin: [0, 0, 0], faces: {} }],
        groups: [{ uuid: 'g', name: 'head', origin: [0, 24, 0], rotation: [0, 0, 10] }],
        outliner: [{ uuid: 'g', children: ['c'] }],
      }),
    );
    expect(bb5.root.children[0]).toMatchObject({ name: 'head', rotation: [0, 0, 10] });
    expect(bb5.root.children[0].cubes).toHaveLength(1);
    expect(() => parseBbModel('not json {')).toThrow(/invalid \.bbmodel/);
  });
});

describe('mesh baking', () => {
  const torso = model.root.children[0].cubes[0];

  it('matches the Java corner order and UV rules', () => {
    const faces = bakeFaces(torso, model);
    const north = faces.find((f) => f.normal[2] === -1)!;
    expect(north.corners).toEqual([4, 24, -2, -4, 24, -2, -4, 12, -2, 4, 12, -2]);
    expect(north.uv).toEqual([0.25, 0.125, 0.75, 0.125, 0.75, 0.875, 0.25, 0.875]);
    const up = faces.find((f) => f.normal[1] === 1)!; // rotation 90
    expect(up.corners).toEqual([-4, 24, -2, 4, 24, -2, 4, 24, 2, -4, 24, 2]);
    expect(up.uv).toEqual([0.25, 0.125, 0.25, 0, 0.75, 0, 0.75, 0.125]);
  });

  it('inflates every face', () => {
    const armCube = model.root.children[0].children[0].cubes[0];
    const south = bakeFaces(armCube, model).find((f) => f.normal[2] === 1)!;
    expect(south.corners).toEqual([3.75, 24.25, 2.25, 8.25, 24.25, 2.25, 8.25, 11.75, 2.25, 3.75, 11.75, 2.25]);
  });

  it('derives box-UV faces from uv_offset', () => {
    const boxCube = model.root.cubes[0]; // 2 x 4 x 2 at uv_offset (0, 0)
    const faces = bakeFaces(boxCube, model);
    expect(faces).toHaveLength(6);
    const north = faces.find((f) => f.normal[2] === -1)!;
    expect(north.uv).toEqual([2 / 16, 2 / 16, 4 / 16, 2 / 16, 4 / 16, 6 / 16, 2 / 16, 6 / 16]);
  });
});

describe('skeleton (same golden numbers as the mod)', () => {
  const skeleton = buildSkeleton(model, []);

  it('poses a child bone through its parent chain', () => {
    const p = world(skeleton, { arm: pose({ rx: 90, ry: 20, py: 1 }) }, 'arm', [6, 12, 0]);
    expectPoint(p, [2.63176, 22.40609, -9.39693]);
  });

  it('combines rotation, position and scale over three levels', () => {
    const p = world(
      skeleton,
      {
        body: pose({ rz: 15 }),
        arm: pose({ rx: 10, px: 1 }),
        hand: pose({ rz: 45, sx: 2, sy: 2, sz: 2 }),
      },
      'hand',
      [7, 10, 1],
    );
    expectPoint(p, [12.91577, 14.76162, -0.01244]);
  });

  it('puts a rotated cube around its own origin', () => {
    skeleton.applyPose({});
    skeleton.object.updateMatrixWorld(true);
    const hand = skeleton.bones.find((b) => b.name === 'hand')!;
    const cuff = hand.object.children[0] as THREE.Mesh;
    const geometry = cuff.geometry as THREE.BufferGeometry;
    // world position of the cuff corner (7, 12, 1): find the vertex that sits at it before the cube rotation
    const pos = geometry.getAttribute('position');
    let found = false;
    for (let i = 0; i < pos.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(pos, i);
      if (Math.abs(v.x - 1) < 1e-6 && Math.abs(v.y) < 1e-6 && Math.abs(v.z - 1) < 1e-6) {
        cuff.updateWorldMatrix(true, false);
        expectPoint(v.applyMatrix4(cuff.matrixWorld).multiplyScalar(16), [9.08175, 12.38913, 0.36603]);
        found = true;
        break;
      }
    }
    expect(found).toBe(true);
  });

  it('restores the rest pose for bones that are no longer posed', () => {
    skeleton.applyPose({ arm: pose({ rx: 45 }) });
    skeleton.applyPose({});
    const arm = skeleton.bones.find((b) => b.name === 'arm')!;
    expect(arm.object.quaternion.angleTo(arm.restQuaternion)).toBe(0);
    expect(arm.object.position.toArray()).toEqual(arm.restPosition.toArray());
  });
});
