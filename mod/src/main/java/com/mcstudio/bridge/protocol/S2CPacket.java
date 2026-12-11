package com.mcstudio.bridge.protocol;

/** Packets sent by the mod to the web dashboard. */
public sealed interface S2CPacket {
    record Welcome(int protocolVersion, String modVersion, String side) implements S2CPacket {
    }

    record Pong(double clientTime) implements S2CPacket {
    }

    record Status(long lastAppliedSeq, int rxHz, int applyHz, boolean targetFound) implements S2CPacket {
    }

    record Error(int code, String message) implements S2CPacket {
    }
}
