import { describe, expect, it } from 'vitest';
import { decode } from '@msgpack/msgpack';
import {
  decodeS2C,
  encodeHello,
  encodePing,
  encodeResetPose,
  encodeSetBones,
  encodeSetHeadRot,
  encodeSetModel,
  encodeUploadModel,
  IDENTITY_BONE,
  MODEL_ID,
  Target,
} from './packets';

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => Uint8Array.from(s.match(/../g)!, (b) => parseInt(b, 16));

describe('C2S encoding', () => {
  it('matches the SET_HEAD_ROT golden vector shared with the Java tests', () => {
    // docs/protocol.md and PacketCodecTest.SET_HEAD_ROT_HEX
    expect(hex(encodeSetHeadRot(8000, Target.SELECTED, 45, -90, 0))).toBe(
      '9610ce00001f4000ca42340000cac2b40000ca00000000',
    );
  });

  it('matches the SET_BONES golden vector shared with the Java tests', () => {
    // docs/protocol.md and PacketCodecTest.SET_BONES_HEX
    const head = { ...IDENTITY_BONE, rx: 10, ry: -20, py: 1.5 };
    expect(hex(encodeSetBones(1, Target.PLAYER, [['head', head]]))).toBe(
      '9411ce000000010191' + '9aa468656164' +
        'ca41200000' + 'cac1a00000' + 'ca00000000' +
        'ca00000000' + 'ca3fc00000' + 'ca00000000' +
        'ca3f800000' + 'ca3f800000' + 'ca3f800000',
    );
  });

  it('produces valid MessagePack for SET_BONES, including array16 and long names', () => {
    const bones = Array.from({ length: 20 }, (_, i) => [`bone_${i}_${'x'.repeat(30)}`, { ...IDENTITY_BONE, rx: i }] as const);
    const [type, seq, target, list] = decode(encodeSetBones(0xffffffff, Target.SELECTED, bones)) as [number, number, number, unknown[][]];
    expect([type, seq, target, list.length]).toEqual([0x11, 0xffffffff, 0, 20]);
    expect(list[19]).toEqual([bones[19][0], 19, 0, 0, 0, 0, 0, 1, 1, 1]);
  });

  it('encodes HELLO, PING, SET_MODEL and RESET_POSE', () => {
    expect(decode(encodeHello('web'))).toEqual([0x01, 3, 'web']);
    expect(decode(encodePing(1234.5))).toEqual([0x02, 1234.5]);
    expect(decode(encodeSetModel(Target.PLAYER, 'bbmodel:dragon'))).toEqual([0x12, 1, 'bbmodel:dragon']);
    expect(decode(encodeResetPose(Target.SELECTED))).toEqual([0x13, 0]);
  });

  it('validates model ids like the mod does', () => {
    for (const ok of ['player', 'player:Notch', 'bbmodel:dragon_01']) expect(MODEL_ID.test(ok)).toBe(true);
    for (const bad of ['zombie', 'player:', 'bbmodel:../x', 'bbmodel:a.b']) expect(MODEL_ID.test(bad)).toBe(false);
  });
});

describe('S2C decoding', () => {
  it('decodes STATUS bytes produced by the Java encoder', () => {
    // PacketCodecTest.statusBytes
    expect(decodeS2C(unhex('96cc902a3c3bc3a0'))).toEqual({
      type: 'status',
      lastAppliedSeq: 42,
      rxHz: 60,
      applyHz: 59,
      targetFound: true,
      targetDesc: '',
    });
  });

  it('accepts a v1 STATUS without targetDesc', () => {
    expect(decodeS2C(unhex('95cc902a3c3bc3'))).toMatchObject({ type: 'status', targetDesc: '' });
  });

  it('rejects unknown packets', () => {
    expect(() => decodeS2C(unhex('917f'))).toThrow();
  });
});

describe('model upload', () => {
  it('matches the UPLOAD_MODEL golden vector shared with the Java tests', () => {
    // docs/protocol.md and PacketCodecTest.decodesGoldenUploadModel: id "x", data "{}"
    expect(hex(encodeUploadModel('x', new TextEncoder().encode('{}')))).toBe('9314a178c4027b7d');
  });

  it('uses bin16/bin32 for larger models and rejects bad ids', () => {
    const frame = encodeUploadModel('dragon', new Uint8Array(70_000));
    expect(frame[0]).toBe(0x93);
    expect(decode(frame)).toEqual([0x14, 'dragon', expect.any(Uint8Array)]);
    expect(() => encodeUploadModel('../evil', new Uint8Array(1))).toThrow(RangeError);
  });

  it('decodes MODEL_STATUS', () => {
    const bytes = Uint8Array.from([0x94, 0xcc, 0x91, 0xa1, 0x78, 0xc3, 0xa0]); // [0x91, "x", true, ""]
    expect(decodeS2C(bytes)).toEqual({ type: 'modelStatus', modelId: 'x', ok: true, message: '' });
  });
});
