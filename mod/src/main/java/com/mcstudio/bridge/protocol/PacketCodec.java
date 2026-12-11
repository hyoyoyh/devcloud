package com.mcstudio.bridge.protocol;

import java.io.IOException;

import org.msgpack.core.MessageBufferPacker;
import org.msgpack.core.MessagePack;
import org.msgpack.core.MessagePackException;
import org.msgpack.core.MessageUnpacker;
import org.msgpack.value.ValueType;

/**
 * MessagePack (de)serialization for {@link C2SPacket} and {@link S2CPacket}.
 * <p>
 * Decoders are lenient on number encoding (any MessagePack int/float format is accepted for numeric fields)
 * and ignore trailing array elements, so newer clients can append fields without breaking older mods.
 */
public final class PacketCodec {
    private PacketCodec() {
    }

    // ---------------------------------------------------------------- C2S

    public static C2SPacket decodeC2S(byte[] bytes) throws ProtocolException {
        try (MessageUnpacker u = MessagePack.newDefaultUnpacker(bytes)) {
            int size = u.unpackArrayHeader();
            if (size < 1) {
                throw malformed("empty packet array");
            }
            int type = u.unpackInt();
            return switch (type) {
                case Protocol.C2S_HELLO -> {
                    requireSize(size, 3, "HELLO");
                    yield new C2SPacket.Hello(u.unpackInt(), u.unpackString());
                }
                case Protocol.C2S_PING -> {
                    requireSize(size, 2, "PING");
                    yield new C2SPacket.Ping(readDouble(u));
                }
                case Protocol.C2S_SET_HEAD_ROT -> {
                    requireSize(size, 6, "SET_HEAD_ROT");
                    long seq = u.unpackLong();
                    if (seq < 0 || seq > 0xFFFF_FFFFL) {
                        throw malformed("seq out of uint32 range: " + seq);
                    }
                    int targetId = u.unpackInt();
                    Target target = Target.byId(targetId);
                    if (target == null) {
                        throw malformed("unknown target: " + targetId);
                    }
                    float x = readAngle(u);
                    float y = readAngle(u);
                    float z = readAngle(u);
                    yield new C2SPacket.SetHeadRot(seq, target, x, y, z);
                }
                default -> throw new ProtocolException(Protocol.ERR_UNKNOWN_PACKET,
                        String.format("unknown C2S packet type 0x%02X", type));
            };
        } catch (IOException | MessagePackException e) {
            throw malformed("invalid MessagePack: " + e.getMessage());
        }
    }

    /** Used by tests and dev tools that act as a web client. */
    public static byte[] encodeC2S(C2SPacket packet) {
        try (MessageBufferPacker p = MessagePack.newDefaultBufferPacker()) {
            switch (packet) {
                case C2SPacket.Hello h -> {
                    p.packArrayHeader(3);
                    p.packInt(Protocol.C2S_HELLO);
                    p.packInt(h.protocolVersion());
                    p.packString(h.clientName());
                }
                case C2SPacket.Ping ping -> {
                    p.packArrayHeader(2);
                    p.packInt(Protocol.C2S_PING);
                    p.packDouble(ping.clientTime());
                }
                case C2SPacket.SetHeadRot r -> {
                    p.packArrayHeader(6);
                    p.packInt(Protocol.C2S_SET_HEAD_ROT);
                    p.packLong(r.seq());
                    p.packInt(r.target().id());
                    p.packFloat(r.x());
                    p.packFloat(r.y());
                    p.packFloat(r.z());
                }
            }
            return p.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    // ---------------------------------------------------------------- S2C

    public static byte[] encodeS2C(S2CPacket packet) {
        try (MessageBufferPacker p = MessagePack.newDefaultBufferPacker()) {
            switch (packet) {
                case S2CPacket.Welcome w -> {
                    p.packArrayHeader(4);
                    p.packInt(Protocol.S2C_WELCOME);
                    p.packInt(w.protocolVersion());
                    p.packString(w.modVersion());
                    p.packString(w.side());
                }
                case S2CPacket.Pong pong -> {
                    p.packArrayHeader(2);
                    p.packInt(Protocol.S2C_PONG);
                    p.packDouble(pong.clientTime());
                }
                case S2CPacket.Status s -> {
                    p.packArrayHeader(5);
                    p.packInt(Protocol.S2C_STATUS);
                    p.packLong(s.lastAppliedSeq());
                    p.packInt(s.rxHz());
                    p.packInt(s.applyHz());
                    p.packBoolean(s.targetFound());
                }
                case S2CPacket.Error err -> {
                    p.packArrayHeader(3);
                    p.packInt(Protocol.S2C_ERROR);
                    p.packInt(err.code());
                    p.packString(err.message());
                }
            }
            return p.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Used by tests and dev tools that act as a web client. */
    public static S2CPacket decodeS2C(byte[] bytes) throws ProtocolException {
        try (MessageUnpacker u = MessagePack.newDefaultUnpacker(bytes)) {
            int size = u.unpackArrayHeader();
            if (size < 1) {
                throw malformed("empty packet array");
            }
            int type = u.unpackInt();
            return switch (type) {
                case Protocol.S2C_WELCOME -> {
                    requireSize(size, 4, "WELCOME");
                    yield new S2CPacket.Welcome(u.unpackInt(), u.unpackString(), u.unpackString());
                }
                case Protocol.S2C_PONG -> {
                    requireSize(size, 2, "PONG");
                    yield new S2CPacket.Pong(readDouble(u));
                }
                case Protocol.S2C_STATUS -> {
                    requireSize(size, 5, "STATUS");
                    yield new S2CPacket.Status(u.unpackLong(), u.unpackInt(), u.unpackInt(), u.unpackBoolean());
                }
                case Protocol.S2C_ERROR -> {
                    requireSize(size, 3, "ERROR");
                    yield new S2CPacket.Error(u.unpackInt(), u.unpackString());
                }
                default -> throw new ProtocolException(Protocol.ERR_UNKNOWN_PACKET,
                        String.format("unknown S2C packet type 0x%02X", type));
            };
        } catch (IOException | MessagePackException e) {
            throw malformed("invalid MessagePack: " + e.getMessage());
        }
    }

    // ---------------------------------------------------------------- helpers

    private static double readDouble(MessageUnpacker u) throws IOException, ProtocolException {
        ValueType type = u.getNextFormat().getValueType();
        return switch (type) {
            case FLOAT -> u.unpackDouble();
            case INTEGER -> u.unpackLong();
            default -> throw malformed("expected number, got " + type);
        };
    }

    private static float readAngle(MessageUnpacker u) throws IOException, ProtocolException {
        double v = readDouble(u);
        if (!Double.isFinite(v)) {
            throw malformed("angle is not finite: " + v);
        }
        return (float) v;
    }

    private static void requireSize(int size, int expected, String name) throws ProtocolException {
        if (size < expected) {
            throw malformed(name + " expects " + expected + " elements, got " + size);
        }
    }

    private static ProtocolException malformed(String message) {
        return new ProtocolException(Protocol.ERR_MALFORMED, message);
    }
}
