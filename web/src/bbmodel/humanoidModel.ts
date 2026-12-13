// Synthetic standard Minecraft humanoid BbModel matching StudioHumanoidRenderer / HumanoidPoser bone names,
// exact 0.9375 player scale, limb chirality (+X = right when facing -Z), and rotation/translation sign mapping.
// Used for both the transparent 3D AR bone-picking overlay on the in-game camera viewport and isolated 3D editing
// when no custom .bbmodel is loaded (`player` / `player:<name>`).
import type { Bone } from '../protocol/packets';
import type { BbCube, BbFace, BbGroup, BbModel, Vec3 } from './types';

/** PlayerRenderer / StudioHumanoidRenderer applies poseStack.scale(0.9375f, 0.9375f, 0.9375f). */
export const PLAYER_MODEL_SCALE = 0.9375;

/** Minimal 1×1 neutral slate PNG so ModelViewer renders a shaded mannequin instead of invisible faces. */
const MANNEQUIN_TEX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mOMjY39DwAEQgIHp0t96QAAAABJRU5ErkJggg==';

function solidFaces(): (BbFace | null)[] {
  const f: BbFace = { u1: 0, v1: 0, u2: 16, v2: 16, texture: 0, rotation: 0 };
  return [f, f, f, f, f, f];
}

function cube(from: Vec3, to: Vec3, origin: Vec3): BbCube {
  return { from, to, origin, rotation: [0, 0, 0], inflate: 0, faces: solidFaces() };
}

function bone(name: string, origin: Vec3, from: Vec3, to: Vec3): BbGroup {
  return {
    name,
    origin,
    rotation: [0, 0, 0],
    cubes: [cube(from, to, origin)],
    children: [],
  };
}

/**
 * Standard 32px Steve humanoid rig in Blockbench Y-up pixel units (16 px = 1 block, front = -Z).
 * Facing -Z with +Y up: character's right side is +X and left side is -X.
 * Combined with PLAYER_MODEL_SCALE (0.9375), total height is 1.875 blocks — matching Minecraft's PlayerRenderer.
 */
export const HUMANOID_BB_MODEL: BbModel = {
  format: 'bedrock',
  textures: [{ source: MANNEQUIN_TEX, uvWidth: 64, uvHeight: 64 }],
  root: {
    name: '',
    origin: [0, 0, 0],
    rotation: [0, 0, 0],
    cubes: [],
    children: [
      bone('head', [0, 24, 0], [-4, 24, -4], [4, 32, 4]),
      bone('body', [0, 24, 0], [-4, 12, -2], [4, 24, 2]),
      bone('right_arm', [5, 22, 0], [4, 12, -2], [8, 24, 2]),
      bone('left_arm', [-5, 22, 0], [-8, 12, -2], [-4, 24, 2]),
      bone('right_leg', [1.9, 12, 0], [-0.1, 0, -2], [3.9, 12, 2]),
      bone('left_leg', [-1.9, 12, 0], [-3.9, 0, -2], [0.1, 12, 2]),
    ],
  },
};

export function isHumanoidFallbackModel(model: BbModel | null | undefined): boolean {
  return model === HUMANOID_BB_MODEL;
}

/**
 * Converts a protocol Bone transform (for `HumanoidPoser` inside LivingEntityRenderer's `scale(-1, -1, 1)`)
 * into Y-up Three.js scene space — self-inverse!
 *   S = diag(-1, -1, +1) => R_x(rx) -> R_x(-rx), R_y(ry) -> R_y(-ry), R_z(rz) -> R_z(+rz)
 *   HumanoidPoser translates (+px, -py, +pz) inside S => scene (-px, +py, +pz).
 */
export function convertHumanoidBoneSpace(b: Bone): Bone {
  return {
    rx: -b.rx || 0,
    ry: -b.ry || 0,
    rz: b.rz || 0,
    px: -b.px || 0,
    py: b.py || 0,
    pz: b.pz || 0,
    sx: b.sx,
    sy: b.sy,
    sz: b.sz,
  };
}

/** Maps a protocol PoseMap to Y-up Three.js scene space for HUMANOID_BB_MODEL. */
export function convertHumanoidPoseMap(pose: Readonly<Record<string, Bone>>): Record<string, Bone> {
  const out: Record<string, Bone> = {};
  for (const [k, v] of Object.entries(pose)) {
    out[k] = convertHumanoidBoneSpace(v);
  }
  return out;
}
