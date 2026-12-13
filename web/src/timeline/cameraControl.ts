// Pure Minecraft-world camera navigation math for the interactive in-game camera viewport.
// Runs exclusively in the web app (CLAUDE.md core rule); outputs standard CameraPose values
// sent to the mod via SET_VIRTUAL_CAMERA (0x16).
import { MAX_FOV, MIN_FOV, type Anchor, type CameraPose } from '../protocol/packets';
import { normalizePose, wrapDegrees, type Vec3 } from './camera';

const DEG = Math.PI / 180;
const PITCH_LIMIT = 89;
const MIN_ORBIT_DIST = 0.35;
const MAX_ORBIT_DIST = 250;
export const INTERACTIVE_MIN_FOV = 10;
export const INTERACTIVE_MAX_FOV = 120;

export interface CameraBasis {
  forward: Vec3;
  right: Vec3;
  up: Vec3;
}

export interface FlyMoveInput {
  /** +1 forward (W), -1 backward (S). */
  forward: number;
  /** +1 right (D), -1 left (A). */
  right: number;
  /** +1 world up (E), -1 world down (Q). */
  up: number;
}

/**
 * Computes orthonormal (forward, right, up) basis vectors in Minecraft world space (+X East, +Y Up, +Z South).
 * Matches Minecraft's Camera.setRotation(yaw, pitch, roll) and `cameraEvaluator.ts` conventions:
 * yaw 0 = +Z (South), yaw +90 = -X (West), pitch + = down.
 */
export function cameraBasis(pose: Pick<CameraPose, 'yaw' | 'pitch' | 'roll'>): CameraBasis {
  const yr = pose.yaw * DEG;
  const pr = pose.pitch * DEG;
  const rr = pose.roll * DEG;

  const sy = Math.sin(yr);
  const cy = Math.cos(yr);
  const sp = Math.sin(pr);
  const cp = Math.cos(pr);

  const forward: Vec3 = [-sy * cp, -sp, cy * cp];
  // Horizontal right vector: forward(pitch=0) × (0, 1, 0)
  const right0: Vec3 = [-cy, 0, -sy];
  // Unrolled camera up: right0 × forward
  const up0: Vec3 = [
    right0[1] * forward[2] - right0[2] * forward[1],
    right0[2] * forward[0] - right0[0] * forward[2],
    right0[0] * forward[1] - right0[1] * forward[0],
  ];

  if (Math.abs(rr) < 1e-6) {
    return { forward, right: right0, up: up0 };
  }

  const cr = Math.cos(rr);
  const sr = Math.sin(rr);
  const right: Vec3 = [
    right0[0] * cr - up0[0] * sr,
    right0[1] * cr - up0[1] * sr,
    right0[2] * cr - up0[2] * sr,
  ];
  const up: Vec3 = [
    up0[0] * cr + right0[0] * sr,
    up0[1] * cr + right0[1] * sr,
    up0[2] * cr + right0[2] * sr,
  ];
  return { forward, right, up };
}

/** Resolves a sensible default orbit pivot: selected entity eye/chest level, or 4 blocks in front of the camera. */
export function defaultOrbitTarget(pose: CameraPose, anchor: Anchor | null): Vec3 {
  if (anchor) {
    return [anchor.x, anchor.y + 1.5, anchor.z];
  }
  const { forward } = cameraBasis(pose);
  return [pose.x + forward[0] * 4, pose.y + forward[1] * 4, pose.z + forward[2] * 4];
}

export function distanceBetween(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/**
 * Orbits the camera around `target`, preserving distance while updating yaw/pitch and re-aiming at `target`.
 * Positive deltaX drags the scene right (orbits camera left -> increases MC yaw).
 * Positive deltaY drags the scene down (orbits camera up -> increases MC pitch).
 */
export function orbitCamera(
  pose: CameraPose,
  target: Vec3,
  deltaX: number,
  deltaY: number,
  degPerPx = 0.32,
): CameraPose {
  const dx = pose.x - target[0];
  const dy = pose.y - target[1];
  const dz = pose.z - target[2];
  const dist = Math.max(MIN_ORBIT_DIST, Math.hypot(dx, dy, dz));

  // Derive current look angles from camera -> target so orbiting stays locked onto target cleanly.
  const horiz = Math.hypot(dx, dz);
  const curYaw = horiz < 1e-6 && Math.abs(dy) < 1e-6 ? pose.yaw : Math.atan2(dx, -dz) * (180 / Math.PI);
  const curPitch = horiz < 1e-6 && Math.abs(dy) < 1e-6 ? pose.pitch : Math.atan2(dy, horiz) * (180 / Math.PI);

  const nextYaw = wrapDegrees(curYaw + deltaX * degPerPx);
  const nextPitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, curPitch + deltaY * degPerPx));

  const { forward } = cameraBasis({ yaw: nextYaw, pitch: nextPitch, roll: pose.roll });
  return normalizePose({
    ...pose,
    x: target[0] - forward[0] * dist,
    y: target[1] - forward[1] * dist,
    z: target[2] - forward[2] * dist,
    yaw: nextYaw,
    pitch: nextPitch,
  });
}

/**
 * Dollies the camera toward/away from `target` (used by mouse wheel in Orbit mode).
 * Positive `wheelDelta` zooms out (increases distance); negative zooms in.
 */
export function dollyCamera(
  pose: CameraPose,
  target: Vec3,
  wheelDelta: number,
  zoomFactor = 0.0014,
): CameraPose {
  const dx = pose.x - target[0];
  const dy = pose.y - target[1];
  const dz = pose.z - target[2];
  const dist = Math.hypot(dx, dy, dz);
  const nextDist = Math.max(MIN_ORBIT_DIST, Math.min(MAX_ORBIT_DIST, Math.max(MIN_ORBIT_DIST, dist) * Math.exp(wheelDelta * zoomFactor)));

  if (dist > 1e-6) {
    const scale = nextDist / dist;
    return normalizePose({
      ...pose,
      x: target[0] + dx * scale,
      y: target[1] + dy * scale,
      z: target[2] + dz * scale,
    });
  }
  const { forward } = cameraBasis(pose);
  return normalizePose({
    ...pose,
    x: target[0] - forward[0] * nextDist,
    y: target[1] - forward[1] * nextDist,
    z: target[2] - forward[2] * nextDist,
  });
}

/**
 * Pans both camera and orbit target in the camera's screen plane.
 * Dragging right shifts the scene right (camera moves left along -right); dragging down moves camera up (+up).
 */
export function panCamera(
  pose: CameraPose,
  target: Vec3,
  deltaX: number,
  deltaY: number,
  viewportHeight = 360,
): { pose: CameraPose; target: Vec3 } {
  const dist = Math.max(0.5, distanceBetween([pose.x, pose.y, pose.z], target));
  const fovRad = Math.max(MIN_FOV, Math.min(MAX_FOV, pose.fov)) * DEG;
  const worldPerPx = (2 * dist * Math.tan(fovRad / 2)) / Math.max(120, viewportHeight);
  const { right, up } = cameraBasis(pose);

  const shiftX = (-deltaX * right[0] + deltaY * up[0]) * worldPerPx;
  const shiftY = (-deltaX * right[1] + deltaY * up[1]) * worldPerPx;
  const shiftZ = (-deltaX * right[2] + deltaY * up[2]) * worldPerPx;

  return {
    pose: normalizePose({
      ...pose,
      x: pose.x + shiftX,
      y: pose.y + shiftY,
      z: pose.z + shiftZ,
    }),
    target: [target[0] + shiftX, target[1] + shiftY, target[2] + shiftZ],
  };
}

/** Free-look rotation in place (Fly mode mouse drag). */
export function lookCamera(pose: CameraPose, deltaX: number, deltaY: number, degPerPx = 0.28): CameraPose {
  return normalizePose({
    ...pose,
    yaw: wrapDegrees(pose.yaw + deltaX * degPerPx),
    pitch: Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pose.pitch + deltaY * degPerPx)),
  });
}

/** Moves the camera along its local forward/right axes and world vertical axis (WASD + Q/E). */
export function flyCamera(pose: CameraPose, input: FlyMoveInput, speedBlocksPerSec: number, dtSec: number): CameraPose {
  if (dtSec <= 0 || speedBlocksPerSec <= 0) return pose;
  const { forward, right } = cameraBasis(pose);
  let vx = forward[0] * input.forward + right[0] * input.right;
  let vy = forward[1] * input.forward + right[1] * input.right + input.up;
  let vz = forward[2] * input.forward + right[2] * input.right;
  const mag = Math.hypot(vx, vy, vz);
  if (mag < 1e-6) return pose;
  const step = (speedBlocksPerSec * dtSec) / mag;
  vx *= step;
  vy *= step;
  vz *= step;
  return normalizePose({
    ...pose,
    x: pose.x + vx,
    y: pose.y + vy,
    z: pose.z + vz,
  });
}

/** Adjusts vertical FOV in degrees, clamped to practical camera bounds [10, 120]. */
export function adjustCameraFov(pose: CameraPose, deltaFov: number): CameraPose {
  return normalizePose({
    ...pose,
    fov: Math.max(INTERACTIVE_MIN_FOV, Math.min(INTERACTIVE_MAX_FOV, pose.fov + deltaFov)),
  });
}

/** Adjusts camera roll (Dutch tilt) in degrees, wrapped into (-180, 180]. */
export function adjustCameraRoll(pose: CameraPose, deltaRoll: number): CameraPose {
  return normalizePose({
    ...pose,
    roll: wrapDegrees(pose.roll + deltaRoll),
  });
}

/** Frames the camera cleanly in front of `target` from its current direction (or anchor front). */
export function frameTarget(pose: CameraPose, target: Vec3, distance = 4): CameraPose {
  const { forward } = cameraBasis(pose);
  const d = Math.max(MIN_ORBIT_DIST, distance);
  return normalizePose({
    ...pose,
    x: target[0] - forward[0] * d,
    y: target[1] - forward[1] * d,
    z: target[2] - forward[2] * d,
  });
}
