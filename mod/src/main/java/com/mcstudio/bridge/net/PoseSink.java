package com.mcstudio.bridge.net;

import com.mcstudio.bridge.protocol.C2SPacket;

/**
 * Receives pose packets ({@code SetHeadRot}, {@code SetBones}, {@code SetModel}, {@code ResetPose}).
 * Called on a Netty I/O thread, so implementations must be thread-safe and must not block.
 */
@FunctionalInterface
public interface PoseSink {
    void accept(C2SPacket packet);
}
