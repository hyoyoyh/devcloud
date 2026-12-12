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
  encodeCameraStream,
  encodeSetVirtualCamera,
  IDENTITY_BONE,
  SET_VIRTUAL_CAMERA_SIZE,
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
    expect(decode(encodeHello('web'))).toEqual([0x01, 4, 'web']);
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
    // PacketCodecTest.statusBytes (v4 appends a nil anchor)
    expect(decodeS2C(unhex('97cc902a3c3bc3a0c0'))).toEqual({
      type: 'status',
      lastAppliedSeq: 42,
      rxHz: 60,
      applyHz: 59,
      targetFound: true,
      targetDesc: '',
      anchor: null,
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

// v4 camera packets: the same bytes are checked by PacketCodecTest (POSE_HEX & co.) and listed in docs/protocol.md.
describe('camera packets (v4)', () => {
  const POSE_HEX =
    'cb3ff8000000000000' + 'cb4050000000000000' + 'cbc002000000000000' +
    'ca42b40000' + 'cac1700000' + 'ca00000000' + 'ca428c0000';
  const POSE = { x: 1.5, y: 64, z: -2.25, yaw: 90, pitch: -15, roll: 0, fov: 70 };

  it('encodes CAMERA_STREAM and SET_VIRTUAL_CAMERA like the golden vectors', () => {
    expect(hex(encodeCameraStream(true))).toBe('9215c3');
    expect(hex(encodeCameraStream(false))).toBe('9215c2');
    expect(hex(encodeSetVirtualCamera(null))).toBe('9216c2');
    const active = encodeSetVirtualCamera(POSE);
    expect(active.length).toBe(SET_VIRTUAL_CAMERA_SIZE);
    expect(hex(active)).toBe('9916c3' + POSE_HEX);
    // keeps world coordinates exact (float64), unlike the float32 bone values
    expect(decode(encodeSetVirtualCamera({ ...POSE, x: -29999984.123 }))).toEqual([0x16, true, -29999984.123, 64, -2.25, 90, -15, 0, 70]);
  });

  it('decodes CAMERA_SNAPSHOT, VIDEO_FRAME and STATUS with an anchor', () => {
    expect(decodeS2C(unhex('98cc93' + POSE_HEX))).toEqual({ type: 'cameraSnapshot', pose: POSE });
    const frame = decodeS2C(unhex('96cc9207cd0280cd016800c404ffd8ffd9'));
    expect(frame).toMatchObject({ type: 'videoFrame', frameId: 7, width: 640, height: 360, mode: 0 });
    expect(frame.type === 'videoFrame' && hex(frame.jpeg)).toBe('ffd8ffd9');
    const status = decodeS2C(
      unhex('97cc902a3c3bc3a0' + '94cb4025000000000000cb4050000000000000cbc008000000000000ca42b40000'),
    );
    expect(status).toMatchObject({ type: 'status', anchor: { x: 10.5, y: 64, z: -3, bodyYaw: 90 } });
    expect(decodeS2C(unhex('97cc902a3c3bc3a0c0'))).toMatchObject({ type: 'status', anchor: null });
    expect(decodeS2C(unhex('96cc902a3c3bc3a0'))).toMatchObject({ type: 'status', anchor: null }); // v3 mod
  });
});
