// Blockbench .bbmodel geometry. Mirrors mod/.../client/bbmodel/BbModel.java.
// Units: Blockbench pixels (1/16 block), Y up, right-handed, model front = north (-Z).

export type Vec3 = readonly [number, number, number];

/** Index order of BbCube.faces; the same as Java's BbModel.FaceDir ordinals. */
export const FACE_DIRS = ['north', 'east', 'south', 'west', 'up', 'down'] as const;
export type FaceDir = (typeof FACE_DIRS)[number];

export interface BbTexture {
  /** `data:image/png;base64,...` as stored in the file; empty if the texture is not embedded. */
  source: string;
  uvWidth: number;
  uvHeight: number;
}

/** UV in texture pixels, origin top-left: (u1, v1) top-left corner, (u2, v2) bottom-right. */
export interface BbFace {
  u1: number;
  v1: number;
  u2: number;
  v2: number;
  texture: number;
  /** 0 / 90 / 180 / 270 */
  rotation: number;
}

export interface BbCube {
  from: Vec3;
  to: Vec3;
  origin: Vec3;
  rotation: Vec3;
  inflate: number;
  /** Indexed by FACE_DIRS; null for missing or untextured faces (not drawn, like in Blockbench). */
  faces: (BbFace | null)[];
}

export interface BbGroup {
  /** Bone name; '' for the unnamed root that holds top-level cubes. */
  name: string;
  origin: Vec3;
  rotation: Vec3;
  cubes: BbCube[];
  children: BbGroup[];
}

export interface BbModel {
  format: string;
  textures: BbTexture[];
  root: BbGroup;
}
