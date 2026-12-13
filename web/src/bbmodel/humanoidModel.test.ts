import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { IDENTITY_BONE, type Anchor, type CameraPose } from '../protocol/packets';
import { sceneCameraEuler, worldToScene } from '../timeline/camera';
import { lookAtAngles, sceneToWorld } from '../timeline/cameraEvaluator';
import {
  convertHumanoidBoneSpace,
  convertHumanoidPoseMap,
  HUMANOID_BB_MODEL,
  PLAYER_MODEL_SCALE,
} from './humanoidModel';
import { buildSkeleton, PIXEL } from './skeleton';

describe('humanoidModel & AR projection parity', () => {
  it('builds all 6 vanilla humanoid bones with exact PlayerRenderer scale and right-handed chirality', () => {
    const skel = buildSkeleton(HUMANOID_BB_MODEL, [new THREE.MeshBasicMaterial()]);
    skel.object.scale.setScalar(PIXEL * PLAYER_MODEL_SCALE);
    skel.object.updateMatrixWorld(true);

    const names = skel.bones.map((b) => b.name);
    expect(names).toEqual(['head', 'body', 'right_arm', 'left_arm', 'right_leg', 'left_leg']);

    const headPos = skel.bones.find((b) => b.name === 'head')!.object.getWorldPosition(new THREE.Vector3());
    expect(headPos.y).toBeCloseTo((24 / 16) * PLAYER_MODEL_SCALE, 5);

    const rightArm = skel.bones.find((b) => b.name === 'right_arm')!.object.getWorldPosition(new THREE.Vector3());
    const leftArm = skel.bones.find((b) => b.name === 'left_arm')!.object.getWorldPosition(new THREE.Vector3());
    // Facing -Z with +Y up: right is +X, left is -X
    expect(rightArm.x).toBeGreaterThan(0);
    expect(leftArm.x).toBeLessThan(0);

    // When bodyYaw = 0 (facing South +Z in MC world), player's right arm must be to the West (-X).
    const worldRightArm = sceneToWorld({ origin: [0, 0, 0], bodyYaw: 0 }, [rightArm.x, rightArm.y, rightArm.z]);
    expect(worldRightArm[0]).toBeLessThan(0);

    skel.dispose();
  });

  it('maps HumanoidPoser protocol rotations into Y-up Three.js scene space (self-inverse)', () => {
    const proto = { ...IDENTITY_BONE, rx: -90, ry: 25, rz: -15, px: 3, py: 2, pz: -1 };
    const sceneBone = convertHumanoidBoneSpace(proto);
    expect(sceneBone).toEqual({ ...IDENTITY_BONE, rx: 90, ry: -25, rz: -15, px: -3, py: 2, pz: -1 });
    expect(convertHumanoidBoneSpace(sceneBone)).toEqual(proto);

    // Raising right_arm forward in MC (HumanoidPoser rx = -90) swings hanging arm (-Y) forward toward -Z in scene space
    const skel = buildSkeleton(HUMANOID_BB_MODEL, [new THREE.MeshBasicMaterial()]);
    skel.applyPose(convertHumanoidPoseMap({ right_arm: { ...IDENTITY_BONE, rx: -90 } }));
    skel.object.updateMatrixWorld(true);
    const arm = skel.bones.find((b) => b.name === 'right_arm')!.object;
    const handDir = new THREE.Vector3(0, -1, 0).applyQuaternion(arm.quaternion);
    expect(handDir.z).toBeCloseTo(-1, 5);
    expect(handDir.y).toBeCloseTo(0, 5);

    skel.dispose();
  });

  it('projects the AR bone pivot to exact screen center (0, 0) when the MC camera aims at it', () => {
    const anchor: Anchor = { x: 120.5, y: 65, z: -42.25, bodyYaw: 37 };
    const sceneF = { origin: [anchor.x, anchor.y, anchor.z] as [number, number, number], bodyYaw: anchor.bodyYaw };

    const skel = buildSkeleton(HUMANOID_BB_MODEL, [new THREE.MeshBasicMaterial()]);
    skel.object.scale.setScalar(PIXEL * PLAYER_MODEL_SCALE);
    skel.object.updateMatrixWorld(true);

    const armScene = skel.bones.find((b) => b.name === 'right_arm')!.object.getWorldPosition(new THREE.Vector3());
    const armWorld = sceneToWorld(sceneF, [armScene.x, armScene.y, armScene.z]);

    // Place Minecraft camera at an arbitrary world offset looking straight at armWorld
    const camWorld: [number, number, number] = [anchor.x + 3.2, anchor.y + 2.4, anchor.z + 4.1];
    const { yaw, pitch } = lookAtAngles(camWorld, armWorld);
    const camPose: CameraPose = { x: camWorld[0], y: camWorld[1], z: camWorld[2], yaw, pitch, roll: 12, fov: 70 };

    // Synchronize Three.js AR camera identically to InGameArOverlay.tsx
    const arCam = new THREE.PerspectiveCamera(camPose.fov, 16 / 9, 0.05, 500);
    arCam.rotation.order = 'YXZ';
    const [cx, cy, cz] = worldToScene(sceneF, [camPose.x, camPose.y, camPose.z]);
    const [rx, ry, rz] = sceneCameraEuler(sceneF, camPose);
    arCam.position.set(cx, cy, cz);
    arCam.rotation.set(rx, ry, rz, 'YXZ');
    arCam.updateMatrixWorld(true);
    arCam.updateProjectionMatrix();

    const ndc = armScene.clone().project(arCam);
    expect(ndc.x).toBeCloseTo(0, 4);
    expect(ndc.y).toBeCloseTo(0, 4);
    expect(ndc.z).toBeGreaterThan(-1);
    expect(ndc.z).toBeLessThan(1);

    skel.dispose();
  });
});
