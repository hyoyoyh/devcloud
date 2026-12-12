// Camera track: keys, the spatial Bezier path through them and sampling. Like the bone timeline, all of this runs in
// the web app (CLAUDE.md core rule); the mod only receives the sampled pose (SET_VIRTUAL_CAMERA) for the current instant.
import { MAX_FOV, MIN_FOV, type Anchor, type CameraPose } from '../protocol/packets';
import { cubicBezierEase, EASE_IN_OUT, type BezierHandles, type Interp } from './model';

/** KeyRef.bone used for camera keys in the timeline UI; '@' never appears in a bone name. */
export const CAMERA_TRACK = '@camera';

export interface CameraKey {
  /** Integer frame number. */
  frame: number;
  pose: CameraPose;
  /** Timing of the segment that STARTS at this key: constant speed or a cubic-bezier ease (same as bone keys). */
  interp: Interp;
  bezier: BezierHandles;
}

export interface CameraTrack {
  /** Sorted by frame, unique frames. */
  keys: CameraKey[];
  /** true: smooth Bezier curve through the key positions (Catmull-Rom tangents); false: straight lines. */
  smooth: boolean;
}

export type Vec3 = [number, number, number];

export const emptyCameraTrack = (): CameraTrack => ({ keys: [], smooth: true });

export const DEFAULT_CAMERA_FOV = 70;

/** Degrees into (-180, 180]. */
export function wrapDegrees(a: number): number {
  const r = ((((a + 180) % 360) + 360) % 360) - 180;
  return r === -180 ? 180 : r;
}

const clampFrame = (frame: number, maxFrame: number) => Math.max(0, Math.min(maxFrame, Math.round(frame)));

/** Copy with a finite, in-range FOV and wrapped yaw; what gets stored and sent. */
export function normalizePose(p: CameraPose): CameraPose {
  return { ...p, yaw: wrapDegrees(p.yaw), fov: Math.max(MIN_FOV, Math.min(MAX_FOV, p.fov)) };
}

export function findCameraKey(track: CameraTrack, frame: number): CameraKey | undefined {
  return track.keys.find((k) => k.frame === frame);
}

export function lastCameraFrame(track: CameraTrack): number {
  return track.keys.length ? track.keys[track.keys.length - 1].frame : 0;
}

/** Inserts a key, or replaces the pose of the key at that frame (keeping its timing). */
export function setCameraKey(track: CameraTrack, frame: number, pose: CameraPose, maxFrame: number): CameraTrack {
  const f = clampFrame(frame, maxFrame);
  const value = normalizePose(pose);
  const existing = findCameraKey(track, f);
  const keys = existing
    ? track.keys.map((k) => (k === existing ? { ...k, pose: value } : k))
    : [...track.keys, { frame: f, pose: value, interp: 'linear' as Interp, bezier: EASE_IN_OUT }].sort((a, b) => a.frame - b.frame);
  return { ...track, keys };
}

export function deleteCameraKey(track: CameraTrack, frame: number): CameraTrack {
  return { ...track, keys: track.keys.filter((k) => k.frame !== frame) };
}

/** Moves a key; a key already at the target frame is replaced. */
export function moveCameraKey(track: CameraTrack, from: number, to: number, maxFrame: number): CameraTrack {
  const key = findCameraKey(track, from);
  const target = clampFrame(to, maxFrame);
  if (!key || target === from) return track;
  const keys = [...track.keys.filter((k) => k.frame !== from && k.frame !== target), { ...key, frame: target }];
  return { ...track, keys: keys.sort((a, b) => a.frame - b.frame) };
}

export function setCameraInterp(
  track: CameraTrack,
  frame: number,
  patch: { interp?: Interp; bezier?: BezierHandles },
): CameraTrack {
  return { ...track, keys: track.keys.map((k) => (k.frame === frame ? { ...k, ...patch } : k)) };
}

/** Each key's yaw unwrapped against the previous key, so every segment turns the short way (at most 180°). */
export function unwrappedYaws(keys: readonly CameraKey[]): number[] {
  const out: number[] = [];
  keys.forEach((k, i) => out.push(i === 0 ? k.pose.yaw : out[i - 1] + wrapDegrees(k.pose.yaw - out[i - 1])));
  return out;
}

const pos = (p: CameraPose): Vec3 => [p.x, p.y, p.z];

/**
 * Cubic Bezier [P0, C1, C2, P1] of segment i (key i → key i+1). Smooth tracks use Catmull-Rom tangents
 * (C1 = P_i + (P_{i+1} − P_{i−1}) / 6, C2 = P_{i+1} − (P_{i+2} − P_i) / 6, the end keys standing in for missing
 * neighbours), so the curve passes through every key with a continuous direction. Straight tracks put the control
 * points on the line.
 */
export function segmentControlPoints(track: CameraTrack, i: number): [Vec3, Vec3, Vec3, Vec3] {
  const k = track.keys;
  const p0 = pos(k[i].pose);
  const p1 = pos(k[i + 1].pose);
  if (!track.smooth) {
    const third = (t: number): Vec3 => [0, 1, 2].map((a) => p0[a] + (p1[a] - p0[a]) * t) as Vec3;
    return [p0, third(1 / 3), third(2 / 3), p1];
  }
  const prev = i > 0 ? pos(k[i - 1].pose) : ([0, 1, 2].map((a) => 2 * p0[a] - p1[a]) as Vec3);
  const next = i + 2 < k.length ? pos(k[i + 2].pose) : ([0, 1, 2].map((a) => 2 * p1[a] - p0[a]) as Vec3);
  const c1 = [0, 1, 2].map((a) => p0[a] + (p1[a] - prev[a]) / 6) as Vec3;
  const c2 = [0, 1, 2].map((a) => p1[a] - (next[a] - p0[a]) / 6) as Vec3;
  return [p0, c1, c2, p1];
}

export function bezierPoint([p0, c1, c2, p1]: readonly Vec3[], t: number): Vec3 {
  const u = 1 - t;
  const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [0, 1, 2].map((a) => w[0] * p0[a] + w[1] * c1[a] + w[2] * c2[a] + w[3] * p1[a]) as Vec3;
}

/**
 * Camera at `frame` (may be fractional); null without keys. Holds the first/last key outside the keyed range.
 * The key's timing curve turns segment progress into curve progress; position follows the Bezier path, yaw the short
 * way round, pitch/roll/FOV linearly at the same progress.
 */
export function sampleCamera(track: CameraTrack, frame: number): CameraPose | null {
  const keys = track.keys;
  if (keys.length === 0) return null;
  if (frame <= keys[0].frame) return keys[0].pose;
  const last = keys[keys.length - 1];
  if (frame >= last.frame) return last.pose;
  let i = 0;
  while (keys[i + 1].frame <= frame) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const progress = (frame - a.frame) / (b.frame - a.frame);
  const t = a.interp === 'bezier' ? cubicBezierEase(a.bezier, progress) : progress;
  const [x, y, z] = bezierPoint(segmentControlPoints(track, i), t);
  const yaws = unwrappedYaws(keys);
  const lerp = (u: number, v: number) => u + (v - u) * t;
  return {
    x,
    y,
    z,
    yaw: wrapDegrees(lerp(yaws[i], yaws[i + 1])),
    pitch: lerp(a.pose.pitch, b.pose.pitch),
    roll: lerp(a.pose.roll, b.pose.roll),
    fov: Math.max(MIN_FOV, Math.min(MAX_FOV, lerp(a.pose.fov, b.pose.fov))),
  };
}

/** World-space polyline of the whole path for drawing (`steps` points per segment, by curve parameter). */
export function cameraPath(track: CameraTrack, steps = 24): Vec3[] {
  const keys = track.keys;
  if (keys.length < 2) return keys.map((k) => pos(k.pose));
  const out: Vec3[] = [];
  for (let i = 0; i < keys.length - 1; i++) {
    const cp = segmentControlPoints(track, i);
    for (let s = 0; s < steps; s++) out.push(bezierPoint(cp, s / steps));
  }
  out.push(pos(keys[keys.length - 1].pose));
  return out;
}

// ---------------------------------------------------------------- world → viewport

/**
 * The viewport shows the model in its own space (front = north, −Z). The mod draws an entity's model rotated by
 * Ry(180° − bodyYaw) at the entity position, so world points map into the viewport with the inverse:
 * local = Ry(bodyYaw − 180°) · (world − origin), in blocks.
 */
export interface SceneFrame {
  origin: Vec3;
  bodyYaw: number;
}

/** The selected entity when the mod reports it; otherwise the first camera key with no rotation. */
export function sceneFrame(anchor: Anchor | null, track: CameraTrack): SceneFrame | null {
  if (anchor) return { origin: [anchor.x, anchor.y, anchor.z], bodyYaw: anchor.bodyYaw };
  const first = track.keys[0];
  return first ? { origin: pos(first.pose), bodyYaw: 180 } : null;
}

export function worldToScene(frame: SceneFrame, p: readonly number[]): Vec3 {
  const th = ((frame.bodyYaw - 180) * Math.PI) / 180;
  const dx = p[0] - frame.origin[0];
  const dz = p[2] - frame.origin[2];
  const c = Math.cos(th);
  const s = Math.sin(th);
  return [dx * c + dz * s, p[1] - frame.origin[1], -dx * s + dz * c];
}

/**
 * Euler angles (radians, order 'YXZ') of the camera in the viewport. Minecraft's Camera uses
 * rotationYXZ(π − yaw, −pitch, −roll) with the view along −Z, like a Three.js camera; the Y rotation of the scene
 * frame adds to the Y angle: π − yaw + (bodyYaw − 180°) = bodyYaw − yaw.
 */
export function sceneCameraEuler(frame: SceneFrame, p: CameraPose): Vec3 {
  const rad = Math.PI / 180;
  return [-p.pitch * rad, (frame.bodyYaw - p.yaw) * rad, -p.roll * rad];
}
