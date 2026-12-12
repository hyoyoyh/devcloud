// Keyframe timeline: pure data + interpolation. All animation math lives in the web app (CLAUDE.md core rule);
// the mod only receives the sampled bone transforms (SET_BONES) and blends between consecutive updates.
import type { PoseMap } from '../hooks/usePoseLoop';
import { IDENTITY_BONE, type Bone } from '../protocol/packets';

export type Interp = 'linear' | 'bezier';
/** CSS-style cubic-bezier control points (x1, y1, x2, y2); x in [0, 1], y may overshoot. */
export type BezierHandles = readonly [number, number, number, number];

export const EASE_IN_OUT: BezierHandles = [0.42, 0, 0.58, 1];
export const BEZIER_PRESETS: { label: string; handles: BezierHandles }[] = [
  { label: '부드럽게', handles: EASE_IN_OUT },
  { label: '천천히 시작', handles: [0.42, 0, 1, 1] },
  { label: '천천히 끝', handles: [0, 0, 0.58, 1] },
  { label: '오버슈트', handles: [0.34, 1.56, 0.64, 1] },
];

export interface Keyframe {
  /** Integer frame number. */
  frame: number;
  value: Bone;
  /** How the segment that STARTS at this key is interpolated (the last key's setting is unused). */
  interp: Interp;
  bezier: BezierHandles;
}

export interface Track {
  bone: string;
  /** Sorted by frame, unique frames. Never empty (a track without keys is removed). */
  keys: Keyframe[];
}

export interface Timeline {
  fps: number;
  /** Last frame of the playback range (inclusive). */
  length: number;
  tracks: Track[];
}

export const DEFAULT_FPS = 30;
export const DEFAULT_LENGTH = 120;
export const MAX_LENGTH = 6000;

export const emptyTimeline = (): Timeline => ({ fps: DEFAULT_FPS, length: DEFAULT_LENGTH, tracks: [] });

const BONE_KEYS = ['rx', 'ry', 'rz', 'px', 'py', 'pz', 'sx', 'sy', 'sz'] as const;

export function lerpBone(a: Bone, b: Bone, t: number): Bone {
  const out = { ...IDENTITY_BONE };
  for (const k of BONE_KEYS) out[k] = a[k] + (b[k] - a[k]) * t;
  return out;
}

/**
 * Easing value for progress `x` (0..1) along a CSS cubic-bezier(x1, y1, x2, y2) curve:
 * solves Bx(t) = x for t, then returns By(t). Newton steps with a bisection fallback.
 */
export function cubicBezierEase(h: BezierHandles, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const [x1, y1, x2, y2] = h;
  const bez = (a: number, b: number, t: number) => {
    const u = 1 - t;
    return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t;
  };
  const dBez = (a: number, b: number, t: number) => {
    const u = 1 - t;
    return 3 * u * u * a + 6 * u * t * (b - a) + 3 * t * t * (1 - b);
  };
  let t = x;
  for (let i = 0; i < 8; i++) {
    const err = bez(x1, x2, t) - x;
    if (Math.abs(err) < 1e-7) return bez(y1, y2, t);
    const d = dBez(x1, x2, t);
    if (Math.abs(d) < 1e-6) break;
    t -= err / d;
  }
  let lo = 0;
  let hi = 1;
  t = x;
  for (let i = 0; i < 40; i++) {
    const v = bez(x1, x2, t);
    if (Math.abs(v - x) < 1e-7) break;
    if (v < x) lo = t;
    else hi = t;
    t = (lo + hi) / 2;
  }
  return bez(y1, y2, t);
}

/** Bone transform of a track at `frame` (may be fractional). Holds the first/last key outside the keyed range. */
export function sampleTrack(track: Track, frame: number): Bone {
  const keys = track.keys;
  if (frame <= keys[0].frame) return keys[0].value;
  const last = keys[keys.length - 1];
  if (frame >= last.frame) return last.value;
  // Linear scan: tracks hold tens of keys, and this runs once per track per sent frame.
  let i = 0;
  while (keys[i + 1].frame <= frame) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const progress = (frame - a.frame) / (b.frame - a.frame);
  return lerpBone(a.value, b.value, a.interp === 'bezier' ? cubicBezierEase(a.bezier, progress) : progress);
}

/** The full transform array of every animated bone at `frame`. */
export function sampleTimeline(tl: Timeline, frame: number): PoseMap {
  const pose: PoseMap = {};
  for (const track of tl.tracks) pose[track.bone] = sampleTrack(track, frame);
  return pose;
}

export function findKey(tl: Timeline, bone: string, frame: number): Keyframe | undefined {
  return tl.tracks.find((t) => t.bone === bone)?.keys.find((k) => k.frame === frame);
}

const clampFrame = (tl: Timeline, frame: number) => Math.max(0, Math.min(tl.length, Math.round(frame)));

/**
 * Inserts a key, or replaces the value of the key at the same frame (keeping its interpolation settings).
 * Frames are clamped to 0..length.
 */
export function setKey(tl: Timeline, bone: string, frame: number, value: Bone): Timeline {
  const f = clampFrame(tl, frame);
  const track = tl.tracks.find((t) => t.bone === bone);
  const fresh: Keyframe = { frame: f, value, interp: 'linear', bezier: EASE_IN_OUT };
  if (!track) return { ...tl, tracks: [...tl.tracks, { bone, keys: [fresh] }] };
  const existing = track.keys.find((k) => k.frame === f);
  const keys = existing
    ? track.keys.map((k) => (k === existing ? { ...k, value } : k))
    : [...track.keys, fresh].sort((a, b) => a.frame - b.frame);
  return { ...tl, tracks: tl.tracks.map((t) => (t === track ? { ...t, keys } : t)) };
}

export function deleteKey(tl: Timeline, bone: string, frame: number): Timeline {
  const tracks: Track[] = [];
  for (const t of tl.tracks) {
    if (t.bone !== bone) {
      tracks.push(t);
      continue;
    }
    const keys = t.keys.filter((k) => k.frame !== frame);
    if (keys.length > 0) tracks.push({ ...t, keys });
  }
  return { ...tl, tracks };
}

/** Moves a key to another frame; a key already at the target frame is replaced. */
export function moveKey(tl: Timeline, bone: string, from: number, to: number): Timeline {
  const key = findKey(tl, bone, from);
  const target = clampFrame(tl, to);
  if (!key || target === from) return tl;
  const without = deleteKey(tl, bone, from);
  const track = without.tracks.find((t) => t.bone === bone);
  const moved: Keyframe = { ...key, frame: target };
  const keys = [...(track?.keys.filter((k) => k.frame !== target) ?? []), moved].sort((a, b) => a.frame - b.frame);
  const tracks = track
    ? without.tracks.map((t) => (t === track ? { ...t, keys } : t))
    : [...without.tracks, { bone, keys }];
  // keep the original track order when the track was re-created
  return { ...without, tracks: sortLike(tl, tracks) };
}

function sortLike(reference: Timeline, tracks: Track[]): Track[] {
  const order = new Map(reference.tracks.map((t, i) => [t.bone, i]));
  return [...tracks].sort((a, b) => (order.get(a.bone) ?? 0) - (order.get(b.bone) ?? 0));
}

export function setInterpolation(
  tl: Timeline,
  bone: string,
  frame: number,
  patch: { interp?: Interp; bezier?: BezierHandles },
): Timeline {
  return {
    ...tl,
    tracks: tl.tracks.map((t) =>
      t.bone !== bone ? t : { ...t, keys: t.keys.map((k) => (k.frame === frame ? { ...k, ...patch } : k)) },
    ),
  };
}

export function lastKeyFrame(tl: Timeline): number {
  let last = 0;
  for (const t of tl.tracks) last = Math.max(last, t.keys[t.keys.length - 1].frame);
  return last;
}

/** Playback length; never shorter than the last key so no key falls outside the range. */
export function setLength(tl: Timeline, length: number): Timeline {
  if (!Number.isFinite(length)) return tl;
  const next = Math.max(1, lastKeyFrame(tl), Math.min(MAX_LENGTH, Math.round(length)));
  return { ...tl, length: next };
}

export function setFps(tl: Timeline, fps: number): Timeline {
  if (!Number.isFinite(fps)) return tl;
  return { ...tl, fps: Math.max(1, Math.min(120, Math.round(fps))) };
}

/** Frame reached `elapsedMs` after `frame`, looping or stopping (`ended`) at the end of the range. */
export function advanceFrame(
  tl: Timeline,
  frame: number,
  elapsedMs: number,
  loop: boolean,
): { frame: number; ended: boolean } {
  const next = frame + (elapsedMs / 1000) * tl.fps;
  if (next < tl.length) return { frame: next, ended: false };
  if (loop && tl.length > 0) return { frame: next % tl.length, ended: false };
  return { frame: tl.length, ended: true };
}
