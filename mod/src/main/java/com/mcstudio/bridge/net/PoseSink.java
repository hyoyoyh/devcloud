package com.mcstudio.bridge.net;

import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.S2CPacket;

/**
 * Receives pose packets ({@code SetHeadRot}, {@code SetBones}, {@code SetModel}, {@code ResetPose}) and model uploads.
 * Called on a Netty I/O thread, so implementations must be thread-safe and must not block for long.
 */
@FunctionalInterface
public interface PoseSink {
    void accept(C2SPacket packet);

    /** Registers an uploaded {@code .bbmodel}; the result is sent back to the dashboard as MODEL_STATUS. */
    default S2CPacket.ModelStatus uploadModel(C2SPacket.UploadModel upload) {
        return new S2CPacket.ModelStatus(upload.modelId(), false, "this bridge does not accept model uploads");
    }

    /** A dashboard completed HELLO and starts a new seq sequence; stored poses should forget their old seq. */
    default void onDashboardHello() {
    }
}
