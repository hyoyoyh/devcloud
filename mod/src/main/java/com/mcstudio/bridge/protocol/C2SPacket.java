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

    /** This connection wants (or no longer wants) VIDEO_FRAME packets. */
    record CameraStream(boolean enabled) implements C2SPacket {
    }

    /** {@code pose} null = virtual camera off (the stream mirrors the main view). */
    record SetVirtualCamera(CameraPose pose) implements C2SPacket {
    }
}
