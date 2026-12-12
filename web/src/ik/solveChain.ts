// Applies FABRIK to a bone chain in the Three.js skeleton and converts the result into pose rotations.
// Each rotated bone is swung (shortest arc) so its pivot -> next pivot direction matches the solved joints;
// twist around the bone axis is preserved. The chain's root pivot never moves.
import * as THREE from 'three';
import type { BoneNode } from '../bbmodel/skeleton';
import { poseEulerFromQuaternion } from '../timeline/boneRotation';
import { fabrik, type V3 } from './fabrik';

export interface SolveResult {
  /** New pose rotation (degrees) for every rotated bone, i.e. all of `chain` except the last (the effector). */
  rotations: Record<string, [number, number, number]>;
  reached: boolean;
}

const MIN_BONE = 1e-9;

/**
 * @param chain  [root-most rotated bone, …, effector bone]; the effector's pivot is moved to `target`
 * @param target world position
 * @param current current pose rotation of a bone (degrees), to keep Euler angles continuous
 * @param pole   optional bend hint (world position): the middle joints bend towards it, see fabrik's `pole`
 *
 * Leaves the chain's objects posed with the solved rotations (so callers can keep showing them).
 */
export function solveChain(
  chain: readonly BoneNode[],
  target: THREE.Vector3,
  current: (bone: string) => readonly [number, number, number],
  pole?: THREE.Vector3,
): SolveResult | null {
  if (chain.length < 2) return null;
  chain[0].object.updateWorldMatrix(true, true);
  const pivots = chain.map((n) => n.object.getWorldPosition(new THREE.Vector3()));
  const joints = pivots.map((p) => p.toArray() as V3);
  const result = fabrik(joints, target.toArray() as V3, { pole: pole?.toArray() as V3 | undefined });
  const solved = result.joints.map((j) => new THREE.Vector3(...j));

  const rotations: SolveResult['rotations'] = {};
  const pos = new THREE.Vector3();
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  const swing = new THREE.Quaternion();
  const worldQ = new THREE.Quaternion();
  const parentQ = new THREE.Quaternion();
  for (let i = 0; i < chain.length - 1; i++) {
    const node = chain[i];
    // Current direction after the parents above have already been rotated.
    node.object.getWorldPosition(pos);
    chain[i + 1].object.getWorldPosition(from).sub(pos);
    to.copy(solved[i + 1]).sub(solved[i]);
    if (from.length() < MIN_BONE || to.length() < MIN_BONE) continue; // pivots coincide: no direction to aim
    swing.setFromUnitVectors(from.normalize(), to.normalize());
    node.object.getWorldQuaternion(worldQ);
    node.object.parent!.getWorldQuaternion(parentQ);
    node.object.quaternion.copy(parentQ.invert().multiply(swing.multiply(worldQ)));
    node.object.updateWorldMatrix(false, true);
    rotations[node.name] = poseEulerFromQuaternion(node.restQuaternion, node.object.quaternion, current(node.name));
  }
  return { rotations, reached: result.reached };
}
