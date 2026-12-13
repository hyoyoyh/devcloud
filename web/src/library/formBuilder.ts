import * as THREE from 'three';
import { boneNames } from '../bbmodel/parser';
import { buildSkeleton, disposeMaterials, eulerQuaternion, loadMaterials, type Skeleton } from '../bbmodel/skeleton';
import type { BbModel } from '../bbmodel/types';
import type { PoseMap } from '../hooks/usePoseLoop';
import type { FormNode } from '../studio/types';
import { templateBbModel } from './templates';

export interface BuiltForm {
  object: THREE.Group;
  skeleton: Skeleton;
  boneList: string[];
  applyPose(pose: PoseMap): void;
  dispose(): void;
}

/** Resolves the BbModel for a FormNode, applying textureOverride when present. */
export function resolveFormBbModel(node: FormNode, customModels: ReadonlyMap<string, BbModel>): BbModel {
  const base =
    node.modelType === 'bbmodel' ? (customModels.get(node.modelId) ?? templateBbModel({ ...node, modelType: 'player', modelId: 'player' })) : templateBbModel(node);
  if (!node.textureOverride) return base;
  const textures = base.textures.length > 0
    ? base.textures.map((t, i) => (i === 0 ? { ...t, source: node.textureOverride! } : t))
    : [{ source: node.textureOverride, uvWidth: 64, uvHeight: 64 }];
  return { ...base, textures };
}

/** Lists valid poseable bone names of a FormNode. */
export function formBoneNames(node: FormNode, customModels: ReadonlyMap<string, BbModel>): string[] {
  return boneNames(resolveFormBbModel(node, customModels).root);
}

/**
 * Recursively builds a Three.js object tree for a FormNode and all of its attached `children`.
 * Each child is mounted directly onto its parent's `attachBone` Group (or root if missing) with
 * inverse pixel scaling (16x) so it inherits the parent bone's pivot, rotation, and animation.
 */
export function buildFormObject(
  node: FormNode,
  customModels: ReadonlyMap<string, BbModel>,
  onTextureLoad?: () => void,
  maxDepth = 4,
): BuiltForm {
  const bb = resolveFormBbModel(node, customModels);
  const materials = loadMaterials(bb, onTextureLoad);
  const skeleton = buildSkeleton(bb, materials);
  skeleton.applyPose(node.basePose);

  const builtChildren: BuiltForm[] = [];
  if (maxDepth > 0 && node.children.length > 0) {
    for (const child of node.children) {
      const childBuilt = buildFormObject(child, customModels, onTextureLoad, maxDepth - 1);
      builtChildren.push(childBuilt);

      const mount = new THREE.Group();
      mount.name = `attach:${child.id}`;
      const [ox, oy, oz] = child.attachOffset ?? [0, 0, 0];
      const [rx, ry, rz] = child.attachRotation ?? [0, 0, 0];
      const [sx, sy, sz] = child.attachScale ?? [1, 1, 1];

      const parentBone = child.attachBone ? skeleton.bones.find((b) => b.name === child.attachBone) : undefined;
      if (parentBone) {
        // Inside skeleton.object (scaled by 1/16): positions are in model pixels, so child (which is in blocks) scales by 16.
        mount.position.set(ox, oy, oz);
        mount.quaternion.copy(eulerQuaternion(rx, ry, rz));
        mount.scale.set(sx * 16, sy * 16, sz * 16);
        mount.add(childBuilt.object);
        parentBone.object.add(mount);
      } else {
        mount.position.set(ox / 16, oy / 16, oz / 16);
        mount.quaternion.copy(eulerQuaternion(rx, ry, rz));
        mount.scale.set(sx, sy, sz);
        mount.add(childBuilt.object);
        skeleton.object.add(mount);
      }
    }
  }

  return {
    object: skeleton.object,
    skeleton,
    boneList: boneNames(bb.root),
    applyPose(pose: PoseMap) {
      skeleton.applyPose(pose);
    },
    dispose() {
      for (const c of builtChildren) c.dispose();
      skeleton.dispose();
      disposeMaterials(materials);
    },
  };
}
