// Wire protocol v4. Canonical byte spec: docs/protocol.md (mirrors mod/.../protocol/Protocol.java).
// Every WebSocket binary frame carries one MessagePack array: [type, ...fields].
import { decode, encode } from '@msgpack/msgpack';

export const PROTOCOL_VERSION = 4;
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
} as const;
export const S2C = {
  WELCOME: 0x81,
  PONG: 0x82,
  STATUS: 0x90,
  MODEL_STATUS: 0x91,
  VIDEO_FRAME: 0x92,
  CAMERA_SNAPSHOT: 0x93,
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

/** SELECTED = entity picked in game with /mcsb select (or the last spawned actor); PLAYER = the local player. */
export const Target = { SELECTED: 0, PLAYER: 1 } as const;
export type Target = (typeof Target)[keyof typeof Target];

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
export interface Status {
  type: 'status';
  lastAppliedSeq: number;
  rxHz: number;
  applyHz: number;
  targetFound: boolean;
  targetDesc: string;
  /** v4: where the selected entity is; null when it is not loaded (or the mod is older). */
  anchor: Anchor | null;
}
/** Result of an UPLOAD_MODEL; `message` carries the parse error when `ok` is false. */
export interface ModelStatus { type: 'modelStatus'; modelId: string; ok: boolean; message: string }
export interface VideoFrame { type: 'videoFrame'; frameId: number; width: number; height: number; mode: number; jpeg: Uint8Array }
/** The in-game camera when F9 was pressed. */
export interface CameraSnapshot { type: 'cameraSnapshot'; pose: CameraPose }
export interface BridgeError { type: 'error'; code: number; message: string }
export type S2CPacket = Welcome | Pong | Status | ModelStatus | VideoFrame | CameraSnapshot | BridgeError;

/** Frames handed to WebSocket.send() must be backed by a plain ArrayBuffer. */
export type Frame = Uint8Array<ArrayBuffer>;

export function encodeHello(clientName: string): Frame {
  return new Uint8Array(encode([C2S.HELLO, PROTOCOL_VERSION, clientName]));
}

export function encodePing(clientTime: number): Frame {
  // forceFloat32 is off by default, so a fractional performance.now() goes out as float64.
  return new Uint8Array(encode([C2S.PING, clientTime]));
}

export function encodeSetModel(target: Target, modelId: string): Frame {
  return new Uint8Array(encode([C2S.SET_MODEL, target, modelId]));
}

export function encodeResetPose(target: Target): Frame {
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

/** `[0x15, enabled]`: whether this connection receives VIDEO_FRAME packets. */
export function encodeCameraStream(enabled: boolean): Frame {
  return new Uint8Array([0x92, C2S.CAMERA_STREAM, enabled ? 0xc3 : 0xc2]);
}

export const SET_VIRTUAL_CAMERA_SIZE = 50;

/**
 * Up to 60 Hz while the camera track plays, so written by hand with a fixed layout: position as float64 (world
 * coordinates need the precision), angles and FOV as float32. `null` turns the virtual camera off: `92 16 C2`.
 *
 *   99 | 16 | C3 | CB x | CB y | CB z | CA yaw | CA pitch | CA roll | CA fov
 */
export function encodeSetVirtualCamera(pose: CameraPose | null): Frame {
  if (!pose) return new Uint8Array([0x92, C2S.SET_VIRTUAL_CAMERA, 0xc2]);
  const w = new Writer(SET_VIRTUAL_CAMERA_SIZE);
  w.u8(0x99).u8(C2S.SET_VIRTUAL_CAMERA).u8(0xc3);
  w.f64(pose.x).f64(pose.y).f64(pose.z).f32(pose.yaw).f32(pose.pitch).f32(pose.roll).f32(pose.fov);
  return w.done();
}

export const SET_HEAD_ROT_SIZE = 23;

/**
 * v1-compatible head-only packet, kept for tools that only drive the head.
 *
 *   96 | 10 | CE seq(u32) | target(fixint) | CA x(f32) | CA y(f32) | CA z(f32)
 */
export function encodeSetHeadRot(seq: number, target: Target, x: number, y: number, z: number): Frame {
  const w = new Writer(SET_HEAD_ROT_SIZE);
  w.u8(0x96).u8(C2S.SET_HEAD_ROT).u32(seq).u8(target).f32(x).f32(y).f32(z);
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
  const utf8 = new TextEncoder();
  const names = bones.map(([name]) => utf8.encode(name));
  let size = 1 + 1 + 5 + 1 + (bones.length < 16 ? 1 : 3);
  for (const name of names) size += 1 + (name.length < 32 ? 1 : 2) + name.length + BONE_FLOATS * 5;

  const w = new Writer(size);
  w.u8(0x94).u8(C2S.SET_BONES).u32(seq).u8(target);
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
    case S2C.ERROR:
      need(3);
      return { type: 'error', code: Number(arr[1]), message: String(arr[2]) };
    default:
      throw new ProtocolError(`unknown S2C packet type ${String(arr[0])}`);
  }
}

function decodeAnchor(value: unknown): Anchor | null {
  if (!Array.isArray(value) || value.length < 4) return null;
  const [x, y, z, bodyYaw] = value.slice(0, 4).map(Number);
  return [x, y, z, bodyYaw].every(Number.isFinite) ? { x, y, z, bodyYaw } : null;
}
