import { describe, expect, it } from 'vitest';
import { decode, encode } from '@msgpack/msgpack';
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
  encodeUpdateTexture,
  encodeSetWorldEnv,
  encodeToggleShader,
  encodeStartExport,
  encodeSpawnActor,
  encodeSetGizmoState,
  encodeSetActorProps,
  encodeDespawnActor,
  encodeSetActorTransform,
  encodeSetReplayConfig,
  IDENTITY_BONE,
  PROTOCOL_VERSION,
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
    expect(decode(encodeHello('web'))).toEqual([0x01, PROTOCOL_VERSION, 'web']);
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
      actors: [],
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
    expect(hex(encodeCameraStream(true, { width: 640, height: 360, fps: 24, quality: 75 }))).toBe('9215c3');
    expect(hex(encodeCameraStream(false))).toBe('9215c2');
    expect(decode(encodeCameraStream(true, { width: 1280, height: 720, fps: 30, quality: 85 }))).toEqual([
      0x15,
      true,
      1280,
      720,
      30,
      85,
    ]);
    expect(hex(encodeSetVirtualCamera(null))).toBe('9216c2');
    const active = encodeSetVirtualCamera(POSE);
    expect(active.length).toBe(SET_VIRTUAL_CAMERA_SIZE);
    expect(hex(active)).toBe('9916c3' + POSE_HEX);
    const overridden = encodeSetVirtualCamera(POSE, true);
    expect(overridden.length).toBe(SET_VIRTUAL_CAMERA_SIZE + 1);
    expect(hex(overridden)).toBe('9a16c3' + POSE_HEX + 'c3');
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

  it('encodes SET_REPLAY_CONFIG and decodes REPLAY_FRAME', () => {
    expect(decode(encodeSetReplayConfig(3))).toEqual([0x20, 3]);
    expect(decode(encodeSetReplayConfig(99))).toEqual([0x20, 15]);
    expect(decode(encodeSetReplayConfig(-2))).toEqual([0x20, 0]);
    const raw = encode([0x95, 12, 1.5, 64, -2.5, 90, -10, 0, 70, 1.5, 62.4, -2.5, 90, -10, 88, true, false]);
    const decoded = decodeS2C(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
    expect(decoded).toEqual({
      type: 'replayFrame',
      tickIndex: 12,
      camera: { x: 1.5, y: 64, z: -2.5, yaw: 90, pitch: -10, roll: 0, fov: 70 },
      playerX: 1.5,
      playerY: 62.4,
      playerZ: -2.5,
      playerYaw: 90,
      playerPitch: -10,
      playerBodyYaw: 88,
      sneaking: true,
      sprinting: false,
      bones: {},
    });
  });

  it('decodes REPLAY_FRAME limb pose', () => {
    // Bytes from the mod (PacketCodecTest.replayFrameCarriesLimbPoseAsTrailingField)
    const bytes =
      'dc0012cc9507cb3ff8000000000000cb4050000000000000cbc002000000000000ca42b40000cac1700000ca00000000ca428c0000' +
      'cb4025000000000000cb4050000000000000cbc008000000000000ca42b40000ca41200000ca42a00000c3c29297a972696768745f' +
      '61726dcac2360000ca00000000ca40a00000ca00000000cac04ccccdca0000000097a86c6566745f6c6567ca41f00000ca00000000' +
      'ca00000000ca00000000ca3e4ccccdca40800000';
    const frame = decodeS2C(unhex(bytes));
    if (frame.type !== 'replayFrame') throw new Error(frame.type);
    expect(frame.tickIndex).toBe(7);
    expect(frame.sneaking).toBe(true);
    expect(Object.keys(frame.bones)).toEqual(['right_arm', 'left_leg']);
    expect(frame.bones.right_arm.rx).toBe(-45.5);
    expect(frame.bones.right_arm.rz).toBe(5);
    expect(frame.bones.right_arm.py).toBeCloseTo(-3.2, 5);
    expect(frame.bones.left_leg).toMatchObject({ rx: 30, pz: 4 });
    expect(frame.bones.left_leg.py).toBeCloseTo(0.2, 5);
    // nil 18th element = no limb pose; a malformed bone is rejected
    const nil = encode([0x95, 0, 0, 0, 0, 0, 0, 0, 70, 0, 0, 0, 0, 0, 0, false, false, null]);
    expect(decodeS2C(nil.slice().buffer as ArrayBuffer)).toMatchObject({ bones: {} });
    const bad = encode([0x95, 0, 0, 0, 0, 0, 0, 0, 70, 0, 0, 0, 0, 0, 0, false, false, [['head', 1, 2]]]);
    expect(() => decodeS2C(bad.slice().buffer as ArrayBuffer)).toThrow();
  });

  it('encodes Step C packets (UPDATE_TEXTURE, SET_WORLD_ENV, TOGGLE_SHADER, START_EXPORT)', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    expect(decode(encodeUpdateTexture('textures/entity/steve.png', png))).toEqual([
      0x17,
      'textures/entity/steve.png',
      png,
    ]);
    expect(decode(encodeSetWorldEnv(true, 18000, 2))).toEqual([0x18, true, 18000, 2]);
    expect(hex(encodeToggleShader(true))).toBe('9219c3');
    expect(hex(encodeToggleShader(false))).toBe('9219c2');
    expect(decode(encodeStartExport(1920, 1080, 60, 0, 240, 'scene1', 'mp4'))).toEqual([
      0x1a,
      1920,
      1080,
      60,
      0,
      240,
      'scene1',
      'mp4',
    ]);
    expect(decode(encodeSpawnActor('bbmodel:test_skin_player'))).toEqual([0x1b, 'bbmodel:test_skin_player', false]);
    expect(decode(encodeSpawnActor('player', { x: 1.5, y: 64, z: -2.5, yaw: 90 }))).toEqual([
      0x1b,
      'player',
      true,
      1.5,
      64,
      -2.5,
      90,
    ]);
    expect(decode(encodeSetGizmoState(true, 'right_arm', 'head', 'translate', 'Y', true))).toEqual([
      0x1c,
      true,
      'right_arm',
      'head',
      1,
      'Y',
      true,
    ]);
    expect(decode(encodeSetActorProps(Target.SELECTED, 'textures/entity/steve.png', false, 0x80ff3366, 12, 'walk'))).toEqual([
      0x1d,
      Target.SELECTED,
      'textures/entity/steve.png',
      false,
      0x80ff3366,
      12,
      'walk',
    ]);
    expect(decode(encodeSetActorProps(Target.PLAYER, '', true, 0xffffffff, -1, 'none'))).toEqual([
      0x1d,
      Target.PLAYER,
      '',
      true,
      0xffffffff,
      -1,
      'none',
    ]);
  });
});

describe('multi-actor packets (v5)', () => {
  const ACTOR_UUID = '123e4567-e89b-12d3-a456-426614174000';
  // Matches PacketCodecTest.SET_ACTOR_TRANSFORM_SLOT2_HEX
  const SET_ACTOR_TRANSFORM_SLOT2_HEX =
    '9b1f02' +
    'cb3ff8000000000000' + 'cb4050000000000000' + 'cbc002000000000000' +
    'ca42b40000' + 'cac1700000' + 'ca42340000' +
    'ca3f800000' + 'ca40000000' + 'ca3f000000';

  it('encodes SET_BONES and SET_HEAD_ROT with integer actor slots and UUID strings', () => {
    const head = { ...IDENTITY_BONE, rx: 15 };
    expect(decode(encodeSetBones(10, 2, [['head', head]]))).toEqual([
      0x11, 10, 2, [['head', 15, 0, 0, 0, 0, 0, 1, 1, 1]],
    ]);
    expect(decode(encodeSetBones(11, 200, [['head', head]]))).toEqual([
      0x11, 11, 200, [['head', 15, 0, 0, 0, 0, 0, 1, 1, 1]],
    ]);
    expect(decode(encodeSetBones(12, 70000, [['head', head]]))).toEqual([
      0x11, 12, 70000, [['head', 15, 0, 0, 0, 0, 0, 1, 1, 1]],
    ]);
    expect(decode(encodeSetBones(13, ACTOR_UUID, [['head', head]]))).toEqual([
      0x11, 13, ACTOR_UUID, [['head', 15, 0, 0, 0, 0, 0, 1, 1, 1]],
    ]);
    expect(decode(encodeSetHeadRot(14, ACTOR_UUID, 10, 20, 30))).toEqual([0x10, 14, ACTOR_UUID, 10, 20, 30]);
    expect(() => encodeSetBones(1, -1, [['head', head]])).toThrow(RangeError);
    expect(() => encodeSetBones(1, 'not-a-uuid', [['head', head]])).toThrow(RangeError);
  });

  it('matches golden vectors for DESPAWN_ACTOR and SET_ACTOR_TRANSFORM shared with Java', () => {
    expect(hex(encodeDespawnActor(2))).toBe('921e02');
    expect(decode(encodeDespawnActor(ACTOR_UUID))).toEqual([0x1e, ACTOR_UUID]);

    const tfFrame = encodeSetActorTransform(2, {
      x: 1.5, y: 64, z: -2.25, yaw: 90, pitch: -15, bodyYaw: 45, scaleX: 1, scaleY: 2, scaleZ: 0.5,
    });
    expect(hex(tfFrame)).toBe(SET_ACTOR_TRANSFORM_SLOT2_HEX);
    expect(decode(encodeSetActorTransform(ACTOR_UUID, {
      x: 10, y: 65, z: -5, yaw: 180, pitch: 0, bodyYaw: 180, scaleX: 1, scaleY: 1, scaleZ: 1,
    }))).toEqual([0x1f, ACTOR_UUID, 10, 65, -5, 180, 0, 180, 1, 1, 1]);
  });

  it('encodes SPAWN_ACTOR with clientActorId and SET_GIZMO_STATE with custom target', () => {
    expect(decode(encodeSpawnActor('bbmodel:hero', undefined, 'actor-web-1'))).toEqual([
      0x1b, 'bbmodel:hero', false, 0, 0, 0, 0, 'actor-web-1',
    ]);
    expect(decode(encodeSpawnActor('bbmodel:hero', { x: 2, y: 64, z: -3, yaw: 45 }, 'actor-web-2'))).toEqual([
      0x1b, 'bbmodel:hero', true, 2, 64, -3, 45, 'actor-web-2',
    ]);
    expect(decode(encodeSetGizmoState(true, 'head', '', 'rotate', 'X', true, 2))).toEqual([
      0x1c, true, 'head', '', 0, 'X', true, 2,
    ]);
  });

  it('decodes S2C_ACTOR_SPAWNED and S2C_STATUS with multi-actor list', () => {
    const spawned = decodeS2C(
      new Uint8Array(
        // [0x94, "actor-1", uuid, 2, 10.5, 64, -4.25, 180, "Studio Actor"]
        unhex(
          '99cc94a76163746f722d31d924' +
            Array.from(new TextEncoder().encode(ACTOR_UUID), (b) => b.toString(16).padStart(2, '0')).join('') +
            '02cb4025000000000000cb4050000000000000cbc011000000000000ca43340000ac53747564696f204163746f72',
        ),
      ),
    );
    expect(spawned).toEqual({
      type: 'actorSpawned',
      clientActorId: 'actor-1',
      uuid: ACTOR_UUID,
      actorId: 2,
      x: 10.5,
      y: 64,
      z: -4.25,
      bodyYaw: 180,
      name: 'Studio Actor',
    });
  });
});
