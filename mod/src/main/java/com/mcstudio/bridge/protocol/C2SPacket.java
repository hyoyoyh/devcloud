package com.mcstudio.bridge.protocol;

import java.util.Map;

import com.mcstudio.bridge.pose.BoneTransform;

/** Packets sent by the web dashboard to the mod. */
public sealed interface C2SPacket {
    record Hello(int protocolVersion, String clientName) implements C2SPacket {
    }

    record Ping(double clientTime) implements C2SPacket {
    }

    /** v1 compatibility: rotation of the {@code head} bone in degrees. */
    record SetHeadRot(long seq, Target target, float x, float y, float z) implements C2SPacket {
    }

    /** Partial update: listed bones are replaced, other bones keep their value. */
    record SetBones(long seq, Target target, Map<String, BoneTransform> bones) implements C2SPacket {
    }

    record SetModel(Target target, String modelId) implements C2SPacket {
    }

    /** Clears every bone transform of the target (the model id is kept). */
    record ResetPose(Target target) implements C2SPacket {
    }

    /** A complete {@code .bbmodel} file (UTF-8 JSON) to register under {@code modelId}; see {@code ModelIds}. */
    record UploadModel(String modelId, byte[] data) implements C2SPacket {
    }

    /**
     * This connection wants (or no longer wants) VIDEO_FRAME packets, with optional preferred resolution/FPS/quality.
     * Trailing fields are optional for backward compatibility (defaults: 640x360 @ 24fps, q=75).
     */
    record CameraStream(boolean enabled, int width, int height, int fps, int quality) implements C2SPacket {
        public CameraStream(boolean enabled) {
            this(enabled, Protocol.VIDEO_WIDTH, Protocol.VIDEO_HEIGHT, Protocol.VIDEO_FPS,
                    Protocol.VIDEO_DEFAULT_QUALITY_PCT);
        }
    }

    /**
     * {@code pose} null = virtual camera off (the stream mirrors the main view).
     * {@code overrideActive} true = also override the in-game main camera (position, yaw/pitch/roll, FOV).
     */
    record SetVirtualCamera(CameraPose pose, boolean overrideActive) implements C2SPacket {
        public SetVirtualCamera(CameraPose pose) {
            this(pose, false);
        }
    }

    /** Edited PNG texture uploaded from the web pixel paint studio. */
    record UpdateTexture(String textureId, byte[] pngData) implements C2SPacket {
    }

    /** Client-side world time (0..24000 ticks) and weather (0=clear, 1=rain, 2=thunder) override. */
    record SetWorldEnv(boolean lockTime, long timeOfDay, int weather) implements C2SPacket {
    }

    /** Toggles Iris shader pack enabled state when Iris is installed. */
    record ToggleShader(boolean enabled) implements C2SPacket {
    }

    /** Starts offline video export via Java ProcessBuilder FFmpeg stdin pipe. */
    record StartExport(int width, int height, int fps, int startFrame, int endFrame, String outputName, String format)
            implements C2SPacket {
    }

    /**
     * Spawns a StudioActorEntity in singleplayer:
     * <ul>
     * <li>{@code hasPosition == true}: spawns at exact world coordinates {@code (x, y, z, yaw)} (e.g. 3D viewport right-click).</li>
     * <li>{@code hasPosition == false}: raycasts the local player's gaze and snaps onto the hit floor surface.</li>
     * </ul>
     * {@code clientActorId} (optional, empty when omitted) is echoed back in {@code S2C_ACTOR_SPAWNED} so the web
     * dashboard can immediately bind the spawned entity's UUID and integer mapping ID to its actor entry.
     */
    record SpawnActor(String modelId, boolean hasPosition, double x, double y, double z, float yaw,
            String clientActorId, boolean hasRay, double rayDirX, double rayDirY, double rayDirZ) implements C2SPacket {
        public SpawnActor {
            clientActorId = clientActorId == null ? "" : clientActorId;
        }

        public SpawnActor(String modelId, boolean hasPosition, double x, double y, double z, float yaw,
                String clientActorId) {
            this(modelId, hasPosition, x, y, z, yaw, clientActorId, false, 0.0, 0.0, 0.0);
        }

        public SpawnActor(String modelId, boolean hasPosition, double x, double y, double z, float yaw) {
            this(modelId, hasPosition, x, y, z, yaw, "", false, 0.0, 0.0, 0.0);
        }
    }

    /**
     * In-game bone outline & transform gizmo overlay state (rendered in Minecraft's PoseStack for 0ms visual sync).
     * {@code mode}: 0 = rotate, 1 = translate. {@code activeAxis}: "", "X", "Y", "Z", "XY", "XZ", "YZ", "XYZ".
     * {@code target} selects which actor receives the overlay (defaults to {@link Target#SELECTED}).
     */
    record SetGizmoState(boolean visible, String selectedBone, String hoveredBone, int mode, String activeAxis,
            boolean showAllBones, Target target) implements C2SPacket {
        public SetGizmoState {
            target = target == null ? Target.SELECTED : target;
        }

        public SetGizmoState(boolean visible, String selectedBone, String hoveredBone, int mode, String activeAxis,
                boolean showAllBones) {
            this(visible, selectedBone, hoveredBone, mode, activeAxis, showAllBones, Target.SELECTED);
        }
    }

    /**
     * Runtime actor property overrides sampled from BBS {@code propertyTracks}.
     * {@code colorArgb} is packed {@code 0xAARRGGBB}; {@code lighting} is {@code 0..15} or {@code -1} (world light).
     */
    record SetActorProps(Target target, String textureId, boolean visible, int colorArgb, int lighting,
            String actionClip) implements C2SPacket {
    }

    /** Despawns the targeted {@code StudioActorEntity} in singleplayer and clears its pose/mapping state. */
    record DespawnActor(Target target) implements C2SPacket {
    }

    /** Configures F7 replay recording countdown seconds (0..15). */
    record SetReplayConfig(int countdownSeconds) implements C2SPacket {
    }

    /**
     * Synchronizes an actor's world position, rotation (degrees), and non-uniform render scale.
     * Position/rotation move {@code StudioActorEntity}; scale is applied on the render {@code PoseStack}.
     */
    record SetActorTransform(
            Target target,
            double x,
            double y,
            double z,
            float yaw,
            float pitch,
            float bodyYaw,
            float scaleX,
            float scaleY,
            float scaleZ) implements C2SPacket {
    }
}
