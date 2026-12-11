package com.mcstudio.bridge.protocol;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.HexFormat;

import org.junit.jupiter.api.Test;

class PacketCodecTest {
    /** Golden vector from docs/protocol.md; web/src/protocol/packets.test.ts checks the same bytes. */
    static final String SET_HEAD_ROT_HEX = "9610ce00001f4000ca42340000cac2b40000ca00000000";

    @Test
    void decodesGoldenSetHeadRot() throws ProtocolException {
        byte[] bytes = HexFormat.of().parseHex(SET_HEAD_ROT_HEX);
        assertEquals(23, bytes.length);
        assertEquals(new C2SPacket.SetHeadRot(8000, Target.ARMOR_STAND, 45f, -90f, 0f), PacketCodec.decodeC2S(bytes));
    }

    @Test
    void acceptsCompactNumberEncodings() throws ProtocolException {
        // [0x10, 1, 1, 45, -90, 0.5] with seq/angles as fixints and z as float64
        byte[] bytes = HexFormat.of().parseHex("96100101" + "2d" + "d0a6" + "cb3fe0000000000000");
        assertEquals(new C2SPacket.SetHeadRot(1, Target.PLAYER, 45f, -90f, 0.5f), PacketCodec.decodeC2S(bytes));
    }

    @Test
    void ignoresTrailingFields() throws ProtocolException {
        // HELLO with an extra trailing element (forward compatibility)
        byte[] bytes = HexFormat.of().parseHex("940101a17ac0");
        assertEquals(new C2SPacket.Hello(1, "z"), PacketCodec.decodeC2S(bytes));
    }

    @Test
    void c2sRoundTrip() throws ProtocolException {
        for (C2SPacket packet : new C2SPacket[] {
                new C2SPacket.Hello(1, "web-dashboard"),
                new C2SPacket.Ping(1234.5678),
                new C2SPacket.SetHeadRot(0xFFFF_FFFFL, Target.PLAYER, -179.5f, 12.25f, 90f),
        }) {
            assertEquals(packet, PacketCodec.decodeC2S(PacketCodec.encodeC2S(packet)));
        }
    }

    @Test
    void s2cRoundTrip() throws ProtocolException {
        for (S2CPacket packet : new S2CPacket[] {
                new S2CPacket.Welcome(1, "0.1.0", "client"),
                new S2CPacket.Pong(98765.4321),
                new S2CPacket.Status(42, 60, 59, true),
                new S2CPacket.Error(Protocol.ERR_MALFORMED, "bad"),
        }) {
            assertEquals(packet, PacketCodec.decodeS2C(PacketCodec.encodeS2C(packet)));
        }
    }

    @Test
    void statusBytes() {
        // [0x90, 42, 60, 59, true]
        assertArrayEquals(HexFormat.of().parseHex("95cc902a3c3bc3"),
                PacketCodec.encodeS2C(new S2CPacket.Status(42, 60, 59, true)));
    }

    @Test
    void rejectsBadInput() {
        assertEquals(Protocol.ERR_UNKNOWN_PACKET,
                assertThrows(ProtocolException.class, () -> PacketCodec.decodeC2S(HexFormat.of().parseHex("917f"))).code());
        assertEquals(Protocol.ERR_MALFORMED,
                assertThrows(ProtocolException.class, () -> PacketCodec.decodeC2S(HexFormat.of().parseHex("c1"))).code());
        // SET_HEAD_ROT with only 3 elements
        assertEquals(Protocol.ERR_MALFORMED,
                assertThrows(ProtocolException.class, () -> PacketCodec.decodeC2S(HexFormat.of().parseHex("93100100"))).code());
        // unknown target 9
        assertEquals(Protocol.ERR_MALFORMED,
                assertThrows(ProtocolException.class,
                        () -> PacketCodec.decodeC2S(HexFormat.of().parseHex("9610010900000000"))).code());
        // NaN angle
        assertEquals(Protocol.ERR_MALFORMED,
                assertThrows(ProtocolException.class,
                        () -> PacketCodec.decodeC2S(HexFormat.of().parseHex("96100100ca7fc000000000"))).code());
    }
}
