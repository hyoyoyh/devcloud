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
        // [0x90, 42, 60, 59, true, ""]
        assertArrayEquals(hex("96cc902a3c3bc3a0"),
                PacketCodec.encodeS2C(new S2CPacket.Status(42, 60, 59, true, "")));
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
