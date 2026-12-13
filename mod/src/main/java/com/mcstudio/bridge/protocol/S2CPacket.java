package com.mcstudio.bridge.protocol;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.mcstudio.bridge.pose.BoneTransform;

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
     * Carries both the main camera pose and the local player's world transform & action flags, and (trailing, optional)
     * the vanilla limb pose: {@code head, body, right_arm, left_arm, right_leg, left_leg} in the {@code HumanoidPoser}
     * convention (rotation and position only; scale is always 1).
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
            boolean sprinting,
            Map<String, BoneTransform> bones) implements S2CPacket {
        public ReplayFrame {
            bones = bones == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(bones));
        }

        /** Without limb angles (stop marker, or a mod that does not sample them). */
        public ReplayFrame(int tickIndex, CameraPose camera, double playerX, double playerY, double playerZ,
                float playerYaw, float playerPitch, float playerBodyYaw, boolean sneaking, boolean sprinting) {
            this(tickIndex, camera, playerX, playerY, playerZ, playerYaw, playerPitch, playerBodyYaw, sneaking,
                    sprinting, Map.of());
        }
    }

    /** Broadcast when the user presses a key in Minecraft to release main-camera override and move freely. */
    record CameraReleased() implements S2CPacket {
    }

    record Error(int code, String message) implements S2CPacket {
    }
}
