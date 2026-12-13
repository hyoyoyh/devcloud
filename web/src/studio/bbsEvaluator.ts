import type { ActorTransformPayload } from '../protocol/packets';
import type {
  ActionPreset,
  Actor,
  ActorBbsState,
  BbsTrackChannel,
  GraphCurveMode,
  ModelInspectorTab,
  PropertyKeyframe,
} from './types';
import { getActorBbs } from './state';

export const BBS_CHANNEL_META: ReadonlyArray<{
  channel: BbsTrackChannel;
  label: string;
  tab: ModelInspectorTab;
  numeric: boolean;
}> = [
  { channel: 'x', label: 'pos.x', tab: 'position', numeric: true },
  { channel: 'y', label: 'pos.y', tab: 'position', numeric: true },
  { channel: 'z', label: 'pos.z', tab: 'position', numeric: true },
  { channel: 'yaw', label: 'yaw', tab: 'position', numeric: true },
  { channel: 'pitch', label: 'pitch', tab: 'position', numeric: true },
  { channel: 'body_yaw', label: 'body_yaw', tab: 'position', numeric: true },
  { channel: 'scale_x', label: 'scale.x', tab: 'position', numeric: true },
  { channel: 'scale_y', label: 'scale.y', tab: 'position', numeric: true },
  { channel: 'scale_z', label: 'scale.z', tab: 'position', numeric: true },
  { channel: 'shape_keys', label: 'shape_keys', tab: 'pose_ik', numeric: false },
  { channel: 'action_clip', label: 'action_clip', tab: 'action', numeric: false },
  { channel: 'swing', label: 'swing', tab: 'action', numeric: false },
  { channel: 'sneaking', label: 'sneaking', tab: 'action', numeric: false },
  { channel: 'sprinting', label: 'sprinting', tab: 'action', numeric: false },
  { channel: 'texture', label: 'texture', tab: 'texture', numeric: false },
  { channel: 'color', label: 'color', tab: 'texture', numeric: false },
  { channel: 'lighting', label: 'lighting', tab: 'texture', numeric: true },
  { channel: 'item_main_hand', label: 'main_hand', tab: 'equipment', numeric: false },
  { channel: 'item_off_hand', label: 'off_hand', tab: 'equipment', numeric: false },
  { channel: 'item_head', label: 'head', tab: 'equipment', numeric: false },
  { channel: 'item_chest', label: 'chest', tab: 'equipment', numeric: false },
  { channel: 'item_legs', label: 'legs', tab: 'equipment', numeric: false },
  { channel: 'item_feet', label: 'feet', tab: 'equipment', numeric: false },
  { channel: 'visible', label: 'visible', tab: 'visual', numeric: false },
  { channel: 'shadow', label: 'shadow', tab: 'visual', numeric: false },
];

export function normalizeFrame(frame: number): number {
  return Math.max(0, Math.round(frame * 10) / 10);
}

/** Inserts or replaces a BBS property keyframe at `frame` (supports 0.1f sub-ticks). */
export function setBbsKey(
  actor: Actor,
  channel: BbsTrackChannel,
  frame: number,
  value: number | string | boolean,
  interp: GraphCurveMode = 'linear',
): Actor {
  const f = normalizeFrame(frame);
  const tracks = { ...(actor.propertyTracks ?? {}) };
  const prev = tracks[channel] ?? [];
  const filtered = prev.filter((k) => Math.abs(k.frame - f) > 0.04);
  const next = [...filtered, { frame: f, value, interp }].sort((a, b) => a.frame - b.frame);
  tracks[channel] = next;
  return { ...actor, propertyTracks: tracks };
}

/** Deletes a BBS property keyframe near `frame`. */
export function deleteBbsKey(actor: Actor, channel: BbsTrackChannel, frame: number): Actor {
  const tracks = { ...(actor.propertyTracks ?? {}) };
  const prev = tracks[channel];
  if (!prev) return actor;
  const next = prev.filter((k) => Math.abs(k.frame - frame) > 0.04);
  if (next.length === 0) delete tracks[channel];
  else tracks[channel] = next;
  return { ...actor, propertyTracks: tracks };
}

/** Moves a BBS property keyframe from `fromFrame` to `toFrame` (supports 0.1f sub-tick). */
export function moveBbsKey(
  actor: Actor,
  channel: BbsTrackChannel,
  fromFrame: number,
  toFrame: number,
): Actor {
  const tracks = { ...(actor.propertyTracks ?? {}) };
  const prev = tracks[channel];
  if (!prev) return actor;
  const target = prev.find((k) => Math.abs(k.frame - fromFrame) <= 0.04);
  if (!target) return actor;
  const f = normalizeFrame(toFrame);
  const next = [
    ...prev.filter((k) => k !== target && Math.abs(k.frame - f) > 0.04),
    { ...target, frame: f },
  ].sort((a, b) => a.frame - b.frame);
  tracks[channel] = next;
  return { ...actor, propertyTracks: tracks };
}

export function hasBbsKeyAt(actor: Actor, channel: BbsTrackChannel, frame: number): boolean {
  const list = actor.propertyTracks?.[channel];
  if (!list) return false;
  return list.some((k) => Math.abs(k.frame - frame) <= 0.05);
}

/** Applies easing curve factor t in [0..1] for GraphCurveMode. */
export function applyCurveEasing(t: number, mode: GraphCurveMode): number {
  const u = Math.max(0, Math.min(1, t));
  switch (mode) {
    case 'constant':
      return 0;
    case 'ease_in':
      return u * u * u;
    case 'ease_out':
      return 1 - Math.pow(1 - u, 3);
    case 'ease_in_out':
    case 'auto_bezier':
    case 'free_bezier':
      return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    case 'linear':
    default:
      return u;
  }
}

/** Samples a single numeric or discrete property track at `frame`. */
export function samplePropertyTrack<T extends number | string | boolean>(
  keys: readonly PropertyKeyframe[] | undefined,
  frame: number,
  fallback: T,
): T {
  if (!keys || keys.length === 0) return fallback;
  if (frame <= keys[0].frame) return keys[0].value as T;
  if (frame >= keys[keys.length - 1].frame) return keys[keys.length - 1].value as T;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (frame >= a.frame && frame <= b.frame) {
      if (typeof a.value === 'number' && typeof b.value === 'number') {
        const span = Math.max(0.0001, b.frame - a.frame);
        const t = applyCurveEasing((frame - a.frame) / span, a.interp);
        return (a.value + (b.value - a.value) * t) as T;
      }
      return a.value as T;
    }
  }
  return fallback;
}

/** Reads the current value of a BBS channel from an Actor's live bbs state. */
export function readBbsChannelValue(bbs: ActorBbsState, channel: BbsTrackChannel): number | string | boolean {
  switch (channel) {
    case 'scale_x':
      return bbs.scale[0];
    case 'scale_y':
      return bbs.scale[1];
    case 'scale_z':
      return bbs.scale[2];
    case 'shape_keys':
      return JSON.stringify(bbs.shape_keys);
    default:
      return bbs[channel];
  }
}

/** Updates an Actor's live `bbs` snapshot (and mirrors legacy fields for compatibility). */
export function patchActorBbs(actor: Actor, patch: Partial<ActorBbsState>): Actor {
  const nextBbs: ActorBbsState = { ...getActorBbs(actor), ...patch };
  const touchedTransform =
    patch.x !== undefined ||
    patch.y !== undefined ||
    patch.z !== undefined ||
    patch.yaw !== undefined ||
    patch.pitch !== undefined ||
    patch.body_yaw !== undefined ||
    patch.scale !== undefined;
  return {
    ...actor,
    hasWorldTransform: actor.hasWorldTransform || touchedTransform,
    bbs: nextBbs,
    position: [nextBbs.x, nextBbs.y, nextBbs.z],
    rotation: [nextBbs.pitch, nextBbs.yaw, nextBbs.body_yaw],
    equipment: {
      mainhand: nextBbs.item_main_hand,
      offhand: nextBbs.item_off_hand,
      helmet: nextBbs.item_head,
      chestplate: nextBbs.item_chest,
      leggings: nextBbs.item_legs,
      boots: nextBbs.item_feet,
    },
    visual: {
      visible: nextBbs.visible,
      glowing: actor.visual?.glowing ?? false,
      tint: nextBbs.color,
      alpha: actor.visual?.alpha ?? 1,
      shadow: nextBbs.shadow,
      scale: nextBbs.scale[0],
    },
  };
}

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
  /** Packed unsigned 32-bit ARGB (0xAARRGGBB) for Minecraft rendering & wire protocol. */
  argb: number;
}

export interface ActorRuntimeProps {
  texture: string;
  visible: boolean;
  color: RgbaColor;
  /** Quantized 0..15 lighting level (-1 for world lighting). */
  lighting: number;
  actionClip: ActionPreset;
}

function clampByte(v: number): number {
  if (!Number.isFinite(v)) return 255;
  return Math.max(0, Math.min(255, Math.round(v)));
}

function packArgb(r: number, g: number, b: number, a: number): RgbaColor {
  const cr = clampByte(r);
  const cg = clampByte(g);
  const cb = clampByte(b);
  const ca = clampByte(a);
  return { r: cr, g: cg, b: cb, a: ca, argb: (((ca << 24) | (cr << 16) | (cg << 8) | cb) >>> 0) };
}

/**
 * Parses a CSS hex (`#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`) or `rgb()`/`rgba()` string into RGBA + packed 0xAARRGGBB.
 * Falls back to `defaultAlpha` (0..1) when the string has no explicit alpha channel.
 */
export function parseRgbaColor(raw: string, defaultAlpha = 1): RgbaColor {
  const s = (raw ?? '').trim();
  const fallbackA = clampByte(Math.max(0, Math.min(1, defaultAlpha)) * 255);
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (/^[0-9a-fA-F]{3}$/.test(hex)) {
      return packArgb(
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
        fallbackA,
      );
    }
    if (/^[0-9a-fA-F]{4}$/.test(hex)) {
      return packArgb(
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
        parseInt(hex[3] + hex[3], 16),
      );
    }
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      return packArgb(
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
        fallbackA,
      );
    }
    if (/^[0-9a-fA-F]{8}$/.test(hex)) {
      return packArgb(
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
        parseInt(hex.slice(6, 8), 16),
      );
    }
  }
  const rgbaMatch = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/i.exec(s);
  if (rgbaMatch) {
    const r = Number(rgbaMatch[1]);
    const g = Number(rgbaMatch[2]);
    const b = Number(rgbaMatch[3]);
    const a = rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) * 255 : fallbackA;
    return packArgb(r, g, b, a);
  }
  return packArgb(255, 255, 255, fallbackA);
}

/**
 * Samples the runtime BBS `propertyTracks` (`texture`, `visible`, `color`, `lighting`, `action_clip`)
 * at `frame`, falling back to the actor's live `bbs` snapshot when a channel has no keyframes.
 */
export function evaluateActorRuntimeProps(actor: Actor, frame: number): ActorRuntimeProps {
  const bbs = getActorBbs(actor);
  const tracks = actor.propertyTracks;
  const texture = String(samplePropertyTrack(tracks?.texture, frame, bbs.texture) ?? '');
  const visible = Boolean(samplePropertyTrack(tracks?.visible, frame, bbs.visible));
  const rawColor = String(samplePropertyTrack(tracks?.color, frame, bbs.color) ?? '#FFFFFF');
  const color = parseRgbaColor(rawColor, actor.visual?.alpha ?? 1);
  const rawLighting = Number(samplePropertyTrack(tracks?.lighting, frame, bbs.lighting));
  const lighting = Number.isFinite(rawLighting) ? Math.max(0, Math.min(15, Math.round(rawLighting))) : 15;
  const rawAction = String(samplePropertyTrack(tracks?.action_clip, frame, bbs.action_clip) ?? 'none');
  const actionClip: ActionPreset =
    rawAction === 'idle' || rawAction === 'walk' || rawAction === 'swing' ? rawAction : 'none';
  return { texture, visible, color, lighting, actionClip };
}

export function sameActorRuntimeProps(a: ActorRuntimeProps | null, b: ActorRuntimeProps | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.texture === b.texture &&
    a.visible === b.visible &&
    a.color.argb === b.color.argb &&
    a.lighting === b.lighting &&
    a.actionClip === b.actionClip
  );
}

/** True if the actor has any world transform keyframes (position, rotation, or scale). */
export function hasTransformKeyframes(actor: Actor): boolean {
  const t = actor.propertyTracks;
  if (!t) return false;
  return Boolean(
    t.x?.length ||
      t.y?.length ||
      t.z?.length ||
      t.yaw?.length ||
      t.pitch?.length ||
      t.body_yaw?.length ||
      t.scale_x?.length ||
      t.scale_y?.length ||
      t.scale_z?.length,
  );
}

/**
 * Samples an actor's world transform (`x, y, z, yaw, pitch, body_yaw, scale_x/y/z`) at `frame`,
 * falling back to `actor.bbs` (or `fallback` when provided).
 */
export function evaluateActorWorldTransform(
  actor: Actor,
  frame: number,
  fallback?: Partial<ActorTransformPayload>,
): ActorTransformPayload {
  const bbs = getActorBbs(actor);
  const t = actor.propertyTracks;
  const clampScale = (v: number) => (Number.isFinite(v) && v > 0 ? Math.max(0.01, Math.min(100, v)) : 1);
  return {
    x: Number(samplePropertyTrack(t?.x, frame, fallback?.x ?? bbs.x)),
    y: Number(samplePropertyTrack(t?.y, frame, fallback?.y ?? bbs.y)),
    z: Number(samplePropertyTrack(t?.z, frame, fallback?.z ?? bbs.z)),
    yaw: Number(samplePropertyTrack(t?.yaw, frame, fallback?.yaw ?? bbs.yaw)),
    pitch: Number(samplePropertyTrack(t?.pitch, frame, fallback?.pitch ?? bbs.pitch)),
    bodyYaw: Number(samplePropertyTrack(t?.body_yaw, frame, fallback?.bodyYaw ?? bbs.body_yaw)),
    scaleX: clampScale(Number(samplePropertyTrack(t?.scale_x, frame, fallback?.scaleX ?? bbs.scale[0]))),
    scaleY: clampScale(Number(samplePropertyTrack(t?.scale_y, frame, fallback?.scaleY ?? bbs.scale[1]))),
    scaleZ: clampScale(Number(samplePropertyTrack(t?.scale_z, frame, fallback?.scaleZ ?? bbs.scale[2]))),
  };
}

export function sameActorTransform(a: ActorTransformPayload | null, b: ActorTransformPayload | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.x - b.x) < 1e-4 &&
    Math.abs(a.y - b.y) < 1e-4 &&
    Math.abs(a.z - b.z) < 1e-4 &&
    Math.abs(a.yaw - b.yaw) < 1e-3 &&
    Math.abs(a.pitch - b.pitch) < 1e-3 &&
    Math.abs(a.bodyYaw - b.bodyYaw) < 1e-3 &&
    Math.abs(a.scaleX - b.scaleX) < 1e-4 &&
    Math.abs(a.scaleY - b.scaleY) < 1e-4 &&
    Math.abs(a.scaleZ - b.scaleZ) < 1e-4
  );
}
