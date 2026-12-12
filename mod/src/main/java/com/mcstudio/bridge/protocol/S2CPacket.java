package com.mcstudio.bridge.protocol;

/** Packets sent by the mod to the web dashboard. */
public sealed interface S2CPacket {
    record Welcome(int protocolVersion, String modVersion, String side) implements S2CPacket {
    }

    record Pong(double clientTime) implements S2CPacket {
    }

    /**
     * {@code targetDesc} describes what {@link Target#SELECTED} currently points at (e.g. "Studio Actor").
     * {@code anchor} is that entity's world position and body yaw, or null when it is not loaded (v4).
     */
    record Status(long lastAppliedSeq, int rxHz, int applyHz, boolean targetFound, String targetDesc, Anchor anchor)
            implements S2CPacket {
        public Status(long lastAppliedSeq, int rxHz, int applyHz, boolean targetFound, String targetDesc) {
            this(lastAppliedSeq, rxHz, applyHz, targetFound, targetDesc, null);
        }
    }

    /** World position (blocks) and body yaw (degrees) of the selected entity. */
    record Anchor(double x, double y, double z, float bodyYaw) {
    }

    /** Result of an UPLOAD_MODEL: {@code ok} false carries the parse error in {@code message}. */
    record ModelStatus(String modelId, boolean ok, String message) implements S2CPacket {
    }

    /** One JPEG frame of the camera stream; {@code mode} is one of {@code Protocol.VIDEO_MODE_*}. */
    record VideoFrame(long frameId, int width, int height, int mode, byte[] jpeg) implements S2CPacket {
    }

    /** The main camera when F9 was pressed: becomes a camera key at the dashboard's playhead. */
    record CameraSnapshot(CameraPose pose) implements S2CPacket {
    }

    record Error(int code, String message) implements S2CPacket {
    }
}
