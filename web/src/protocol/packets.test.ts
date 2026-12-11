import { describe, expect, it } from 'vitest';
import { decode } from '@msgpack/msgpack';
import { decodeS2C, encodeHello, encodePing, encodeSetHeadRot, Target } from './packets';

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => Uint8Array.from(s.match(/../g)!, (b) => parseInt(b, 16));

describe('C2S encoding', () => {
  it('matches the SET_HEAD_ROT golden vector shared with the Java tests', () => {
    // docs/protocol.md and PacketCodecTest.SET_HEAD_ROT_HEX
    expect(hex(encodeSetHeadRot(8000, Target.ARMOR_STAND, 45, -90, 0))).toBe(
      '9610ce00001f4000ca42340000cac2b40000ca00000000',
    );
  });

  it('produces valid MessagePack for SET_HEAD_ROT', () => {
    const [type, seq, target, x, y, z] = decode(encodeSetHeadRot(0xffffffff, Target.PLAYER, 12.5, -0.25, 179)) as number[];
    expect([type, seq, target, x, y, z]).toEqual([0x10, 0xffffffff, 1, 12.5, -0.25, 179]);
  });

  it('encodes HELLO and PING', () => {
    expect(decode(encodeHello('web'))).toEqual([0x01, 1, 'web']);
    expect(decode(encodePing(1234.5))).toEqual([0x02, 1234.5]);
  });
});

describe('S2C decoding', () => {
  it('decodes STATUS bytes produced by the Java encoder', () => {
    // PacketCodecTest.statusBytes
    expect(decodeS2C(unhex('95cc902a3c3bc3'))).toEqual({
      type: 'status',
      lastAppliedSeq: 42,
      rxHz: 60,
      applyHz: 59,
      targetFound: true,
    });
  });

  it('rejects unknown packets', () => {
    expect(() => decodeS2C(unhex('917f'))).toThrow();
  });
});
