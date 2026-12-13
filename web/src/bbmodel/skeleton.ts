// BbModel -> Three.js object tree. The same matrices as mod/.../bbmodel/BbPose.java:
//   bone: T(o + p) · R(rest) · R(pose) · S · T(-o)      cube: T(o) · R(rot) · T(-o)      R(x,y,z) = Rz · Ry · Rx
// bbmodel origins are absolute, so each bone is nested at (origin - parentOrigin) and its children are laid out
// relative to its own pivot; that yields the same world matrices as the flat chain above.
// No axis flips: bbmodel, Minecraft model space and Three.js are all right-handed, Y up. Scene units are blocks.
import * as THREE from 'three';
import { bakeFaces } from './mesh';
import type { BbGroup, BbModel, Vec3 } from './types';
import type { Bone } from '../protocol/packets';

const DEG = Math.PI / 180;

/** Pixels -> blocks. */
export const PIXEL = 1 / 16;

export interface BoneNode {
  name: string;
  object: THREE.Group;
  /** Position relative to the parent bone's pivot at rest (origin - parentOrigin). */
  restPosition: THREE.Vector3;
  restQuaternion: THREE.Quaternion;
}

export interface Skeleton {
  /** Add this to the scene; already scaled to blocks and offset for java_block models. */
  object: THREE.Group;
  /** All bone nodes, parents before children. Bones that share a name all follow that name's pose. */
  bones: BoneNode[];
  /** Resets every bone to its rest pose, then applies the transforms in `pose` (by bone name). */
  applyPose(pose: Readonly<Record<string, Bone>>): void;
  dispose(): void;
}

/** Euler angles in degrees, Z·Y·X order (Three's 'ZYX'; vanilla ModelPart and Blockbench use the same). */
export function eulerQuaternion(rx: number, ry: number, rz: number, target = new THREE.Quaternion()): THREE.Quaternion {
  return target.setFromEuler(new THREE.Euler(rx * DEG, ry * DEG, rz * DEG, 'ZYX'));
}

/**
 * @param materials one per model texture (index = face texture); a missing entry makes those faces invisible,
 *        like a texture that failed to load in the mod.
 */
export function buildSkeleton(model: BbModel, materials: ReadonlyArray<THREE.Material | undefined>): Skeleton {
  const object = new THREE.Group();
  object.scale.setScalar(PIXEL);
  const inner = new THREE.Group();
  if (model.format === 'java_block') inner.position.set(-8, 0, -8); // authored in 0..16 instead of centred on 0
  object.add(inner);

  const hidden = new THREE.MeshBasicMaterial({ visible: false });
  const slots = model.textures.map((_, i) => materials[i] ?? hidden);
  const geometries: THREE.BufferGeometry[] = [];
  const bones: BoneNode[] = [];

  const build = (group: BbGroup, parent: THREE.Object3D, parentOrigin: Vec3) => {
    const o = group.origin;
    const node = new THREE.Group();
    node.name = group.name;
    const restPosition = new THREE.Vector3(o[0] - parentOrigin[0], o[1] - parentOrigin[1], o[2] - parentOrigin[2]);
    const restQuaternion = eulerQuaternion(group.rotation[0], group.rotation[1], group.rotation[2]);
    node.position.copy(restPosition);
    node.quaternion.copy(restQuaternion);
    parent.add(node);
    if (group.name) bones.push({ name: group.name, object: node, restPosition, restQuaternion });

    for (const cube of group.cubes) {
      const faces = bakeFaces(cube, model);
      if (faces.length === 0) continue;
      const c = cube.origin;
      const positions: number[] = [];
      const normals: number[] = [];
      const uvs: number[] = [];
      const index: number[] = [];
      const geometry = new THREE.BufferGeometry();
      faces.forEach((face, f) => {
        for (let k = 0; k < 4; k++) {
          positions.push(face.corners[k * 3] - c[0], face.corners[k * 3 + 1] - c[1], face.corners[k * 3 + 2] - c[2]);
          normals.push(...face.normal);
          uvs.push(face.uv[k * 2], face.uv[k * 2 + 1]);
        }
        const base = f * 4; // corners are TL, TR, BR, BL
        geometry.addGroup(index.length, 6, face.texture);
        index.push(base, base + 3, base + 2, base, base + 2, base + 1);
      });
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geometry.setIndex(index);
      geometries.push(geometry);

      const mesh = new THREE.Mesh(geometry, slots);
      mesh.position.set(c[0] - o[0], c[1] - o[1], c[2] - o[2]);
      eulerQuaternion(cube.rotation[0], cube.rotation[1], cube.rotation[2], mesh.quaternion);
      node.add(mesh);
    }

    // Arbitrary triangle/quad faces (e.g. BBS .bobj meshes) — batched by texture into 1 draw call per texture!
    if (group.rawFaces && group.rawFaces.length > 0) {
      const byTex = new Map<number, typeof group.rawFaces>();
      for (const face of group.rawFaces) {
        const texIdx = face.texture >= 0 && face.texture < slots.length ? face.texture : 0;
        let bucket = byTex.get(texIdx);
        if (!bucket) {
          bucket = [];
          byTex.set(texIdx, bucket);
        }
        bucket.push(face);
      }
      const positions: number[] = [];
      const normals: number[] = [];
      const uvs: number[] = [];
      const index: number[] = [];
      const geometry = new THREE.BufferGeometry();
      let vertCount = 0;

      for (const [texIdx, texFaces] of byTex) {
        const groupStart = index.length;
        for (const face of texFaces) {
          const c = face.corners;
          const isTri =
            Math.abs(c[9] - c[6]) < 1e-5 &&
            Math.abs(c[10] - c[7]) < 1e-5 &&
            Math.abs(c[11] - c[8]) < 1e-5;
          const count = isTri ? 3 : 4;
          const base = vertCount;
          for (let k = 0; k < count; k++) {
            positions.push(c[k * 3] - o[0], c[k * 3 + 1] - o[1], c[k * 3 + 2] - o[2]);
            normals.push(face.normal[0], face.normal[1], face.normal[2]);
            uvs.push(face.uv[k * 2], face.uv[k * 2 + 1]);
          }
          vertCount += count;
          if (isTri) {
            index.push(base, base + 1, base + 2);
          } else {
            index.push(base, base + 1, base + 2, base, base + 2, base + 3);
          }
        }
        const groupCount = index.length - groupStart;
        if (groupCount > 0) {
          geometry.addGroup(groupStart, groupCount, texIdx);
        }
      }

      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geometry.setIndex(index);
      geometries.push(geometry);

      const mesh = new THREE.Mesh(geometry, slots);
      node.add(mesh);
    }

    for (const child of group.children) build(child, node, o);
  };
  build(model.root, inner, [0, 0, 0]);

  const poseQuat = new THREE.Quaternion();
  return {
    object,
    bones,
    applyPose(pose) {
      for (const b of bones) {
        const t = pose[b.name];
        if (!t) {
          b.object.position.copy(b.restPosition);
          b.object.quaternion.copy(b.restQuaternion);
          b.object.scale.set(1, 1, 1);
          continue;
        }
        b.object.position.set(b.restPosition.x + t.px, b.restPosition.y + t.py, b.restPosition.z + t.pz);
        b.object.quaternion.copy(b.restQuaternion).multiply(eulerQuaternion(t.rx, t.ry, t.rz, poseQuat));
        b.object.scale.set(t.sx, t.sy, t.sz);
      }
    },
    dispose() {
      geometries.forEach((g) => g.dispose());
      hidden.dispose();
    },
  };
}

/** Embedded textures as unlit-by-default-looking, nearest-filtered, alpha-cut materials (cutout like the mod). */
export function loadMaterials(model: BbModel, onLoad?: () => void): THREE.Material[] {
  const loader = new THREE.TextureLoader();
  return model.textures.map((t) => {
    if (!t.source) return new THREE.MeshBasicMaterial({ visible: false });
    const texture = loader.load(t.source, onLoad);
    texture.flipY = false; // v is measured downwards in bbmodel and in Minecraft: keep the same formula
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    return new THREE.MeshLambertMaterial({ map: texture, side: THREE.DoubleSide, alphaTest: 0.5, transparent: true });
  });
}

export function disposeMaterials(materials: THREE.Material[]): void {
  for (const m of materials) {
    (m as THREE.MeshLambertMaterial).map?.dispose();
    m.dispose();
  }
}
