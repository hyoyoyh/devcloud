package com.mcstudio.bridge.protocol;

/** Packets sent by the mod to the web dashboard. */
public sealed interface S2CPacket {
    record Welcome(int protocolVersion, String modVersion, String side) implements S2CPacket {
    }

    record Pong(double clientTime) implements S2CPacket {
    }

    /** {@code targetDesc} describes what {@link Target#SELECTED} currently points at (e.g. "Studio Actor"). */
    record Status(long lastAppliedSeq, int rxHz, int applyHz, boolean targetFound, String targetDesc)
            implements S2CPacket {
    }

    /** Result of an UPLOAD_MODEL: {@code ok} false carries the parse error in {@code message}. */
    record ModelStatus(String modelId, boolean ok, String message) implements S2CPacket {
    }

    record Error(int code, String message) implements S2CPacket {
    }
}
