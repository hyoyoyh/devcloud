// Multi-cut CameraClip evaluator: computes the final Minecraft-world CameraPose for any global frame across
// all 5 modes (path, idle, look_at, first_person, orbit) plus deterministic procedural camera shake.
import * as THREE from 'three';
import { eulerQuaternion, PIXEL } from '../bbmodel/skeleton';
import type { BbGroup, BbModel } from '../bbmodel/types';
import { MAX_FOV, MIN_FOV, type Anchor, type Bone, type CameraPose } from '../protocol/packets';
import { samplePropertyTrack } from '../studio/bbsEvaluator';
import { getActorBbs } from '../studio/state';
import type { Actor, CameraClip, CameraShakeConfig, FovKey, TimelineClip, TimelineClipType } from '../studio/types';
import {
  DEFAULT_CAMERA_FOV,
  normalizePose,
  sampleCamera,
  wrapDegrees,
  type SceneFrame,
  type Vec3,
} from './camera';
import { cubicBezierEase, sampleTimeline } from './model';

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

export const CAMERA_FOV_MIN = 10;
export const CAMERA_FOV_MAX = 120;

export type ActorId = string;

/** World-space position, rotation (degrees), and scale for one actor in a multi-actor scene. */
export interface WorldTransform {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  bodyYaw: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
}

export function anchorToWorldTransform(anchor: Anchor | null | undefined): WorldTransform {
  if (!anchor) {
    return { x: 0, y: 0, z: 0, yaw: 180, pitch: 0, bodyYaw: 180, scaleX: 1, scaleY: 1, scaleZ: 1 };
  }
  return {
    x: anchor.x,
    y: anchor.y,
    z: anchor.z,
    yaw: anchor.bodyYaw,
    pitch: 0,
    bodyYaw: anchor.bodyYaw,
    scaleX: 1,
    scaleY: 1,
    scaleZ: 1,
  };
}

export interface CameraEvalContext {
  /**
   * Per-actor world transforms keyed by ActorId for multi-actor tracking (Look-At, Orbit, First-Person, Tracker).
   * Takes precedence over the legacy single-actor `anchor` when an entry exists for the target actor.
   */
  actorTransforms?: ReadonlyMap<ActorId, WorldTransform>;
  /** Optional per-actor .bbmodel map so bone world transforms use each actor's exact rig. */
  bbModels?: ReadonlyMap<ActorId, BbModel | null>;
  /** Legacy single-actor anchor fallback reported by the mod for the selected entity. */
  anchor?: Anchor | null;
  /** Scene actors (used to look up targetActorId and their bone poses/timelines). */
  actors: readonly Actor[];
  /** Legacy single-actor .bbmodel fallback (prefer `bbModels`). */
  bbModel?: BbModel | null;
  /** Optional multi-layer effect clips (Zoom, Shake, Tracker, Movement) composited in layer order. */
  timelineClips?: readonly TimelineClip[];
}

/**
 * Resolves the world transform of `actor` at `globalFrame`:
 * 1. Starts from `ctx.actorTransforms.get(actor.id)` if present, else `ctx.anchor` (if provided), else `actor.bbs`.
 * 2. Overrides any channel (`x, y, z, yaw, pitch, body_yaw, scale_x, scale_y, scale_z`) that has keyframes in
 *    `actor.propertyTracks`, so both live mod-reported positions and animated actor paths work seamlessly.
 */
export function resolveActorWorldTransform(
  actor: Actor | undefined,
  globalFrame: number,
  ctx: CameraEvalContext,
): WorldTransform {
  const fromMap = actor ? ctx.actorTransforms?.get(actor.id) : undefined;
  let base: WorldTransform;
  if (fromMap) {
    base = fromMap;
  } else if (ctx.anchor) {
    base = anchorToWorldTransform(ctx.anchor);
  } else if (actor) {
    const bbs = getActorBbs(actor);
    base = {
      x: bbs.x,
      y: bbs.y,
      z: bbs.z,
      yaw: bbs.yaw,
      pitch: bbs.pitch,
      bodyYaw: bbs.body_yaw,
      scaleX: bbs.scale[0],
      scaleY: bbs.scale[1],
      scaleZ: bbs.scale[2],
    };
  } else {
    base = anchorToWorldTransform(null);
  }

  const tracks = actor?.propertyTracks;
  if (!tracks) return base;
  const hasAny =
    (tracks.x?.length ?? 0) > 0 ||
    (tracks.y?.length ?? 0) > 0 ||
    (tracks.z?.length ?? 0) > 0 ||
    (tracks.yaw?.length ?? 0) > 0 ||
    (tracks.pitch?.length ?? 0) > 0 ||
    (tracks.body_yaw?.length ?? 0) > 0 ||
    (tracks.scale_x?.length ?? 0) > 0 ||
    (tracks.scale_y?.length ?? 0) > 0 ||
    (tracks.scale_z?.length ?? 0) > 0;
  if (!hasAny) return base;

  return {
    x: Number(samplePropertyTrack(tracks.x, globalFrame, base.x)),
    y: Number(samplePropertyTrack(tracks.y, globalFrame, base.y)),
    z: Number(samplePropertyTrack(tracks.z, globalFrame, base.z)),
    yaw: Number(samplePropertyTrack(tracks.yaw, globalFrame, base.yaw)),
    pitch: Number(samplePropertyTrack(tracks.pitch, globalFrame, base.pitch)),
    bodyYaw: Number(samplePropertyTrack(tracks.body_yaw, globalFrame, base.bodyYaw)),
    scaleX: Number(samplePropertyTrack(tracks.scale_x, globalFrame, base.scaleX)),
    scaleY: Number(samplePropertyTrack(tracks.scale_y, globalFrame, base.scaleY)),
    scaleZ: Number(samplePropertyTrack(tracks.scale_z, globalFrame, base.scaleZ)),
  };
}

function resolveActorBbModel(actor: Actor | undefined, ctx: CameraEvalContext): BbModel | null {
  if (actor && ctx.bbModels?.has(actor.id)) {
    return ctx.bbModels.get(actor.id) ?? null;
  }
  return ctx.bbModel ?? null;
}

export type ClipEaseMode = 'linear' | 'ease_in' | 'ease_out' | 'ease_in_out';

/** Returns sensible default parameter values for a new or partially-configured TimelineClip. */
export function defaultTimelineClipParams(type: TimelineClipType): Record<string, number | string | boolean> {
  switch (type) {
    case 'zoom':
      return {
        fovOffset: -20,
        fadeIn: 10,
        fadeOut: 10,
        ease: 'ease_in_out',
        dollyZoom: false,
        dollyDistance: 4,
      };
    case 'shake':
      return {
        amplitude: 0.6,
        frequency: 8,
        seed: 1,
        fadeIn: 6,
        fadeOut: 10,
        ease: 'ease_in_out',
      };
    case 'tracker':
      return {
        targetActorId: '',
        targetBone: 'head',
        strength: 1,
        offsetX: 0,
        offsetY: 0,
        offsetZ: 0,
        fadeIn: 10,
        fadeOut: 10,
        ease: 'ease_in_out',
      };
    case 'movement':
      return {
        offsetX: 0,
        offsetY: 0,
        offsetZ: 1.5,
        space: 'local',
        fadeIn: 10,
        fadeOut: 10,
        ease: 'ease_in_out',
      };
  }
}

export interface EvaluatedCamera {
  pose: CameraPose;
  clip: CameraClip;
  localFrame: number;
}

/** Standard Minecraft humanoid bone pivots in scene space (blocks, Y up, front = -Z). */
const HUMANOID_BONE_PIVOTS: Record<string, Vec3> = {
  root: [0, 0, 0],
  body: [0, 1.5, 0],
  head: [0, 1.5, 0],
  right_arm: [-0.3125, 1.375, 0],
  left_arm: [0.3125, 1.375, 0],
  right_leg: [-0.125, 0.75, 0],
  left_leg: [0.125, 0.75, 0],
};

/** Exact inverse of worldToScene: maps a Three.js scene point (blocks) into Minecraft world coordinates. */
export function sceneToWorld(frame: SceneFrame, p: readonly number[]): Vec3 {
  const th = ((frame.bodyYaw - 180) * Math.PI) / 180;
  const c = Math.cos(th);
  const s = Math.sin(th);
  return [
    frame.origin[0] + p[0] * c - p[2] * s,
    frame.origin[1] + p[1],
    frame.origin[2] + p[0] * s + p[2] * c,
  ];
}

/** Computes Minecraft (yaw, pitch) in degrees to look from `from` to `to` in world space. */
export function lookAtAngles(from: Vec3, to: Vec3): { yaw: number; pitch: number } {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  const horiz = Math.hypot(dx, dz);
  if (horiz < 1e-7 && Math.abs(dy) < 1e-7) return { yaw: 0, pitch: 0 };
  const yaw = wrapDegrees(Math.atan2(-dx, dz) * RAD) || 0;
  const pitch = Math.max(-89.9, Math.min(89.9, Math.atan2(-dy, horiz) * RAD)) || 0;
  return { yaw, pitch };
}

/** Extracts Minecraft (yaw, pitch, roll) in degrees from a world-space camera quaternion (local -Z = forward, +Y = up). */
export function quaternionToCameraAngles(quat: THREE.Quaternion): { yaw: number; pitch: number; roll: number } {
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(quat).normalize();
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat).normalize();
  const horiz = Math.hypot(forward.x, forward.z);
  const yaw = wrapDegrees(Math.atan2(-forward.x, forward.z) * RAD) || 0;
  const pitch = Math.max(-89.9, Math.min(89.9, Math.atan2(-forward.y, horiz) * RAD)) || 0;

  let roll = 0;
  if (horiz > 1e-4) {
    const worldUp = new THREE.Vector3(0, 1, 0);
    const right0 = new THREE.Vector3().crossVectors(forward, worldUp).normalize();
    const up0 = new THREE.Vector3().crossVectors(right0, forward).normalize();
    roll = wrapDegrees(Math.atan2(up.dot(right0), up.dot(up0)) * RAD);
  }
  return { yaw, pitch, roll };
}

/** Resolves the bone's world position and orientation quaternion for an actor at `globalFrame`. */
export function computeBoneWorldTransform(
  actor: Actor | undefined,
  boneName: string,
  globalFrame: number,
  transformOrAnchor: WorldTransform | Anchor | null | undefined,
  bbModel?: BbModel | null,
): { position: Vec3; quaternion: THREE.Quaternion } {
  const origin: Vec3 = transformOrAnchor
    ? [transformOrAnchor.x, transformOrAnchor.y, transformOrAnchor.z]
    : [0, 0, 0];
  const bodyYaw = transformOrAnchor ? transformOrAnchor.bodyYaw : 180;
  const sx = transformOrAnchor && 'scaleX' in transformOrAnchor ? transformOrAnchor.scaleX : 1;
  const sy = transformOrAnchor && 'scaleY' in transformOrAnchor ? transformOrAnchor.scaleY : 1;
  const sz = transformOrAnchor && 'scaleZ' in transformOrAnchor ? transformOrAnchor.scaleZ : 1;
  const pose: Record<string, Bone> = actor
    ? { ...actor.form.basePose, ...sampleTimeline(actor.poseTracks, globalFrame) }
    : {};

  // World rotation that maps scene space (front = -Z) to Minecraft world space (bodyYaw 0 = +Z).
  const sceneToWorldQuat = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    (180 - bodyYaw) * DEG,
  );

  // 1. If a custom .bbmodel is available and contains the requested bone, walk its exact bone hierarchy.
  if (bbModel) {
    const sceneMat = findBbBoneMatrix(bbModel, boneName, pose);
    if (sceneMat) {
      const sPos = new THREE.Vector3();
      const sQuat = new THREE.Quaternion();
      const sScale = new THREE.Vector3();
      sceneMat.decompose(sPos, sQuat, sScale);
      const worldPos = sceneToWorld({ origin, bodyYaw }, [sPos.x * sx, sPos.y * sy, sPos.z * sz]);
      const worldQuat = sceneToWorldQuat.clone().multiply(sQuat);
      return { position: worldPos, quaternion: worldQuat };
    }
  }

  // 2. Fallback: standard humanoid rig pivot + bone pose rotation/offset.
  const pivot = HUMANOID_BONE_PIVOTS[boneName] ?? HUMANOID_BONE_PIVOTS.head;
  const t = pose[boneName];
  const localPos: Vec3 = [
    (pivot[0] + (t ? t.px * PIXEL : 0)) * sx,
    (pivot[1] + (t ? t.py * PIXEL : 0)) * sy,
    (pivot[2] + (t ? t.pz * PIXEL : 0)) * sz,
  ];
  const boneQuat = t ? eulerQuaternion(t.rx, t.ry, t.rz) : new THREE.Quaternion();
  const worldPos = sceneToWorld({ origin, bodyYaw }, localPos);
  const worldQuat = sceneToWorldQuat.clone().multiply(boneQuat);
  return { position: worldPos, quaternion: worldQuat };
}

function findBbBoneMatrix(
  model: BbModel,
  targetName: string,
  pose: Readonly<Record<string, Bone>>,
): THREE.Matrix4 | null {
  const rootMat = new THREE.Matrix4().makeScale(PIXEL, PIXEL, PIXEL);
  if (model.format === 'java_block') {
    rootMat.multiply(new THREE.Matrix4().makeTranslation(-8, 0, -8));
  }
  const walk = (group: BbGroup, parentMat: THREE.Matrix4, parentOrigin: readonly [number, number, number]): THREE.Matrix4 | null => {
    const o = group.origin;
    const t = group.name ? pose[group.name] : undefined;
    const tx = o[0] - parentOrigin[0] + (t ? t.px : 0);
    const ty = o[1] - parentOrigin[1] + (t ? t.py : 0);
    const tz = o[2] - parentOrigin[2] + (t ? t.pz : 0);
    const q = eulerQuaternion(group.rotation[0], group.rotation[1], group.rotation[2]);
    if (t) q.multiply(eulerQuaternion(t.rx, t.ry, t.rz));
    const s = t ? new THREE.Vector3(t.sx, t.sy, t.sz) : new THREE.Vector3(1, 1, 1);
    const localMat = new THREE.Matrix4().compose(new THREE.Vector3(tx, ty, tz), q, s);
    const worldMat = parentMat.clone().multiply(localMat);
    if (group.name === targetName) return worldMat;
    for (const child of group.children) {
      const found = walk(child, worldMat, o);
      if (found) return found;
    }
    return null;
  };
  return walk(model.root, rootMat, [0, 0, 0]);
}

// ---------------------------------------------------------------- Procedural Shake

function hash1(n: number, seed: number): number {
  const x = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453123;
  return (x - Math.floor(x)) * 2 - 1;
}

/** Smooth 1D value noise in [-1, 1], deterministic for a given time and seed. */
function smoothNoise1D(t: number, seed: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * (3 - 2 * f);
  const a = hash1(i, seed);
  const b = hash1(i + 1, seed);
  return a + (b - a) * u;
}

/** Applies deterministic procedural noise shake to a CameraPose. */
export function applyCameraShake(pose: CameraPose, shake: CameraShakeConfig, timeSeconds: number): CameraPose {
  if (!shake.enabled || shake.amplitude <= 0 || shake.frequency <= 0) return pose;
  const t = timeSeconds * shake.frequency;
  const amp = shake.amplitude;
  const s = shake.seed;
  const nx = smoothNoise1D(t, s + 1) + 0.5 * smoothNoise1D(t * 2.13, s + 11);
  const ny = smoothNoise1D(t, s + 2) + 0.5 * smoothNoise1D(t * 2.13, s + 12);
  const nz = smoothNoise1D(t, s + 3) + 0.5 * smoothNoise1D(t * 2.13, s + 13);
  const nyaw = smoothNoise1D(t, s + 4);
  const npitch = smoothNoise1D(t, s + 5);
  const nroll = smoothNoise1D(t, s + 6);
  return normalizePose({
    x: pose.x + nx * amp * 0.12,
    y: pose.y + ny * amp * 0.12,
    z: pose.z + nz * amp * 0.12,
    yaw: pose.yaw + nyaw * amp * 2.5,
    pitch: Math.max(-89.9, Math.min(89.9, pose.pitch + npitch * amp * 2.5)),
    roll: pose.roll + nroll * amp * 1.8,
    fov: pose.fov,
  });
}

// ---------------------------------------------------------------- FOV Track & Effect Clips Compositor

/** Samples a CameraClip's local `fovTrack` at `localFrame`. Returns null when the track has no keys. */
export function sampleFovTrack(fovTrack: readonly FovKey[] | undefined, localFrame: number): number | null {
  if (!fovTrack || fovTrack.length === 0) return null;
  const sorted =
    fovTrack.length > 1 && fovTrack.some((k, i) => i > 0 && k.frame < fovTrack[i - 1].frame)
      ? [...fovTrack].sort((a, b) => a.frame - b.frame)
      : fovTrack;
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (localFrame <= first.frame) return Math.max(MIN_FOV, Math.min(MAX_FOV, first.fov));
  if (localFrame >= last.frame) return Math.max(MIN_FOV, Math.min(MAX_FOV, last.fov));
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (localFrame >= a.frame && localFrame <= b.frame) {
      const span = Math.max(1e-6, b.frame - a.frame);
      const u = (localFrame - a.frame) / span;
      const t = a.interp === 'bezier' ? cubicBezierEase(a.bezier, u) : u;
      return Math.max(MIN_FOV, Math.min(MAX_FOV, a.fov + (b.fov - a.fov) * t));
    }
  }
  return Math.max(MIN_FOV, Math.min(MAX_FOV, last.fov));
}

function numParam(params: TimelineClip['params'], key: string, fallback: number): number {
  const v = params[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function strParam(params: TimelineClip['params'], key: string, fallback: string): string {
  const v = params[key];
  return typeof v === 'string' ? v : fallback;
}

function boolParam(params: TimelineClip['params'], key: string, fallback: boolean): boolean {
  const v = params[key];
  return typeof v === 'boolean' ? v : fallback;
}

function easeUnit(t: number, mode: ClipEaseMode): number {
  const u = Math.max(0, Math.min(1, t));
  switch (mode) {
    case 'ease_in':
      return u * u * u;
    case 'ease_out':
      return 1 - Math.pow(1 - u, 3);
    case 'ease_in_out':
      return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    case 'linear':
    default:
      return u;
  }
}

/** Computes a smooth [0..1] fade-in / hold / fade-out envelope for an effect clip at `localFrame`. */
export function computeClipEnvelope(
  localFrame: number,
  duration: number,
  fadeIn: number,
  fadeOut: number,
  ease: ClipEaseMode = 'ease_in_out',
): number {
  if (duration <= 0 || localFrame < 0 || localFrame > duration) return 0;
  let fi = Math.max(0, fadeIn);
  let fo = Math.max(0, fadeOut);
  if (fi + fo > duration) {
    const scale = duration / (fi + fo);
    fi *= scale;
    fo *= scale;
  }
  let wIn = 1;
  if (fi > 0 && localFrame < fi) {
    wIn = easeUnit(localFrame / fi, ease);
  }
  let wOut = 1;
  if (fo > 0 && localFrame > duration - fo) {
    wOut = easeUnit((duration - localFrame) / fo, ease);
  }
  return Math.max(0, Math.min(1, Math.min(wIn, wOut)));
}

/** Returns orthonormal camera basis vectors (forward, right, up) in Minecraft world coordinates. */
function cameraBasis(yawDeg: number, pitchDeg: number): { forward: Vec3; right: Vec3; up: Vec3 } {
  const yaw = yawDeg * DEG;
  const pitch = Math.max(-89.9, Math.min(89.9, pitchDeg)) * DEG;
  const cp = Math.cos(pitch);
  const fx = -Math.sin(yaw) * cp;
  const fy = -Math.sin(pitch);
  const fz = Math.cos(yaw) * cp;
  // right = normalize(cross(forward, worldUp(0,1,0))) = normalize(-fz, 0, fx)
  const rLen = Math.hypot(fz, fx) || 1;
  const rx = -fz / rLen;
  const ry = 0;
  const rz = fx / rLen;
  // up = cross(right, forward)
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;
  return {
    forward: [fx, fy, fz],
    right: [rx, ry, rz],
    up: [ux, uy, uz],
  };
}

/** Applies a single active TimelineClip effect onto `pose` at `globalFrame`. */
export function applyTimelineClip(
  pose: CameraPose,
  clip: TimelineClip,
  globalFrame: number,
  fps: number,
  ctx: CameraEvalContext,
): CameraPose {
  const localFrame = globalFrame - clip.startFrame;
  if (localFrame < 0 || localFrame >= clip.duration) return pose;

  const defaults = defaultTimelineClipParams(clip.type);
  const p = { ...defaults, ...clip.params };
  const fadeIn = numParam(p, 'fadeIn', 10);
  const fadeOut = numParam(p, 'fadeOut', 10);
  const ease = strParam(p, 'ease', 'ease_in_out') as ClipEaseMode;
  const env = computeClipEnvelope(localFrame, clip.duration, fadeIn, fadeOut, ease);
  if (env <= 0) return pose;

  switch (clip.type) {
    case 'zoom': {
      const fovOffset = numParam(p, 'fovOffset', -20);
      const baseFov = Math.max(MIN_FOV, Math.min(MAX_FOV, pose.fov));
      const nextFov = Math.max(MIN_FOV, Math.min(MAX_FOV, baseFov + fovOffset * env));
      const dollyZoom = boolParam(p, 'dollyZoom', false);
      if (!dollyZoom || Math.abs(nextFov - baseFov) < 1e-5) {
        return normalizePose({ ...pose, fov: nextFov });
      }
      // Vertigo / Dolly Zoom: keep subject at `dollyDistance` constant apparent size as FOV changes.
      const d0 = Math.max(0.2, numParam(p, 'dollyDistance', 4));
      const tan0 = Math.tan((baseFov * DEG) / 2);
      const tan1 = Math.tan((nextFov * DEG) / 2);
      const d1 = d0 * (tan0 / Math.max(1e-5, tan1));
      const deltaForward = d0 - d1;
      const { forward } = cameraBasis(pose.yaw, pose.pitch);
      return normalizePose({
        ...pose,
        x: pose.x + forward[0] * deltaForward,
        y: pose.y + forward[1] * deltaForward,
        z: pose.z + forward[2] * deltaForward,
        fov: nextFov,
      });
    }

    case 'shake': {
      const amplitude = numParam(p, 'amplitude', 0.6) * env;
      const frequency = numParam(p, 'frequency', 8);
      const seed = numParam(p, 'seed', 1);
      const timeSec = fps > 0 ? globalFrame / fps : 0;
      return applyCameraShake(pose, { enabled: true, amplitude, frequency, seed }, timeSec);
    }

    case 'tracker': {
      const strength = Math.max(0, Math.min(1, numParam(p, 'strength', 1))) * env;
      if (strength <= 0) return pose;
      const actorId = strParam(p, 'targetActorId', '');
      const targetBone = strParam(p, 'targetBone', 'head') || 'head';
      const actor = (actorId ? ctx.actors.find((a) => a.id === actorId) : undefined) ?? ctx.actors[0];
      const actorTransform = resolveActorWorldTransform(actor, globalFrame, ctx);
      const actorModel = resolveActorBbModel(actor, ctx);
      const bone = computeBoneWorldTransform(actor, targetBone, globalFrame, actorTransform, actorModel);
      const targetPos: Vec3 = [
        bone.position[0] + numParam(p, 'offsetX', 0),
        bone.position[1] + numParam(p, 'offsetY', 0),
        bone.position[2] + numParam(p, 'offsetZ', 0),
      ];
      const aimed = lookAtAngles([pose.x, pose.y, pose.z], targetPos);
      const dYaw = wrapDegrees(aimed.yaw - pose.yaw);
      const nextYaw = wrapDegrees(pose.yaw + dYaw * strength);
      const nextPitch = Math.max(-89.9, Math.min(89.9, pose.pitch + (aimed.pitch - pose.pitch) * strength));
      return normalizePose({ ...pose, yaw: nextYaw, pitch: nextPitch });
    }

    case 'movement': {
      const ox = numParam(clip.params, 'offsetX', 0) * env;
      const oy = numParam(clip.params, 'offsetY', 0) * env;
      const oz = numParam(clip.params, 'offsetZ', 0) * env;
      if (Math.abs(ox) < 1e-7 && Math.abs(oy) < 1e-7 && Math.abs(oz) < 1e-7) return pose;
      const space = strParam(p, 'space', 'local');
      if (space === 'world') {
        return normalizePose({
          ...pose,
          x: pose.x + ox,
          y: pose.y + oy,
          z: pose.z + oz,
        });
      }
      const { forward, right, up } = cameraBasis(pose.yaw, pose.pitch);
      return normalizePose({
        ...pose,
        x: pose.x + right[0] * ox + up[0] * oy + forward[0] * oz,
        y: pose.y + right[1] * ox + up[1] * oy + forward[1] * oz,
        z: pose.z + right[2] * ox + up[2] * oy + forward[2] * oz,
      });
    }
  }
}

/** Composites all active `timelineClips` at `globalFrame` onto `basePose` in ascending layer order. */
export function applyTimelineClips(
  basePose: CameraPose,
  timelineClips: readonly TimelineClip[] | undefined,
  globalFrame: number,
  fps: number,
  ctx: CameraEvalContext,
): CameraPose {
  if (!timelineClips || timelineClips.length === 0) return basePose;
  const active = timelineClips
    .map((clip, index) => ({ clip, index }))
    .filter(({ clip }) => globalFrame >= clip.startFrame && globalFrame < clip.startFrame + clip.duration);
  if (active.length === 0) return basePose;
  active.sort((a, b) => a.clip.layer - b.clip.layer || a.index - b.index);
  let pose = basePose;
  for (const { clip } of active) {
    pose = applyTimelineClip(pose, clip, globalFrame, fps, ctx);
  }
  return normalizePose(pose);
}

// ---------------------------------------------------------------- Clip & Sequence Evaluation

/** Default fallback pose when a clip has no keyframes yet (positioned in front of the anchor/transform). */
export function defaultPoseForAnchor(anchor: Anchor | WorldTransform | null | undefined): CameraPose {
  const ox = anchor?.x ?? 0;
  const oy = (anchor?.y ?? 0) + 1.6;
  const oz = anchor?.z ?? 0;
  const bodyYaw = anchor?.bodyYaw ?? 180;
  // Place camera 3.5 blocks in front of the entity (along its facing direction) looking back at it.
  const rad = bodyYaw * DEG;
  const cx = ox - Math.sin(rad) * 3.5;
  const cz = oz + Math.cos(rad) * 3.5;
  const { yaw, pitch } = lookAtAngles([cx, oy + 0.3, cz], [ox, oy, oz]);
  return { x: cx, y: oy + 0.3, z: cz, yaw, pitch, roll: 0, fov: DEFAULT_CAMERA_FOV };
}

/** Finds the clip covering `globalFrame`. When clips overlap, later clips win; clamps to first/last outside range. */
export function findActiveClipAtFrame(clips: readonly CameraClip[], globalFrame: number): CameraClip | null {
  if (clips.length === 0) return null;
  let matched: CameraClip | null = null;
  for (const clip of clips) {
    if (globalFrame >= clip.startFrame && globalFrame < clip.startFrame + clip.duration) {
      matched = clip;
    }
  }
  if (matched) return matched;
  // At exact end of a clip or outside all ranges: pick the nearest clip ending at/before globalFrame, else first.
  const sorted = [...clips].sort((a, b) => a.startFrame - b.startFrame);
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (globalFrame >= sorted[i].startFrame) return sorted[i];
  }
  return sorted[0];
}

/** Total frame length of all camera clips combined (at least `minLength`). */
export function cameraSequenceLength(clips: readonly CameraClip[], minLength = 120): number {
  let end = minLength;
  for (const c of clips) {
    end = Math.max(end, c.startFrame + c.duration);
  }
  return end;
}

/** Evaluates a single CameraClip at `globalFrame`. */
export function evaluateCameraClip(
  clip: CameraClip,
  globalFrame: number,
  fps: number,
  ctx: CameraEvalContext,
): CameraPose {
  const localFrame = Math.max(0, Math.min(clip.duration, globalFrame - clip.startFrame));
  const actor = ctx.actors.find((a) => a.id === clip.targetActorId) ?? ctx.actors[0];
  const actorTransform = resolveActorWorldTransform(actor, globalFrame, ctx);
  const actorModel = resolveActorBbModel(actor, ctx);
  const sampled = sampleCamera(clip.transformTrack, localFrame);
  const fallbackAnchor =
    (actor && ctx.actorTransforms?.get(actor.id)) ?? ctx.anchor ?? (actor ? actorTransform : null);
  const fallback = defaultPoseForAnchor(fallbackAnchor);

  let pose: CameraPose;
  switch (clip.mode) {
    case 'path': {
      pose = sampled ?? fallback;
      break;
    }
    case 'idle': {
      pose = clip.transformTrack.keys[0]?.pose ?? fallback;
      break;
    }
    case 'first_person': {
      const bone = computeBoneWorldTransform(actor, clip.targetBone || 'head', globalFrame, actorTransform, actorModel);
      const offsetVec = new THREE.Vector3(clip.localOffset[0], clip.localOffset[1], clip.localOffset[2]).applyQuaternion(
        bone.quaternion,
      );
      const angles = quaternionToCameraAngles(bone.quaternion);
      const baseFov = sampled ? sampled.fov : DEFAULT_CAMERA_FOV;
      const baseRoll = sampled ? sampled.roll : 0;
      pose = {
        x: bone.position[0] + offsetVec.x,
        y: bone.position[1] + offsetVec.y,
        z: bone.position[2] + offsetVec.z,
        yaw: angles.yaw,
        pitch: angles.pitch,
        roll: wrapDegrees(angles.roll + baseRoll),
        fov: Math.max(MIN_FOV, Math.min(MAX_FOV, baseFov)),
      };
      break;
    }
    case 'look_at': {
      const base = sampled ?? fallback;
      const bone = computeBoneWorldTransform(actor, clip.targetBone || 'head', globalFrame, actorTransform, actorModel);
      const targetPos: Vec3 = [
        bone.position[0] + clip.localOffset[0],
        bone.position[1] + clip.localOffset[1],
        bone.position[2] + clip.localOffset[2],
      ];
      const { yaw, pitch } = lookAtAngles([base.x, base.y, base.z], targetPos);
      pose = { ...base, yaw, pitch };
      break;
    }
    case 'orbit': {
      const bone = computeBoneWorldTransform(actor, clip.targetBone || 'head', globalFrame, actorTransform, actorModel);
      const center: Vec3 = [
        bone.position[0] + clip.localOffset[0],
        bone.position[1] + clip.localOffset[1],
        bone.position[2] + clip.localOffset[2],
      ];
      const elapsedSec = fps > 0 ? localFrame / fps : 0;
      const theta = (clip.orbitStartYaw + elapsedSec * clip.orbitSpeed) * DEG;
      const phi = Math.max(-85, Math.min(85, clip.orbitElevation)) * DEG;
      const r = Math.max(0.2, clip.orbitRadius);
      const camPos: Vec3 = [
        center[0] + r * Math.cos(phi) * Math.sin(theta),
        center[1] + r * Math.sin(phi),
        center[2] + r * Math.cos(phi) * Math.cos(theta),
      ];
      const { yaw, pitch } = lookAtAngles(camPos, center);
      pose = {
        x: camPos[0],
        y: camPos[1],
        z: camPos[2],
        yaw,
        pitch,
        roll: sampled ? sampled.roll : 0,
        fov: sampled ? sampled.fov : DEFAULT_CAMERA_FOV,
      };
      break;
    }
  }

  // 1. Apply clip's dedicated fovTrack (when keyed) on top of base camera evaluation
  const trackedFov = sampleFovTrack(clip.fovTrack, localFrame);
  if (trackedFov !== null) {
    pose = { ...pose, fov: trackedFov };
  }

  // 2. Apply clip-level shake
  const timeSec = fps > 0 ? globalFrame / fps : 0;
  pose = normalizePose(applyCameraShake(pose, clip.shake, timeSec));

  // 3. Composite multi-layer timeline effect clips (Zoom, Shake, Tracker, Movement) in layer order
  if (ctx.timelineClips && ctx.timelineClips.length > 0) {
    pose = applyTimelineClips(pose, ctx.timelineClips, globalFrame, fps, ctx);
  }

  return normalizePose(pose);
}

/** Evaluates the active clip in a multi-cut camera sequence at `globalFrame`. */
export function evaluateCameraSequence(
  clips: readonly CameraClip[],
  globalFrame: number,
  fps: number,
  ctx: CameraEvalContext,
): EvaluatedCamera | null {
  const clip = findActiveClipAtFrame(clips, globalFrame);
  if (!clip) return null;
  const localFrame = Math.max(0, Math.min(clip.duration, globalFrame - clip.startFrame));
  return {
    clip,
    localFrame,
    pose: evaluateCameraClip(clip, globalFrame, fps, ctx),
  };
}

/** Samples a world-space polyline for any clip mode so 3D viewport can visualize path, look_at, orbit, etc. */
export function sampleClipPreviewPath(
  clip: CameraClip,
  fps: number,
  ctx: CameraEvalContext,
  samples = 32,
): Vec3[] {
  if (clip.mode === 'idle') {
    const p = evaluateCameraClip(clip, clip.startFrame, fps, ctx);
    return [[p.x, p.y, p.z]];
  }
  const n = Math.max(2, samples);
  const out: Vec3[] = [];
  const previewCtx: CameraEvalContext = ctx.timelineClips
    ? { ...ctx, timelineClips: ctx.timelineClips.filter((c) => c.type !== 'shake') }
    : ctx;
  for (let i = 0; i <= n; i++) {
    const gf = clip.startFrame + (clip.duration * i) / n;
    // Sample without shake for a clean path curve in the 3D viewport
    const p = evaluateCameraClip({ ...clip, shake: { ...clip.shake, enabled: false } }, gf, fps, previewCtx);
    out.push([p.x, p.y, p.z]);
  }
  return out;
}
