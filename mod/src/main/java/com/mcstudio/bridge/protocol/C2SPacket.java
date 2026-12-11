package com.mcstudio.bridge.protocol;

/** Packets sent by the web dashboard to the mod. */
public sealed interface C2SPacket {
    record Hello(int protocolVersion, String clientName) implements C2SPacket {
    }

    record Ping(double clientTime) implements C2SPacket {
    }

    /** Head rotation in degrees. {@code seq} is a uint32 that increases with every send. */
    record SetHeadRot(long seq, Target target, float x, float y, float z) implements C2SPacket {
    }
}
