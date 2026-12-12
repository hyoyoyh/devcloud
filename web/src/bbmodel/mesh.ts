// BbModel -> quads. Same corner order, normals and UV rules as mod/.../bbmodel/BbMesh.java:
// corners are top-left, top-right, bottom-right, bottom-left as seen from outside the face; UVs are normalised
// by the texture's uv size with v measured downwards (use textures with flipY = false).
import type { BbCube, BbModel, Vec3 } from './types';
import { FACE_DIRS } from './types';

export interface MeshFace {
  texture: number;
  /** 4 corners × xyz, model pixels, before the cube's own rotation. */
  corners: number[];
  normal: Vec3;
  /** 4 corners × uv, normalised. */
  uv: number[];
}

export function bakeFaces(cube: BbCube, model: BbModel): MeshFace[] {
  const g = cube.inflate;
  const x1 = Math.min(cube.from[0], cube.to[0]) - g, x2 = Math.max(cube.from[0], cube.to[0]) + g;
  const y1 = Math.min(cube.from[1], cube.to[1]) - g, y2 = Math.max(cube.from[1], cube.to[1]) + g;
  const z1 = Math.min(cube.from[2], cube.to[2]) - g, z2 = Math.max(cube.from[2], cube.to[2]) + g;

  const out: MeshFace[] = [];
  FACE_DIRS.forEach((dir, i) => {
    const face = cube.faces[i];
    if (!face || face.texture < 0 || face.texture >= model.textures.length) return;
    let corners: number[];
    let normal: Vec3;
    switch (dir) {
      case 'north': corners = [x2, y2, z1, x1, y2, z1, x1, y1, z1, x2, y1, z1]; normal = [0, 0, -1]; break;
      case 'south': corners = [x1, y2, z2, x2, y2, z2, x2, y1, z2, x1, y1, z2]; normal = [0, 0, 1]; break;
      case 'east': corners = [x2, y2, z2, x2, y2, z1, x2, y1, z1, x2, y1, z2]; normal = [1, 0, 0]; break;
      case 'west': corners = [x1, y2, z1, x1, y2, z2, x1, y1, z2, x1, y1, z1]; normal = [-1, 0, 0]; break;
      case 'up': corners = [x1, y2, z1, x2, y2, z1, x2, y2, z2, x1, y2, z2]; normal = [0, 1, 0]; break;
      case 'down': corners = [x1, y1, z2, x2, y1, z2, x2, y1, z1, x1, y1, z1]; normal = [0, -1, 0]; break;
    }
    const tex = model.textures[face.texture];
    const u1 = face.u1 / tex.uvWidth, u2 = face.u2 / tex.uvWidth;
    const v1 = face.v1 / tex.uvHeight, v2 = face.v2 / tex.uvHeight;
    const corner = [u1, v1, u2, v1, u2, v2, u1, v2];
    const shift = mod(Math.trunc(face.rotation / 90), 4); // texture rotated clockwise
    const uv: number[] = [];
    for (let k = 0; k < 4; k++) {
      const src = mod(k - shift, 4);
      uv.push(corner[src * 2], corner[src * 2 + 1]);
    }
    out.push({ texture: face.texture, corners, normal, uv });
  });
  return out;
}

function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}
