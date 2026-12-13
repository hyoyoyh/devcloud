// Wire protocol v5. Canonical byte spec: docs/protocol.md (mirrors mod/.../protocol/Protocol.java).
// Every WebSocket binary frame carries one MessagePack array: [type, ...fields].
import { decode, encode } from '@msgpack/msgpack';

export const PROTOCOL_VERSION = 5;
export const DEFAULT_URL = 'ws://localhost:25580';

export const C2S = {
  HELLO: 0x01,
  PING: 0x02,
  SET_HEAD_ROT: 0x10,
  SET_BONES: 0x11,
  SET_MODEL: 0x12,
  RESET_POSE: 0x13,
  UPLOAD_MODEL: 0x14,
  CAMERA_STREAM: 0x15,
  SET_VIRTUAL_CAMERA: 0x16,
  UPDATE_TEXTURE: 0x17,
  SET_WORLD_ENV: 0x18,
  TOGGLE_SHADER: 0x19,
  START_EXPORT: 0x1a,
  SPAWN_ACTOR: 0x1b,
  SET_GIZMO_STATE: 0x1c,
  SET_ACTOR_PROPS: 0x1d,
  DESPAWN_ACTOR: 0x1e,
  SET_ACTOR_TRANSFORM: 0x1f,
  SET_REPLAY_CONFIG: 0x20,
} as const;
export const S2C = {
  WELCOME: 0x81,
  PONG: 0x82,
  STATUS: 0x90,
  MODEL_STATUS: 0x91,
  VIDEO_FRAME: 0x92,
  CAMERA_SNAPSHOT: 0x93,
  ACTOR_SPAWNED: 0x94,
  REPLAY_FRAME: 0x95,
  CAMERA_RELEASED: 0x96,
  ERROR: 0xff,
} as const;

/** What a VIDEO_FRAME shows (mod: Protocol.VIDEO_MODE_*). */
export const VideoMode = { WORLD: 0, MIRROR: 1, MIRROR_SHADER: 2, MIRROR_FABULOUS: 3, MIRROR_FALLBACK: 4 } as const;
export type VideoMode = (typeof VideoMode)[keyof typeof VideoMode];

/**
 * A camera in Minecraft world space: position in blocks, angles in degrees with the vanilla Camera meaning
 * (yaw 0 looks south (+Z), yaw 90 looks west, positive pitch looks down, roll around the view axis), vertical FOV.
 */
export interface CameraPose {
  x: number; y: number; z: number;
  yaw: number; pitch: number; roll: number;
  fov: number;
}
export const MIN_FOV = 1;
export const MAX_FOV = 170;

/**
 * Protocol target for pose, property, transform, and despawn packets:
 * - `0` (`Target.SELECTED`): entity picked in game with `/mcsb select` (or last spawned actor; fallback local player)
 * - `1` (`Target.PLAYER`): local player
 * - integer `>= 2`: compact mod-assigned actor slot ID (1 byte on wire for 2..127)
 * - canonical 36-char UUID string (`xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`): direct entity UUID addressing
 */
export const Target = { SELECTED: 0, PLAYER: 1 } as const;
export type Target = number | string;

export const FIRST_ACTOR_SLOT = 2;
export const UUID_PATTERN = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function isValidTarget(target: Target): boolean {
  if (typeof target === 'number') {
    return Number.isInteger(target) && target >= 0 && target <= 0x7fffffff;
  }
  return typeof target === 'string' && UUID_PATTERN.test(target);
}

/** World position, rotations (degrees), and non-uniform render scale for C2S_SET_ACTOR_TRANSFORM. */
export interface ActorTransformPayload {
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

/** Bone transform relative to rest: rotation in degrees, position in model pixels (Y up), scale multiplier. */
export interface Bone {
  rx: number; ry: number; rz: number;
  px: number; py: number; pz: number;
  sx: number; sy: number; sz: number;
}
export const IDENTITY_BONE: Bone = { rx: 0, ry: 0, rz: 0, px: 0, py: 0, pz: 0, sx: 1, sy: 1, sz: 1 };
export const BONE_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
/** Id part of `bbmodel:<id>` and of UPLOAD_MODEL. */
export const BBMODEL_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Largest .bbmodel the mod accepts in one UPLOAD_MODEL. */
export const MAX_UPLOAD_BYTES = 16 * 1024 * 1024;
/** A SET_BONES packet may hold at most this many bones. */
export const MAX_BONES_PER_PACKET = 64;
export const MODEL_ID = /^(player|player:[A-Za-z0-9_]{1,16}|bbmodel:[A-Za-z0-9_-]{1,64})$/;

export interface Welcome { type: 'welcome'; protocolVersion: number; modVersion: string; side: string }
export interface Pong { type: 'pong'; clientTime: number }
/** World position (blocks) and body yaw (degrees) of the selected entity. */
export interface Anchor { x: number; y: number; z: number; bodyYaw: number }
/** Live world transform & mapping info for one loaded studio actor reported in STATUS (v5). */
export interface ActorInfo {
  uuid: string;
  actorId: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  bodyYaw: number;
  name: string;
}
export interface Status {
  type: 'status';
  lastAppliedSeq: number;
  rxHz: number;
  applyHz: number;
  targetFound: boolean;
  targetDesc: string;
  /** v4: where the selected entity is; null when it is not loaded (or the mod is older). */
  anchor: Anchor | null;
  /** v5: live transforms and mapping IDs of all loaded tracked studio actors. */
  actors: ActorInfo[];
}
/** Result of an UPLOAD_MODEL; `message` carries the parse error when `ok` is false. */
export interface ModelStatus { type: 'modelStatus'; modelId: string; ok: boolean; message: string }
export interface VideoFrame { type: 'videoFrame'; frameId: number; width: number; height: number; mode: number; jpeg: Uint8Array }
/** The in-game camera when F9 was pressed. */
export interface CameraSnapshot { type: 'cameraSnapshot'; pose: CameraPose }
/** Immediate notification when a StudioActorEntity is spawned in-game (v5). */
export interface ActorSpawned {
  type: 'actorSpawned';
  clientActorId: string;
  uuid: string;
  actorId: number;
  x: number;
  y: number;
  z: number;
  bodyYaw: number;
  name: string;
}
/** Per-tick F7 replay recording sample (tickIndex >= 0) or stop signal (tickIndex === -1). */
export interface ReplayFrame {
  type: 'replayFrame';
  tickIndex: number;
  camera: CameraPose;
  playerX: number;
  playerY: number;
  playerZ: number;
  playerYaw: number;
  playerPitch: number;
  playerBodyYaw: number;
  sneaking: boolean;
  sprinting: boolean;
  /**
   * Vanilla limb pose of the player at this tick (`head, body, right_arm, left_arm, right_leg, left_leg`), in the
   * `HumanoidPoser` convention (what a `player` actor's bones take as-is). Empty on the stop marker or an older mod.
   */
  bones: Record<string, ReplayBone>;
}
/** Rotation (degrees) and position offset (pixels, Y up) of one bone from its rest pose; scale is always 1. */
export interface ReplayBone {
  rx: number;
  ry: number;
  rz: number;
  px: number;
  py: number;
  pz: number;
}
export interface CameraReleased {
  type: 'cameraReleased';
}
export interface BridgeError { type: 'error'; code: number; message: string }
export type S2CPacket =
  | Welcome
  | Pong
  | Status
  | ModelStatus
  | VideoFrame
  | CameraSnapshot
  | ActorSpawned
  | ReplayFrame
  | CameraReleased
  | BridgeError;

/** Frames handed to WebSocket.send() must be backed by a plain ArrayBuffer. */
export type Frame = Uint8Array<ArrayBuffer>;

const utf8Encoder = new TextEncoder();

function encodeTargetPayload(target: Target): { kind: 'int'; value: number; size: number } | { kind: 'str'; bytes: Uint8Array; size: number } {
  if (typeof target === 'number') {
    if (!Number.isInteger(target) || target < 0 || target > 0x7fffffff) {
      throw new RangeError(`invalid numeric target: ${target}`);
    }
    const size = target <= 0x7f ? 1 : target <= 0xff ? 2 : target <= 0xffff ? 3 : 5;
    return { kind: 'int', value: target, size };
  }
  if (!UUID_PATTERN.test(target)) {
    throw new RangeError(`invalid UUID target: ${target}`);
  }
  const bytes = utf8Encoder.encode(target);
  const size = (bytes.length < 32 ? 1 : 2) + bytes.length;
  return { kind: 'str', bytes, size };
}

export function encodeHello(clientName: string): Frame {
  return new Uint8Array(encode([C2S.HELLO, PROTOCOL_VERSION, clientName]));
}

export function encodePing(clientTime: number): Frame {
  // forceFloat32 is off by default, so a fractional performance.now() goes out as float64.
  return new Uint8Array(encode([C2S.PING, clientTime]));
}

export function encodeSetModel(target: Target, modelId: string): Frame {
  if (!isValidTarget(target)) throw new RangeError(`invalid target: ${String(target)}`);
  return new Uint8Array(encode([C2S.SET_MODEL, target, modelId]));
}

export function encodeResetPose(target: Target): Frame {
  if (!isValidTarget(target)) throw new RangeError(`invalid target: ${String(target)}`);
  return new Uint8Array(encode([C2S.RESET_POSE, target]));
}

/**
 * One-off upload of a whole .bbmodel file: `[0x14, modelId, bin]`. The generic encoder is fine here:
 * it writes the Uint8Array as bin8/16/32, which is what the mod expects.
 */
export function encodeUploadModel(modelId: string, data: Uint8Array): Frame {
  if (!BBMODEL_ID.test(modelId)) throw new RangeError(`invalid model id: ${modelId}`);
  if (data.length > MAX_UPLOAD_BYTES) throw new RangeError(`model too large: ${data.length} bytes`);
  return new Uint8Array(encode([C2S.UPLOAD_MODEL, modelId, data]));
}

/** `[0x17, textureId, pngBytes]`: uploads an edited PNG texture to the mod. */
export function encodeUpdateTexture(textureId: string, pngBytes: Uint8Array): Frame {
  if (!textureId || textureId.length > 128 || textureId.includes('..')) {
    throw new RangeError(`invalid texture id: ${textureId}`);
  }
  if (pngBytes.length > MAX_UPLOAD_BYTES) {
    throw new RangeError(`texture too large: ${pngBytes.length} bytes`);
  }
  return new Uint8Array(encode([C2S.UPDATE_TEXTURE, textureId, pngBytes]));
}

/** `[0x18, lockTime, timeOfDay, weather]`: weather 0=clear, 1=rain, 2=thunder. */
export function encodeSetWorldEnv(lockTime: boolean, timeOfDay: number, weather: 0 | 1 | 2): Frame {
  return new Uint8Array(encode([C2S.SET_WORLD_ENV, lockTime, Math.round(timeOfDay), weather]));
}

/** `[0x19, enabled]`: toggles Iris shaders when installed (ignored otherwise). */
export function encodeToggleShader(enabled: boolean): Frame {
  return new Uint8Array([0x92, C2S.TOGGLE_SHADER, enabled ? 0xc3 : 0xc2]);
}

/** `[0x1A, width, height, fps, startFrame, endFrame, outputName, format]`: starts offline FFmpeg pipe export. */
export function encodeStartExport(
  width: number,
  height: number,
  fps: number,
  startFrame: number,
  endFrame: number,
  outputName: string,
  format: string,
): Frame {
  return new Uint8Array(
    encode([
      C2S.START_EXPORT,
      Math.round(width),
      Math.round(height),
      Math.round(fps),
      Math.round(startFrame),
      Math.round(endFrame),
      outputName,
      format,
    ]),
  );
}

/**
 * `[0x1B, modelId, hasPos, x?, y?, z?, yaw?, clientActorId?]`:
 * spawns a StudioActorEntity in singleplayer (raycast floor-snap when `pos` is omitted, explicit coords otherwise).
 */
export function encodeSpawnActor(
  modelId: string,
  pos?: { x: number; y: number; z: number; yaw?: number },
  clientActorId?: string,
  rayDir?: readonly [number, number, number],
): Frame {
  const safeId = clientActorId ? clientActorId.slice(0, 128) : '';
  if (pos && rayDir) {
    return new Uint8Array(
      encode([
        C2S.SPAWN_ACTOR,
        modelId,
        true,
        pos.x,
        pos.y,
        pos.z,
        pos.yaw ?? 0,
        safeId,
        rayDir[0],
        rayDir[1],
        rayDir[2],
      ]),
    );
  }
  if (safeId) {
    return new Uint8Array(
      encode([
        C2S.SPAWN_ACTOR,
        modelId,
        Boolean(pos),
        pos?.x ?? 0,
        pos?.y ?? 0,
        pos?.z ?? 0,
        pos?.yaw ?? 0,
        safeId,
      ]),
    );
  }
  if (pos) {
    return new Uint8Array(encode([C2S.SPAWN_ACTOR, modelId, true, pos.x, pos.y, pos.z, pos.yaw ?? 0]));
  }
  return new Uint8Array(encode([C2S.SPAWN_ACTOR, modelId, false]));
}

/** `[0x1C, visible, selectedBone, hoveredBone, mode(0=rot,1=trans), activeAxis, showAllBones, target?]` */
export function encodeSetGizmoState(
  visible: boolean,
  selectedBone: string,
  hoveredBone: string,
  mode: 'rotate' | 'translate',
  activeAxis: string,
  showAllBones: boolean,
  target?: Target,
): Frame {
  const base: unknown[] = [
    C2S.SET_GIZMO_STATE,
    visible,
    selectedBone,
    hoveredBone,
    mode === 'translate' ? 1 : 0,
    activeAxis,
    showAllBones,
  ];
  if (target !== undefined && target !== Target.SELECTED) {
    if (!isValidTarget(target)) throw new RangeError(`invalid target: ${String(target)}`);
    base.push(target);
  }
  return new Uint8Array(encode(base));
}

/**
 * `[0x1D, target, textureId, visible, colorArgb(uint32 0xAARRGGBB), lighting(-1|0..15), actionClip]`
 * Sends runtime BBS propertyTrack overrides for the target actor.
 */
export function encodeSetActorProps(
  target: Target,
  textureId: string,
  visible: boolean,
  colorArgb: number,
  lighting: number,
  actionClip: string,
): Frame {
  if (!isValidTarget(target)) throw new RangeError(`invalid target: ${String(target)}`);
  const safeTex = textureId.includes('..') ? '' : textureId.slice(0, 128);
  const safeLight = lighting < 0 ? -1 : Math.max(0, Math.min(15, Math.round(lighting)));
  const safeAction = (actionClip || 'none').slice(0, 64);
  return new Uint8Array(
    encode([
      C2S.SET_ACTOR_PROPS,
      target,
      safeTex,
      Boolean(visible),
      colorArgb >>> 0,
      safeLight,
      safeAction,
    ]),
  );
}

/** `[0x1E, target]`: despawns the targeted StudioActorEntity in singleplayer and clears its registry state. */
export function encodeDespawnActor(target: Target): Frame {
  if (!isValidTarget(target)) throw new RangeError(`invalid target: ${String(target)}`);
  return new Uint8Array(encode([C2S.DESPAWN_ACTOR, target]));
}

/**
 * `[0x1F, target, x:f64, y:f64, z:f64, yaw:f32, pitch:f32, bodyYaw:f32, scaleX:f32, scaleY:f32, scaleZ:f32]`
 * Hot path (up to 60 Hz): hand-encoded with float64 world coordinates and float32 rotations/scale.
 */
export function encodeSetActorTransform(target: Target, tf: ActorTransformPayload): Frame {
  const encodedTarget = encodeTargetPayload(target);
  const clampScale = (v: number) => (Number.isFinite(v) && v > 0 ? Math.max(0.01, Math.min(100, v)) : 1);
  // 1 (fixarray 11) + 1 (type 0x1F) + target + 3*9 (f64) + 6*5 (f32)
  const size = 2 + encodedTarget.size + 3 * 9 + 6 * 5;
  const w = new Writer(size);
  w.u8(0x9b).u8(C2S.SET_ACTOR_TRANSFORM).target(encodedTarget);
  w.f64(tf.x).f64(tf.y).f64(tf.z);
  w.f32(tf.yaw).f32(tf.pitch).f32(tf.bodyYaw);
  w.f32(clampScale(tf.scaleX)).f32(clampScale(tf.scaleY)).f32(clampScale(tf.scaleZ));
  return w.done();
}

/** Negotiable video stream quality profile (CAMERA_STREAM 0x15 trailing optional fields). */
export interface StreamProfile {
  width: number;
  height: number;
  fps: number;
  quality: number;
}

export type StreamPresetId = 'low' | 'standard' | 'hd' | 'fhd' | 'shorts';

export const STREAM_PRESETS: Record<StreamPresetId, { label: string; profile: StreamProfile }> = {
  low: { label: '360p', profile: { width: 640, height: 360, fps: 24, quality: 75 } },
  standard: { label: '540p', profile: { width: 960, height: 540, fps: 30, quality: 78 } },
  hd: { label: '720p', profile: { width: 1280, height: 720, fps: 30, quality: 82 } },
  fhd: { label: '1920×1080', profile: { width: 1920, height: 1080, fps: 30, quality: 85 } },
  shorts: { label: '1080×1920', profile: { width: 1080, height: 1920, fps: 30, quality: 85 } },
};

/**
 * `[0x15, enabled]` (legacy default 640×360 @ 24fps q=75) or
 * `[0x15, true, width, height, fps, quality]` for variable-resolution Phase 2 viewport streaming.
 */
export function encodeCameraStream(enabled: boolean, profile?: StreamProfile): Frame {
  if (
    !enabled ||
    !profile ||
    (profile.width === 640 && profile.height === 360 && profile.fps === 24 && profile.quality === 75)
  ) {
    return new Uint8Array([0x92, C2S.CAMERA_STREAM, enabled ? 0xc3 : 0xc2]);
  }
  return new Uint8Array(
    encode([
      C2S.CAMERA_STREAM,
      true,
      Math.round(profile.width),
      Math.round(profile.height),
      Math.round(profile.fps),
      Math.round(profile.quality),
    ]),
  );
}

export const SET_VIRTUAL_CAMERA_SIZE = 50;
export const SET_VIRTUAL_CAMERA_OVERRIDE_SIZE = 51;

/**
 * Up to 60 Hz while the camera track plays, so written by hand with a fixed layout: position as float64 (world
 * coordinates need the precision), angles and FOV as float32. `null` turns the virtual camera off: `92 16 C2`.
 * When `overrideActive` is true, appends `C3` (10 elements) so the mod also overrides the in-game main viewport.
 *
 *   99 | 16 | C3 | CB x | CB y | CB z | CA yaw | CA pitch | CA roll | CA fov
 *   9A | 16 | C3 | CB x | CB y | CB z | CA yaw | CA pitch | CA roll | CA fov | C3
 */
export function encodeSetVirtualCamera(pose: CameraPose | null, overrideActive = false): Frame {
  if (!pose) return new Uint8Array([0x92, C2S.SET_VIRTUAL_CAMERA, 0xc2]);
  const w = new Writer(overrideActive ? SET_VIRTUAL_CAMERA_OVERRIDE_SIZE : SET_VIRTUAL_CAMERA_SIZE);
  w.u8(overrideActive ? 0x9a : 0x99).u8(C2S.SET_VIRTUAL_CAMERA).u8(0xc3);
  w.f64(pose.x).f64(pose.y).f64(pose.z).f32(pose.yaw).f32(pose.pitch).f32(pose.roll).f32(pose.fov);
  if (overrideActive) w.u8(0xc3);
  return w.done();
}

export const SET_HEAD_ROT_SIZE = 23;

/**
 * v1-compatible head-only packet, kept for tools that only drive the head (now supports slot & UUID targets).
 *
 *   96 | 10 | CE seq(u32) | target | CA x(f32) | CA y(f32) | CA z(f32)
 */
export function encodeSetHeadRot(seq: number, target: Target, x: number, y: number, z: number): Frame {
  const encodedTarget = encodeTargetPayload(target);
  const w = new Writer(1 + 1 + 5 + encodedTarget.size + 3 * 5);
  w.u8(0x96).u8(C2S.SET_HEAD_ROT).u32(seq).target(encodedTarget).f32(x).f32(y).f32(z);
  return w.done();
}

const BONE_FLOATS = 9;

/**
 * Hot path (60 Hz): written by hand so every number is float32 with a fixed layout.
 * The generic encoder would turn 45.0 into an integer and other values into float64.
 *
 *   94 | 11 | CE seq(u32) | target | array(n) | n × [ 9A | str name | 9 × CA f32 ]
 */
export function encodeSetBones(seq: number, target: Target, bones: ReadonlyArray<readonly [string, Bone]>): Frame {
  const encodedTarget = encodeTargetPayload(target);
  const names = bones.map(([name]) => utf8Encoder.encode(name));
  let size = 1 + 1 + 5 + encodedTarget.size + (bones.length < 16 ? 1 : 3);
  for (const name of names) size += 1 + (name.length < 32 ? 1 : 2) + name.length + BONE_FLOATS * 5;

  const w = new Writer(size);
  w.u8(0x94).u8(C2S.SET_BONES).u32(seq).target(encodedTarget);
  if (bones.length < 16) w.u8(0x90 | bones.length);
  else w.u8(0xdc).u16(bones.length);
  bones.forEach(([, b], i) => {
    const name = names[i];
    w.u8(0x9a); // fixarray(10)
    if (name.length < 32) w.u8(0xa0 | name.length);
    else w.u8(0xd9).u8(name.length);
    w.bytes(name);
    for (const v of [b.rx, b.ry, b.rz, b.px, b.py, b.pz, b.sx, b.sy, b.sz]) w.f32(v);
  });
  return w.done();
}

/** Minimal big-endian MessagePack writer for the fixed-layout packets above. */
class Writer {
  private readonly buf: Uint8Array<ArrayBuffer>;
  private readonly view: DataView;
  private pos = 0;

  constructor(size: number) {
    this.buf = new Uint8Array(size);
    this.view = new DataView(this.buf.buffer);
  }

  u8(v: number): this {
    this.buf[this.pos++] = v;
    return this;
  }

  u16(v: number): this {
    this.view.setUint16(this.pos, v);
    this.pos += 2;
    return this;
  }

  /** uint32 with its CE marker. */
  u32(v: number): this {
    this.u8(0xce);
    this.view.setUint32(this.pos, v >>> 0);
    this.pos += 4;
    return this;
  }

  /** Compact unsigned int or UUID string target. */
  target(encoded: ReturnType<typeof encodeTargetPayload>): this {
    if (encoded.kind === 'int') {
      const v = encoded.value;
      if (v <= 0x7f) return this.u8(v);
      if (v <= 0xff) return this.u8(0xcc).u8(v);
      if (v <= 0xffff) return this.u8(0xcd).u16(v);
      return this.u32(v);
    }
    const b = encoded.bytes;
    if (b.length < 32) this.u8(0xa0 | b.length);
    else this.u8(0xd9).u8(b.length);
    return this.bytes(b);
  }

  /** float64 with its CB marker. */
  f64(v: number): this {
    this.u8(0xcb);
    this.view.setFloat64(this.pos, v);
    this.pos += 8;
    return this;
  }

  /** float32 with its CA marker. */
  f32(v: number): this {
    this.u8(0xca);
    this.view.setFloat32(this.pos, v);
    this.pos += 4;
    return this;
  }

  bytes(b: Uint8Array): this {
    this.buf.set(b, this.pos);
    this.pos += b.length;
    return this;
  }

  done(): Frame {
    if (this.pos !== this.buf.length) throw new Error(`encoder size mismatch: ${this.pos} != ${this.buf.length}`);
    return this.buf;
  }
}

export class ProtocolError extends Error {}

export function decodeS2C(data: ArrayBuffer | Uint8Array): S2CPacket {
  const arr = decode(data);
  if (!Array.isArray(arr) || arr.length < 1) throw new ProtocolError('packet is not a non-empty array');
  const need = (n: number) => {
    if (arr.length < n) throw new ProtocolError(`packet 0x${Number(arr[0]).toString(16)} expects ${n} elements`);
  };
  switch (arr[0]) {
    case S2C.WELCOME:
      need(4);
      return { type: 'welcome', protocolVersion: Number(arr[1]), modVersion: String(arr[2]), side: String(arr[3]) };
    case S2C.PONG:
      need(2);
      return { type: 'pong', clientTime: Number(arr[1]) };
    case S2C.STATUS:
      need(5);
      return {
        type: 'status',
        lastAppliedSeq: Number(arr[1]),
        rxHz: Number(arr[2]),
        applyHz: Number(arr[3]),
        targetFound: Boolean(arr[4]),
        targetDesc: arr.length > 5 ? String(arr[5]) : '',
        anchor: decodeAnchor(arr[6]),
        actors: decodeActorInfos(arr[7]),
      };
    case S2C.MODEL_STATUS:
      need(4);
      return { type: 'modelStatus', modelId: String(arr[1]), ok: Boolean(arr[2]), message: String(arr[3]) };
    case S2C.VIDEO_FRAME:
      need(6);
      if (!(arr[5] instanceof Uint8Array)) throw new ProtocolError('VIDEO_FRAME payload is not binary');
      return {
        type: 'videoFrame',
        frameId: Number(arr[1]),
        width: Number(arr[2]),
        height: Number(arr[3]),
        mode: Number(arr[4]),
        jpeg: arr[5],
      };
    case S2C.CAMERA_SNAPSHOT: {
      need(8);
      const [x, y, z, yaw, pitch, roll, fov] = arr.slice(1, 8).map(Number);
      if (![x, y, z, yaw, pitch, roll, fov].every(Number.isFinite)) throw new ProtocolError('CAMERA_SNAPSHOT has a non-finite value');
      return { type: 'cameraSnapshot', pose: { x, y, z, yaw, pitch, roll, fov } };
    }
    case S2C.ACTOR_SPAWNED: {
      need(9);
      const [x, y, z, bodyYaw] = [arr[4], arr[5], arr[6], arr[7]].map(Number);
      if (![x, y, z, bodyYaw].every(Number.isFinite)) throw new ProtocolError('ACTOR_SPAWNED has a non-finite value');
      return {
        type: 'actorSpawned',
        clientActorId: String(arr[1]),
        uuid: String(arr[2]),
        actorId: Number(arr[3]),
        x,
        y,
        z,
        bodyYaw,
        name: String(arr[8]),
      };
    }
    case S2C.REPLAY_FRAME: {
      need(17);
      const tickIndex = Number(arr[1]);
      const [cx, cy, cz, cyaw, cpitch, croll, cfov] = arr.slice(2, 9).map(Number);
      const [px, py, pz, pyaw, ppitch, pbody] = arr.slice(9, 15).map(Number);
      if (![tickIndex, cx, cy, cz, cyaw, cpitch, croll, cfov, px, py, pz, pyaw, ppitch, pbody].every(Number.isFinite)) {
        throw new ProtocolError('REPLAY_FRAME has a non-finite value');
      }
      return {
        type: 'replayFrame',
        tickIndex,
        camera: { x: cx, y: cy, z: cz, yaw: cyaw, pitch: cpitch, roll: croll, fov: cfov },
        playerX: px,
        playerY: py,
        playerZ: pz,
        playerYaw: pyaw,
        playerPitch: ppitch,
        playerBodyYaw: pbody,
        sneaking: Boolean(arr[15]),
        sprinting: Boolean(arr[16]),
        bones: decodeReplayBones(arr[17]),
      };
    }
    case S2C.CAMERA_RELEASED:
      return { type: 'cameraReleased' };
    case S2C.ERROR:
      need(3);
      return { type: 'error', code: Number(arr[1]), message: String(arr[2]) };
    default:
      throw new ProtocolError(`unknown S2C packet type ${String(arr[0])}`);
  }
}

/** Trailing REPLAY_FRAME field: `nil` / absent, or `[[name, rx, ry, rz, px, py, pz], ...]`. */
function decodeReplayBones(raw: unknown): Record<string, ReplayBone> {
  const out: Record<string, ReplayBone> = Object.create(null);
  if (raw == null) return out;
  if (!Array.isArray(raw)) throw new ProtocolError('REPLAY_FRAME bones is not an array');
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length < 7) throw new ProtocolError('REPLAY_FRAME bone needs 7 elements');
    const name = String(entry[0]);
    const [rx, ry, rz, px, py, pz] = entry.slice(1, 7).map(Number);
    if (![rx, ry, rz, px, py, pz].every(Number.isFinite)) {
      throw new ProtocolError('REPLAY_FRAME bone has a non-finite value');
    }
    out[name] = { rx, ry, rz, px, py, pz };
  }
  return out;
}

/** `[0x20, countdownSeconds]` — sets F7 in-game replay recording countdown (0..15s). */
export function encodeSetReplayConfig(countdownSeconds: number): Frame {
  const clamped = Math.max(0, Math.min(15, Math.round(countdownSeconds)));
  return new Uint8Array([0x92, C2S.SET_REPLAY_CONFIG, clamped]);
}

function decodeAnchor(value: unknown): Anchor | null {
  if (!Array.isArray(value) || value.length < 4) return null;
  const [x, y, z, bodyYaw] = value.slice(0, 4).map(Number);
  return [x, y, z, bodyYaw].every(Number.isFinite) ? { x, y, z, bodyYaw } : null;
}

function decodeActorInfos(value: unknown): ActorInfo[] {
  if (!Array.isArray(value)) return [];
  const out: ActorInfo[] = [];
  for (const item of value) {
    if (!Array.isArray(item) || item.length < 9) continue;
    const uuid = String(item[0]);
    const actorId = Number(item[1]);
    const [x, y, z, yaw, pitch, bodyYaw] = item.slice(2, 8).map(Number);
    const name = String(item[8]);
    if (!Number.isInteger(actorId) || ![x, y, z, yaw, pitch, bodyYaw].every(Number.isFinite)) continue;
    out.push({ uuid, actorId, x, y, z, yaw, pitch, bodyYaw, name });
  }
  return out;
}
