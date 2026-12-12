// Gizmo <-> pose conversion: TransformControls rotates the bone's Three.js object; the pose stores Euler degrees
// (Z·Y·X order, relative to the rest rotation) that the mod applies. See bbmodel/skeleton.ts for the matrices.
import * as THREE from 'three';
import { eulerQuaternion } from '../bbmodel/skeleton';

const RAD = 180 / Math.PI;

const wrap180 = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
const angleDistance = (a: number, b: number) => Math.abs(wrap180(a - b));

/**
 * Pose rotation (degrees) that, applied on top of `rest`, gives `bone` (the object's quaternion after dragging).
 * An Euler triple has a second representation of the same rotation, (x+180, 180-y, z+180); `ref` (the current pose
 * rotation) picks the one closest to what the user had, so sliders and keyframe interpolation do not flip.
 */
export function poseEulerFromQuaternion(
  rest: THREE.Quaternion,
  bone: THREE.Quaternion,
  ref: readonly [number, number, number],
): [number, number, number] {
  const local = rest.clone().invert().multiply(bone);
  const e = new THREE.Euler().setFromQuaternion(local, 'ZYX');
  const a: [number, number, number] = [e.x * RAD, e.y * RAD, e.z * RAD];
  const b: [number, number, number] = [a[0] + 180, 180 - a[1], a[2] + 180];
  const cost = (c: readonly number[]) => angleDistance(c[0], ref[0]) + angleDistance(c[1], ref[1]) + angleDistance(c[2], ref[2]);
  const best = cost(a) <= cost(b) ? a : b;
  // Express each angle as ref + shortest delta so that continuous dragging never jumps by 360°.
  return best.map((v, i) => ref[i] + wrap180(v - ref[i])) as [number, number, number];
}

/** Inverse of poseEulerFromQuaternion, for tests and for consistency checks. */
export function boneQuaternion(rest: THREE.Quaternion, rx: number, ry: number, rz: number): THREE.Quaternion {
  return rest.clone().multiply(eulerQuaternion(rx, ry, rz));
}
