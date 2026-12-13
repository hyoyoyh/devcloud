package com.mcstudio.bridge.net;

import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.S2CPacket;

/**
 * Receives pose packets ({@code SetHeadRot}, {@code SetBones}, {@code SetModel}, {@code ResetPose}) and model uploads.
 * {@link #accept} is called on a Netty I/O thread (SET_MODEL may also come from the model parser thread, see
 * {@link #uploadModel}), so implementations must be thread-safe and must not block for long.
 */
@FunctionalInterface
public interface PoseSink {
    void accept(C2SPacket packet);

    /**
     * Registers an uploaded {@code .bbmodel}; the result is sent back to the dashboard as MODEL_STATUS. Called on the
     * bridge's model parser thread (not a Netty I/O thread), one upload at a time, so it may take a while. SET_MODEL
     * packets that arrive while an upload is pending are passed to {@link #accept} on that thread too, after it.
     */
    default S2CPacket.ModelStatus uploadModel(C2SPacket.UploadModel upload) {
        return new S2CPacket.ModelStatus(upload.modelId(), false, "this bridge does not accept model uploads");
    }

    /** A dashboard completed HELLO and starts a new seq sequence; stored poses should forget their old seq. */
    default void onDashboardHello() {
    }
}
