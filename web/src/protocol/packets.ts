// Wire protocol v1. Canonical byte spec: docs/protocol.md (mirrors mod/.../protocol/Protocol.java).
// Every WebSocket binary frame carries one MessagePack array: [type, ...fields].
import { decode, encode } from '@msgpack/msgpack';

export const PROTOCOL_VERSION = 1;
export const DEFAULT_URL = 'ws://localhost:25580';

export const C2S = { HELLO: 0x01, PING: 0x02, SET_HEAD_ROT: 0x10 } as const;
export const S2C = { WELCOME: 0x81, PONG: 0x82, STATUS: 0x90, ERROR: 0xff } as const;

export const Target = { ARMOR_STAND: 0, PLAYER: 1 } as const;
export type Target = (typeof Target)[keyof typeof Target];

export interface Welcome { type: 'welcome'; protocolVersion: number; modVersion: string; side: string }
export interface Pong { type: 'pong'; clientTime: number }
export interface Status { type: 'status'; lastAppliedSeq: number; rxHz: number; applyHz: number; targetFound: boolean }
export interface BridgeError { type: 'error'; code: number; message: string }
export type S2CPacket = Welcome | Pong | Status | BridgeError;

/** Frames handed to WebSocket.send() must be backed by a plain ArrayBuffer. */
export type Frame = Uint8Array<ArrayBuffer>;

export function encodeHello(clientName: string): Frame {
  return new Uint8Array(encode([C2S.HELLO, PROTOCOL_VERSION, clientName]));
}

export function encodePing(clientTime: number): Frame {
  // forceFloat32 is off by default, so a fractional performance.now() goes out as float64.
  return new Uint8Array(encode([C2S.PING, clientTime]));
}

export const SET_HEAD_ROT_SIZE = 23;

/**
 * Hot path (60 Hz): written by hand so the layout is fixed and angles are always float32.
 * The generic encoder would turn 45.0 into an integer and other values into float64.
 *
 *   96 | 10 | CE seq(u32) | target(fixint) | CA x(f32) | CA y(f32) | CA z(f32)
 */
export function encodeSetHeadRot(seq: number, target: Target, x: number, y: number, z: number): Frame {
  const buf = new Uint8Array(SET_HEAD_ROT_SIZE);
  const view = new DataView(buf.buffer);
  buf[0] = 0x96; // fixarray(6)
  buf[1] = C2S.SET_HEAD_ROT;
  buf[2] = 0xce; // uint32
  view.setUint32(3, seq >>> 0);
  buf[7] = target; // positive fixint
  buf[8] = 0xca; // float32
  view.setFloat32(9, x);
  buf[13] = 0xca;
  view.setFloat32(14, y);
  buf[18] = 0xca;
  view.setFloat32(19, z);
  return buf;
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
      };
    case S2C.ERROR:
      need(3);
      return { type: 'error', code: Number(arr[1]), message: String(arr[2]) };
    default:
      throw new ProtocolError(`unknown S2C packet type ${String(arr[0])}`);
  }
}
