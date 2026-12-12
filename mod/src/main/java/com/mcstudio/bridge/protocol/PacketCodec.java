package com.mcstudio.bridge.protocol;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;

import org.msgpack.core.MessageBufferPacker;
import org.msgpack.core.MessagePack;
import org.msgpack.core.MessagePackException;
import org.msgpack.core.MessageUnpacker;
import org.msgpack.value.ValueType;

import com.mcstudio.bridge.pose.BoneTransform;
import com.mcstudio.bridge.pose.ModelIds;

/**
 * MessagePack (de)serialization for {@link C2SPacket} and {@link S2CPacket}.
 * <p>
 * Decoders are lenient on number encoding (any MessagePack int/float format is accepted for numeric fields)
 * and ignore trailing array elements, so newer clients can append fields without breaking older mods.
 */
public final class PacketCodec {
    /** Elements per bone entry in SET_BONES: name + rotation(3) + position(3) + scale(3). */
    private static final int BONE_FIELDS = 10;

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
                    long seq = readSeq(u);
                    Target target = readTarget(u);
                    yield new C2SPacket.SetHeadRot(seq, target, readFloat(u), readFloat(u), readFloat(u));
                }
                case Protocol.C2S_SET_BONES -> {
                    requireSize(size, 4, "SET_BONES");
                    long seq = readSeq(u);
                    Target target = readTarget(u);
                    yield new C2SPacket.SetBones(seq, target, readBones(u));
                }
                case Protocol.C2S_SET_MODEL -> {
                    requireSize(size, 3, "SET_MODEL");
                    Target target = readTarget(u);
                    String modelId = u.unpackString();
                    if (!ModelIds.isValid(modelId)) {
                        throw malformed("invalid model id: " + modelId);
                    }
                    yield new C2SPacket.SetModel(target, modelId);
                }
                case Protocol.C2S_RESET_POSE -> {
                    requireSize(size, 2, "RESET_POSE");
                    yield new C2SPacket.ResetPose(readTarget(u));
                }
                case Protocol.C2S_UPLOAD_MODEL -> {
                    requireSize(size, 3, "UPLOAD_MODEL");
                    String modelId = u.unpackString();
                    if (!ModelIds.isValidBbmodelId(modelId)) {
                        throw malformed("invalid model id: " + modelId);
                    }
                    int length = u.unpackBinaryHeader();
                    if (length > Protocol.MAX_UPLOAD_BYTES) {
                        throw malformed("model too large: " + length + " bytes");
                    }
                    yield new C2SPacket.UploadModel(modelId, u.readPayload(length));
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
                case C2SPacket.SetBones b -> {
                    p.packArrayHeader(4);
                    p.packInt(Protocol.C2S_SET_BONES);
                    p.packLong(b.seq());
                    p.packInt(b.target().id());
                    p.packArrayHeader(b.bones().size());
                    for (Map.Entry<String, BoneTransform> e : b.bones().entrySet()) {
                        BoneTransform t = e.getValue();
                        p.packArrayHeader(BONE_FIELDS);
                        p.packString(e.getKey());
                        for (float f : new float[] {t.rx(), t.ry(), t.rz(), t.px(), t.py(), t.pz(), t.sx(), t.sy(), t.sz()}) {
                            p.packFloat(f);
                        }
                    }
                }
                case C2SPacket.SetModel m -> {
                    p.packArrayHeader(3);
                    p.packInt(Protocol.C2S_SET_MODEL);
                    p.packInt(m.target().id());
                    p.packString(m.modelId());
                }
                case C2SPacket.ResetPose r -> {
                    p.packArrayHeader(2);
                    p.packInt(Protocol.C2S_RESET_POSE);
                    p.packInt(r.target().id());
                }
                case C2SPacket.UploadModel m -> {
                    p.packArrayHeader(3);
                    p.packInt(Protocol.C2S_UPLOAD_MODEL);
                    p.packString(m.modelId());
                    p.packBinaryHeader(m.data().length);
                    p.writePayload(m.data());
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
                    p.packArrayHeader(6);
                    p.packInt(Protocol.S2C_STATUS);
                    p.packLong(s.lastAppliedSeq());
                    p.packInt(s.rxHz());
                    p.packInt(s.applyHz());
                    p.packBoolean(s.targetFound());
                    p.packString(s.targetDesc());
                }
                case S2CPacket.ModelStatus m -> {
                    p.packArrayHeader(4);
                    p.packInt(Protocol.S2C_MODEL_STATUS);
                    p.packString(m.modelId());
                    p.packBoolean(m.ok());
                    p.packString(m.message());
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
                    long lastSeq = u.unpackLong();
                    int rx = u.unpackInt();
                    int apply = u.unpackInt();
                    boolean found = u.unpackBoolean();
                    String desc = size >= 6 ? u.unpackString() : "";
                    yield new S2CPacket.Status(lastSeq, rx, apply, found, desc);
                }
                case Protocol.S2C_MODEL_STATUS -> {
                    requireSize(size, 4, "MODEL_STATUS");
                    yield new S2CPacket.ModelStatus(u.unpackString(), u.unpackBoolean(), u.unpackString());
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

    private static Map<String, BoneTransform> readBones(MessageUnpacker u) throws IOException, ProtocolException {
        int count = u.unpackArrayHeader();
        if (count > Protocol.MAX_BONES_PER_PACKET) {
            throw malformed("too many bones: " + count);
        }
        Map<String, BoneTransform> bones = new LinkedHashMap<>(count);
        for (int i = 0; i < count; i++) {
            int fields = u.unpackArrayHeader();
            if (fields < BONE_FIELDS) {
                throw malformed("bone entry expects " + BONE_FIELDS + " elements, got " + fields);
            }
            String name = u.unpackString();
            if (!ModelIds.isValidBoneName(name)) {
                throw malformed("invalid bone name: " + name);
            }
            BoneTransform t = new BoneTransform(
                    readFloat(u), readFloat(u), readFloat(u),
                    readFloat(u), readFloat(u), readFloat(u),
                    readFloat(u), readFloat(u), readFloat(u));
            for (int extra = BONE_FIELDS; extra < fields; extra++) {
                u.skipValue();
            }
            bones.put(name, t);
        }
        return bones;
    }

    private static long readSeq(MessageUnpacker u) throws IOException, ProtocolException {
        long seq = u.unpackLong();
        if (seq < 0 || seq > 0xFFFF_FFFFL) {
            throw malformed("seq out of uint32 range: " + seq);
        }
        return seq;
    }

    private static Target readTarget(MessageUnpacker u) throws IOException, ProtocolException {
        int targetId = u.unpackInt();
        Target target = Target.byId(targetId);
        if (target == null) {
            throw malformed("unknown target: " + targetId);
        }
        return target;
    }

    private static double readDouble(MessageUnpacker u) throws IOException, ProtocolException {
        ValueType type = u.getNextFormat().getValueType();
        return switch (type) {
            case FLOAT -> u.unpackDouble();
            case INTEGER -> u.unpackLong();
            default -> throw malformed("expected number, got " + type);
        };
    }

    private static float readFloat(MessageUnpacker u) throws IOException, ProtocolException {
        double v = readDouble(u);
        if (!Double.isFinite(v)) {
            throw malformed("value is not finite: " + v);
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
