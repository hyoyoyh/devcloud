package com.mcstudio.bridge.protocol;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.mcstudio.bridge.pose.BoneTransform;

class PacketCodecTest {
    /** Golden vectors from docs/protocol.md; web/src/protocol/packets.test.ts checks the same bytes. */
    static final String SET_HEAD_ROT_HEX = "9610ce00001f4000ca42340000cac2b40000ca00000000";
    static final String SET_BONES_HEX = "9411ce000000010191" + "9aa468656164"
            + "ca41200000" + "cac1a00000" + "ca00000000"
            + "ca00000000" + "ca3fc00000" + "ca00000000"
            + "ca3f800000" + "ca3f800000" + "ca3f800000";

    private static byte[] hex(String s) {
        return HexFormat.of().parseHex(s);
    }

    @Test
    void decodesGoldenSetHeadRot() throws ProtocolException {
        byte[] bytes = hex(SET_HEAD_ROT_HEX);
        assertEquals(23, bytes.length);
        assertEquals(new C2SPacket.SetHeadRot(8000, Target.SELECTED, 45f, -90f, 0f), PacketCodec.decodeC2S(bytes));
    }

    @Test
    void decodesGoldenSetBones() throws ProtocolException {
        C2SPacket.SetBones expected = new C2SPacket.SetBones(1, Target.PLAYER,
                Map.of("head", new BoneTransform(10, -20, 0, 0, 1.5f, 0, 1, 1, 1)));
        assertEquals(expected, PacketCodec.decodeC2S(hex(SET_BONES_HEX)));
    }

    @Test
    void acceptsCompactNumberEncodings() throws ProtocolException {
        // [0x10, 1, 1, 45, -90, 0.5] with seq/angles as fixints and z as float64
        byte[] bytes = hex("96100101" + "2d" + "d0a6" + "cb3fe0000000000000");
        assertEquals(new C2SPacket.SetHeadRot(1, Target.PLAYER, 45f, -90f, 0.5f), PacketCodec.decodeC2S(bytes));
    }

    @Test
    void ignoresTrailingFields() throws ProtocolException {
        // HELLO with an extra trailing element (forward compatibility)
        assertEquals(new C2SPacket.Hello(2, "z"), PacketCodec.decodeC2S(hex("940102a17ac0")));
    }

    @Test
    void c2sRoundTrip() throws ProtocolException {
        Map<String, BoneTransform> bones = new LinkedHashMap<>();
        bones.put("head", BoneTransform.rotation(1, 2, 3));
        bones.put("left_arm", new BoneTransform(-90, 0, 12.5f, 1, 2, 3, 1, 2, 0.5f));
        for (C2SPacket packet : new C2SPacket[] {
                new C2SPacket.Hello(2, "web-dashboard"),
                new C2SPacket.Ping(1234.5678),
                new C2SPacket.SetHeadRot(0xFFFF_FFFFL, Target.PLAYER, -179.5f, 12.25f, 90f),
                new C2SPacket.SetBones(42, Target.SELECTED, bones),
                new C2SPacket.SetModel(Target.SELECTED, "bbmodel:dragon_01"),
                new C2SPacket.SetModel(Target.PLAYER, "player:Notch"),
                new C2SPacket.ResetPose(Target.PLAYER),
        }) {
            assertEquals(packet, PacketCodec.decodeC2S(PacketCodec.encodeC2S(packet)));
        }
    }

    @Test
    void s2cRoundTrip() throws ProtocolException {
        for (S2CPacket packet : new S2CPacket[] {
                new S2CPacket.Welcome(2, "0.2.0", "client"),
                new S2CPacket.Pong(98765.4321),
                new S2CPacket.Status(42, 60, 59, true, "Studio Actor"),
                new S2CPacket.Error(Protocol.ERR_MALFORMED, "bad"),
        }) {
            assertEquals(packet, PacketCodec.decodeS2C(PacketCodec.encodeS2C(packet)));
        }
    }

    @Test
    void statusBytes() {
        // [0x90, 42, 60, 59, true, "", nil]
        assertArrayEquals(hex("97cc902a3c3bc3a0c0"),
                PacketCodec.encodeS2C(new S2CPacket.Status(42, 60, 59, true, "")));
    }

    // ---------------------------------------------------------------- v4 (camera); same bytes in packets.test.ts

    static final String POSE_HEX = "cb3ff8000000000000" + "cb4050000000000000" + "cbc002000000000000"
            + "ca42b40000" + "cac1700000" + "ca00000000" + "ca428c0000";
    static final CameraPose POSE = new CameraPose(1.5, 64, -2.25, 90, -15, 0, 70);

    @Test
    void statusWithAnchorBytes() throws ProtocolException {
        // [0x90, 42, 60, 59, true, "", [10.5, 64.0, -3.0, 90f]]
        String bytes = "97cc902a3c3bc3a0" + "94cb4025000000000000cb4050000000000000cbc008000000000000ca42b40000";
        S2CPacket.Status status = new S2CPacket.Status(42, 60, 59, true, "", new S2CPacket.Anchor(10.5, 64, -3, 90));
        assertArrayEquals(hex(bytes), PacketCodec.encodeS2C(status));
        assertEquals(status, PacketCodec.decodeS2C(hex(bytes)));
        // a v3 STATUS without the anchor still decodes
        assertEquals(new S2CPacket.Status(42, 60, 59, true, ""), PacketCodec.decodeS2C(hex("96cc902a3c3bc3a0")));
    }

    @Test
    void decodesGoldenCameraPackets() throws ProtocolException {
        assertEquals(new C2SPacket.CameraStream(true), PacketCodec.decodeC2S(hex("9215c3")));
        assertEquals(new C2SPacket.CameraStream(false), PacketCodec.decodeC2S(hex("9215c2")));
        assertEquals(new C2SPacket.SetVirtualCamera(null), PacketCodec.decodeC2S(hex("9216c2")));
        assertEquals(new C2SPacket.SetVirtualCamera(POSE), PacketCodec.decodeC2S(hex("9916c3" + POSE_HEX)));
        // extended 10-element packet with overrideActive = true / false
        assertEquals(new C2SPacket.SetVirtualCamera(POSE, true), PacketCodec.decodeC2S(hex("9a16c3" + POSE_HEX + "c3")));
        assertEquals(new C2SPacket.SetVirtualCamera(POSE, false), PacketCodec.decodeC2S(hex("9a16c3" + POSE_HEX + "c2")));
        // inactive with stale pose fields: the fields are ignored
        assertEquals(new C2SPacket.SetVirtualCamera(null), PacketCodec.decodeC2S(hex("9916c2" + POSE_HEX)));
        // integer encodings are accepted too: [0x16, true, 1, 64, -2, 90, -15, 0, 70]
        assertEquals(new C2SPacket.SetVirtualCamera(new CameraPose(1, 64, -2, 90, -15, 0, 70)),
                PacketCodec.decodeC2S(hex("9916c301" + "40" + "fe" + "5a" + "f1" + "00" + "46")));
    }

    @Test
    void cameraPacketsRoundTrip() throws ProtocolException {
        for (C2SPacket packet : new C2SPacket[] {
                new C2SPacket.CameraStream(true),
                new C2SPacket.SetVirtualCamera(null),
                new C2SPacket.SetVirtualCamera(new CameraPose(-29_999_984.25, -64, 12345.678, -179.5f, 89.9f, 15f, 30f)),
                new C2SPacket.SetVirtualCamera(POSE, true),
        }) {
            assertEquals(packet, PacketCodec.decodeC2S(PacketCodec.encodeC2S(packet)));
        }
        assertArrayEquals(hex("9916c3" + POSE_HEX), PacketCodec.encodeC2S(new C2SPacket.SetVirtualCamera(POSE)));
        assertArrayEquals(hex("9a16c3" + POSE_HEX + "c3"), PacketCodec.encodeC2S(new C2SPacket.SetVirtualCamera(POSE, true)));
    }

    @Test
    void cameraSnapshotBytes() throws ProtocolException {
        byte[] bytes = hex("98cc93" + POSE_HEX);
        assertArrayEquals(bytes, PacketCodec.encodeS2C(new S2CPacket.CameraSnapshot(POSE)));
        assertEquals(new S2CPacket.CameraSnapshot(POSE), PacketCodec.decodeS2C(bytes));
    }

    @Test
    void videoFrameBytes() throws ProtocolException {
        // [0x92, 7, 640, 360, 0, bin(FF D8 FF D9)]
        byte[] bytes = hex("96cc9207cd0280cd016800c404ffd8ffd9");
        byte[] jpeg = hex("ffd8ffd9");
        assertArrayEquals(bytes, PacketCodec.encodeS2C(new S2CPacket.VideoFrame(7, 640, 360, 0, jpeg)));
        S2CPacket.VideoFrame decoded = (S2CPacket.VideoFrame) PacketCodec.decodeS2C(bytes);
        assertEquals(7, decoded.frameId());
        assertEquals(640, decoded.width());
        assertEquals(360, decoded.height());
        assertEquals(Protocol.VIDEO_MODE_WORLD, decoded.mode());
        assertArrayEquals(jpeg, decoded.jpeg());
    }

    @Test
    void rejectsBadCameraPoses() {
        // fov 0 and fov 171
        assertCode(Protocol.ERR_MALFORMED, "9916c3" + POSE_HEX.replace("ca428c0000", "ca00000000"));
        assertCode(Protocol.ERR_MALFORMED, "9916c3" + POSE_HEX.replace("ca428c0000", "ca432b0000"));
        // NaN x
        assertCode(Protocol.ERR_MALFORMED, "9916c3" + POSE_HEX.replace("cb3ff8000000000000", "cb7ff8000000000000"));
        // active but pose fields missing
        assertCode(Protocol.ERR_MALFORMED, "9316c301");
    }

    @Test
    void rejectsBadInput() {
        assertCode(Protocol.ERR_UNKNOWN_PACKET, "917f");
        assertCode(Protocol.ERR_MALFORMED, "c1");
        // SET_HEAD_ROT with only 3 elements
        assertCode(Protocol.ERR_MALFORMED, "93100100");
        // negative target (-1 = 0xFF in MessagePack fixint)
        assertCode(Protocol.ERR_MALFORMED, "961001ff00000000");
        // malformed UUID string target "bad"
        assertCode(Protocol.ERR_MALFORMED, "961001a3626164000000");
        // boolean target (true = 0xC3)
        assertCode(Protocol.ERR_MALFORMED, "9213c3");
        // NaN angle
        assertCode(Protocol.ERR_MALFORMED, "96100100ca7fc000000000");
        // SET_MODEL with a path-traversal bbmodel id: [0x12, 0, "bbmodel:../x"]
        assertCode(Protocol.ERR_MALFORMED, "931200ac62626d6f64656c3a2e2e2f78");
        // SET_BONES with an invalid bone name "a b"
        assertCode(Protocol.ERR_MALFORMED, "9411010091" + "9a" + "a3612062" + "00".repeat(9));
    }

    private static void assertCode(int code, String hexBytes) {
        assertEquals(code, assertThrows(ProtocolException.class, () -> PacketCodec.decodeC2S(hex(hexBytes))).code());
    }

    @Test
    void uploadModelRoundTripsAndKeepsAllBytes() throws ProtocolException {
        byte[] data = new byte[300_000];
        for (int i = 0; i < data.length; i++) {
            data[i] = (byte) (i * 31);
        }
        byte[] bytes = PacketCodec.encodeC2S(new C2SPacket.UploadModel("dragon_2", data));
        assertEquals(0x93, bytes[0] & 0xFF); // fixarray(3)
        assertEquals(Protocol.C2S_UPLOAD_MODEL, bytes[1]);
        C2SPacket.UploadModel decoded = (C2SPacket.UploadModel) PacketCodec.decodeC2S(bytes);
        assertEquals("dragon_2", decoded.modelId());
        assertArrayEquals(data, decoded.data());
    }

    @Test
    void decodesGoldenUploadModel() throws ProtocolException {
        // 93 14 | a1 'x' | c4 02 '{}'
        C2SPacket.UploadModel m = (C2SPacket.UploadModel) PacketCodec.decodeC2S(hex("9314a178c4027b7d"));
        assertEquals("x", m.modelId());
        assertArrayEquals(new byte[] {'{', '}'}, m.data());
    }

    @Test
    void uploadModelRejectsBadIdsAndOversizePayloads() {
        byte[] badId = PacketCodec.encodeC2S(new C2SPacket.UploadModel("../evil", new byte[0]));
        assertEquals(Protocol.ERR_MALFORMED, assertThrows(ProtocolException.class, () -> PacketCodec.decodeC2S(badId)).code());
        // bin32 header claiming one byte more than allowed, no payload needed to be rejected
        byte[] huge = hex("9314a178c6" + String.format("%08x", Protocol.MAX_UPLOAD_BYTES + 1));
        assertEquals(Protocol.ERR_MALFORMED, assertThrows(ProtocolException.class, () -> PacketCodec.decodeC2S(huge)).code());
    }

    @Test
    void modelStatusRoundTrips() throws ProtocolException {
        S2CPacket.ModelStatus ok = new S2CPacket.ModelStatus("dragon", true, "");
        assertEquals(ok, PacketCodec.decodeS2C(PacketCodec.encodeS2C(ok)));
        S2CPacket.ModelStatus bad = new S2CPacket.ModelStatus("dragon", false, "invalid .bbmodel: x");
        assertEquals(bad, PacketCodec.decodeS2C(PacketCodec.encodeS2C(bad)));
    }

    @Test
    void stepCPacketsRoundTrip() throws ProtocolException {
        byte[] png = new byte[] {(byte) 0x89, 0x50, 0x4E, 0x47};
        C2SPacket.UpdateTexture tex = (C2SPacket.UpdateTexture) PacketCodec.decodeC2S(
                PacketCodec.encodeC2S(new C2SPacket.UpdateTexture("textures/entity/steve.png", png)));
        assertEquals("textures/entity/steve.png", tex.textureId());
        assertArrayEquals(png, tex.pngData());

        C2SPacket.SetWorldEnv env = new C2SPacket.SetWorldEnv(true, 18000L, 2);
        assertEquals(env, PacketCodec.decodeC2S(PacketCodec.encodeC2S(env)));

        C2SPacket.ToggleShader sh = new C2SPacket.ToggleShader(true);
        assertEquals(sh, PacketCodec.decodeC2S(PacketCodec.encodeC2S(sh)));

        C2SPacket.StartExport ex = new C2SPacket.StartExport(1920, 1080, 60, 0, 240, "scene1", "mp4");
        assertEquals(ex, PacketCodec.decodeC2S(PacketCodec.encodeC2S(ex)));

        C2SPacket.SpawnActor spDefault = new C2SPacket.SpawnActor("bbmodel:test_skin_player", false, 0, 0, 0, 0);
        assertEquals(spDefault, PacketCodec.decodeC2S(PacketCodec.encodeC2S(spDefault)));

        C2SPacket.SpawnActor spAt = new C2SPacket.SpawnActor("player", true, 1.5, 64.0, -2.5, 90.0f);
        assertEquals(spAt, PacketCodec.decodeC2S(PacketCodec.encodeC2S(spAt)));

        C2SPacket.SetGizmoState gz = new C2SPacket.SetGizmoState(true, "right_arm", "head", 1, "Y", true);
        assertEquals(gz, PacketCodec.decodeC2S(PacketCodec.encodeC2S(gz)));

        C2SPacket.SetActorProps ap = new C2SPacket.SetActorProps(
                Target.SELECTED, "textures/entity/steve.png", false, 0x80FF3366, 12, "walk");
        assertEquals(ap, PacketCodec.decodeC2S(PacketCodec.encodeC2S(ap)));

        C2SPacket.SetActorProps apWhite = new C2SPacket.SetActorProps(
                Target.PLAYER, "", true, 0xFFFFFFFF, -1, "none");
        assertEquals(apWhite, PacketCodec.decodeC2S(PacketCodec.encodeC2S(apWhite)));
    }

    @Test
    void cameraStreamProfileRoundTripsAndClamps() throws ProtocolException {
        // Default profile encodes as legacy 2-element packet [0x15, true]
        byte[] legacy = PacketCodec.encodeC2S(new C2SPacket.CameraStream(true));
        assertArrayEquals(hex("9215c3"), legacy);
        assertEquals(new C2SPacket.CameraStream(true, 640, 360, 24, 75), PacketCodec.decodeC2S(legacy));

        // Extended 6-element HD & vertical Shorts (1080x1920) profiles round-trip cleanly
        C2SPacket.CameraStream hd = new C2SPacket.CameraStream(true, 1280, 720, 30, 85);
        byte[] hdBytes = PacketCodec.encodeC2S(hd);
        assertEquals(0x96, hdBytes[0] & 0xFF);
        assertEquals(hd, PacketCodec.decodeC2S(hdBytes));

        C2SPacket.CameraStream shorts = new C2SPacket.CameraStream(true, 1080, 1920, 30, 85);
        assertEquals(shorts, PacketCodec.decodeC2S(PacketCodec.encodeC2S(shorts)));

        // Out-of-range values clamp safely into protocol bounds (even dimensions)
        C2SPacket.CameraStream clamped = (C2SPacket.CameraStream) PacketCodec.decodeC2S(
                PacketCodec.encodeC2S(new C2SPacket.CameraStream(true, 9999, 101, 200, 10)));
        assertEquals(new C2SPacket.CameraStream(true, 1920, 180, 60, 30), clamped);
    }

    // ---------------------------------------------------------------- v5 (multi-actor targets, transform, despawn)

    static final UUID ACTOR_UUID = UUID.fromString("123e4567-e89b-12d3-a456-426614174000");
    static final String SET_ACTOR_TRANSFORM_SLOT2_HEX = "9b1f02"
            + "cb3ff8000000000000" + "cb4050000000000000" + "cbc002000000000000"
            + "ca42b40000" + "cac1700000" + "ca42340000"
            + "ca3f800000" + "ca40000000" + "ca3f000000";

    @Test
    void multiActorTargetsAndLifecyclePacketsRoundTrip() throws ProtocolException {
        Target slot2 = Target.ofSlot(2);
        Target slot200 = Target.ofSlot(200);
        Target slot70000 = Target.ofSlot(70000);
        Target uuidTarget = Target.ofUuid(ACTOR_UUID);
        Map<String, BoneTransform> bones = Map.of("head", BoneTransform.rotation(15, -30, 5));

        for (C2SPacket packet : new C2SPacket[] {
                new C2SPacket.SetBones(10, slot2, bones),
                new C2SPacket.SetBones(11, slot200, bones),
                new C2SPacket.SetBones(12, slot70000, bones),
                new C2SPacket.SetBones(13, uuidTarget, bones),
                new C2SPacket.SetHeadRot(14, uuidTarget, 10f, 20f, 30f),
                new C2SPacket.SetModel(slot2, "bbmodel:hero_a"),
                new C2SPacket.SetModel(uuidTarget, "player:Alex"),
                new C2SPacket.ResetPose(slot2),
                new C2SPacket.ResetPose(uuidTarget),
                new C2SPacket.SetActorProps(slot2, "tex/a.png", true, 0xFF112233, 10, "walk"),
                new C2SPacket.SetActorProps(uuidTarget, "", false, 0x80FFFFFF, -1, "idle"),
                new C2SPacket.DespawnActor(slot2),
                new C2SPacket.DespawnActor(uuidTarget),
                new C2SPacket.SetActorTransform(slot2, 1.5, 64.0, -2.25, 90f, -15f, 45f, 1f, 2f, 0.5f),
                new C2SPacket.SetActorTransform(uuidTarget, -12.5, 70.25, 33.75, 180f, 0f, 180f, 1.5f, 1.5f, 1.5f),
                new C2SPacket.SpawnActor("bbmodel:hero_a", false, 0, 0, 0, 0, "actor-web-1"),
                new C2SPacket.SpawnActor("bbmodel:hero_b", true, 5.5, 64.0, -3.5, 45f, "actor-web-2"),
                new C2SPacket.SetGizmoState(true, "head", "", 0, "X", true, slot2),
                new C2SPacket.SetGizmoState(true, "right_arm", "head", 1, "Y", false, uuidTarget),
        }) {
            assertEquals(packet, PacketCodec.decodeC2S(PacketCodec.encodeC2S(packet)));
        }

        // Golden vectors shared with web/src/protocol/packets.test.ts
        assertArrayEquals(hex("921e02"), PacketCodec.encodeC2S(new C2SPacket.DespawnActor(slot2)));
        assertEquals(new C2SPacket.DespawnActor(slot2), PacketCodec.decodeC2S(hex("921e02")));

        C2SPacket.SetActorTransform goldenTf = new C2SPacket.SetActorTransform(
                slot2, 1.5, 64.0, -2.25, 90f, -15f, 45f, 1f, 2f, 0.5f);
        assertArrayEquals(hex(SET_ACTOR_TRANSFORM_SLOT2_HEX), PacketCodec.encodeC2S(goldenTf));
        assertEquals(goldenTf, PacketCodec.decodeC2S(hex(SET_ACTOR_TRANSFORM_SLOT2_HEX)));

        // S2C_ACTOR_SPAWNED and S2C_STATUS with multi-actor list
        S2CPacket.ActorSpawned spawned = new S2CPacket.ActorSpawned(
                "actor-web-1", ACTOR_UUID.toString(), 2, 10.5, 64.0, -4.25, 180f, "Studio Actor");
        assertEquals(spawned, PacketCodec.decodeS2C(PacketCodec.encodeS2C(spawned)));

        S2CPacket.Status statusWithActors = new S2CPacket.Status(
                99, 60, 60, true, "Studio Actor",
                new S2CPacket.Anchor(10.5, 64.0, -4.25, 180f),
                List.of(
                        new S2CPacket.ActorInfo(ACTOR_UUID.toString(), 2, 10.5, 64.0, -4.25, 180f, 0f, 180f, "Actor A"),
                        new S2CPacket.ActorInfo("00000000-0000-0000-0000-0000000000b2", 3, -3.0, 65.0, 8.0, 90f, 5f, 90f, "Actor B")));
        assertEquals(statusWithActors, PacketCodec.decodeS2C(PacketCodec.encodeS2C(statusWithActors)));
    }

    @Test
    void rejectsOutOfRangeActorTransformScale() {
        byte[] zeroScale = PacketCodec.encodeC2S(
                new C2SPacket.SetActorTransform(Target.ofSlot(2), 0, 64, 0, 0, 0, 0, 0f, 1f, 1f));
        assertEquals(Protocol.ERR_MALFORMED,
                assertThrows(ProtocolException.class, () -> PacketCodec.decodeC2S(zeroScale)).code());
        byte[] hugeScale = PacketCodec.encodeC2S(
                new C2SPacket.SetActorTransform(Target.ofSlot(2), 0, 64, 0, 0, 0, 0, 101f, 1f, 1f));
        assertEquals(Protocol.ERR_MALFORMED,
                assertThrows(ProtocolException.class, () -> PacketCodec.decodeC2S(hugeScale)).code());
    }

    @Test
    void replayFrameCarriesLimbPoseAsTrailingField() throws ProtocolException {
        CameraPose cam = new CameraPose(1.5, 64, -2.25, 90f, -15f, 0f, 70f);
        S2CPacket.ReplayFrame plain = new S2CPacket.ReplayFrame(0, cam, 10.5, 64, -3, 90f, 10f, 80f, false, true);
        byte[] plainBytes = PacketCodec.encodeS2C(plain);
        assertEquals(17, plainBytes[2], "no limb pose keeps the 17-element layout");
        assertEquals(plain, PacketCodec.decodeS2C(plainBytes));

        Map<String, BoneTransform> bones = new LinkedHashMap<>();
        bones.put("right_arm", new BoneTransform(-45.5f, 0f, 5f, 0f, -3.2f, 0f, 1, 1, 1));
        bones.put("left_leg", new BoneTransform(30f, 0f, 0f, 0f, 0.2f, 4f, 1, 1, 1));
        S2CPacket.ReplayFrame posed = new S2CPacket.ReplayFrame(7, cam, 10.5, 64, -3, 90f, 10f, 80f, true, false,
                bones);
        byte[] posedBytes = PacketCodec.encodeS2C(posed);
        assertEquals(18, posedBytes[2]);
        S2CPacket.ReplayFrame decoded = (S2CPacket.ReplayFrame) PacketCodec.decodeS2C(posedBytes);
        assertEquals(posed, decoded);
        assertEquals(List.of("right_arm", "left_leg"), List.copyOf(decoded.bones().keySet()));
        // Same bytes as web/src/protocol/packets.test.ts ("decodes REPLAY_FRAME limb pose")
        assertEquals(REPLAY_FRAME_BONES_HEX, HexFormat.of().formatHex(posedBytes));

        // A nil 18th element is accepted as "no limb pose".
        byte[] withNil = java.util.Arrays.copyOf(plainBytes, plainBytes.length + 1);
        withNil[2] = 18;
        withNil[withNil.length - 1] = (byte) 0xc0;
        assertEquals(plain, PacketCodec.decodeS2C(withNil));
    }

    private static final String REPLAY_FRAME_BONES_HEX = "dc0012cc9507cb3ff8000000000000cb4050000000000000cbc002000000000000ca42b40000cac1700000ca00000000"
            + "ca428c0000cb4025000000000000cb4050000000000000cbc008000000000000ca42b40000ca41200000ca42a00000c3"
            + "c29297a972696768745f61726dcac2360000ca00000000ca40a00000ca00000000cac04ccccdca0000000097a86c6566"
            + "745f6c6567ca41f00000ca00000000ca00000000ca00000000ca3e4ccccdca40800000";
}
