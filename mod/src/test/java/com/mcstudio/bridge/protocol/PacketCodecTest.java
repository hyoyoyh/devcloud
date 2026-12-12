package com.mcstudio.bridge.protocol;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;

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
        }) {
            assertEquals(packet, PacketCodec.decodeC2S(PacketCodec.encodeC2S(packet)));
        }
        assertArrayEquals(hex("9916c3" + POSE_HEX), PacketCodec.encodeC2S(new C2SPacket.SetVirtualCamera(POSE)));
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
        // unknown target 9
        assertCode(Protocol.ERR_MALFORMED, "9610010900000000");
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
}
