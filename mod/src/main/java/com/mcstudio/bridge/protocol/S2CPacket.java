package com.mcstudio.bridge.protocol;

import java.util.List;

/** Packets sent by the mod to the web dashboard. */
public sealed interface S2CPacket {
    record Welcome(int protocolVersion, String modVersion, String side) implements S2CPacket {
    }

    record Pong(double clientTime) implements S2CPacket {
    }

    /**
     * {@code targetDesc} describes what {@link Target#SELECTED} currently points at (e.g. "Studio Actor").
     * {@code anchor} is that entity's world position and body yaw, or null when it is not loaded (v4).
     * {@code actors} lists all currently loaded tracked studio actors and their world transforms (v5).
     */
    record Status(
            long lastAppliedSeq,
            int rxHz,
            int applyHz,
            boolean targetFound,
            String targetDesc,
            Anchor anchor,
            List<ActorInfo> actors) implements S2CPacket {
        public Status {
            actors = actors == null ? List.of() : List.copyOf(actors);
        }

        public Status(long lastAppliedSeq, int rxHz, int applyHz, boolean targetFound, String targetDesc) {
            this(lastAppliedSeq, rxHz, applyHz, targetFound, targetDesc, null, List.of());
        }

        public Status(long lastAppliedSeq, int rxHz, int applyHz, boolean targetFound, String targetDesc,
                Anchor anchor) {
            this(lastAppliedSeq, rxHz, applyHz, targetFound, targetDesc, anchor, List.of());
        }
    }

    /** World position (blocks) and body yaw (degrees) of the selected entity. */
    record Anchor(double x, double y, double z, float bodyYaw) {
    }

    /** Live world transform & mapping info for one loaded studio actor reported in {@link Status}. */
    record ActorInfo(
            String uuid,
            int actorId,
            double x,
            double y,
            double z,
            float yaw,
            float pitch,
            float bodyYaw,
            String name) {
        public ActorInfo {
            uuid = uuid == null ? "" : uuid;
            name = name == null ? "" : name;
        }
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

    /**
     * Broadcast immediately after a {@code StudioActorEntity} spawns, carrying its Minecraft UUID,
     * compact integer mapping ID ({@code >= 2}), and actual world spawn transform (e.g. raycast floor snap).
     */
    record ActorSpawned(
            String clientActorId,
            String uuid,
            int actorId,
            double x,
            double y,
            double z,
            float bodyYaw,
            String name) implements S2CPacket {
        public ActorSpawned {
            clientActorId = clientActorId == null ? "" : clientActorId;
            uuid = uuid == null ? "" : uuid;
            name = name == null ? "" : name;
        }
    }

    /**
     * Per-tick F7 replay recording sample ({@code tickIndex >= 0}) or end-of-recording marker ({@code tickIndex == -1}).
     * Carries both the main camera pose and the local player's world transform & action flags.
     */
    record ReplayFrame(
            int tickIndex,
            CameraPose camera,
            double playerX,
            double playerY,
            double playerZ,
            float playerYaw,
            float playerPitch,
            float playerBodyYaw,
            boolean sneaking,
            boolean sprinting) implements S2CPacket {
    }

    /** Broadcast when the user presses a key in Minecraft to release main-camera override and move freely. */
    record CameraReleased() implements S2CPacket {
    }

    record Error(int code, String message) implements S2CPacket {
    }
}
