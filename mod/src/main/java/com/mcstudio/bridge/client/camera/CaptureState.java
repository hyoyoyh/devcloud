package com.mcstudio.bridge.client.camera;

import com.mcstudio.bridge.protocol.CameraPose;

/** Read by the mixins: is the virtual camera pass running right now, and with which pose. Render thread only. */
public final class CaptureState {
    private static CameraPose pose;
    private static Boolean vanillaTerrain;

    private CaptureState() {
    }

    static void begin(CameraPose capturePose) {
        pose = capturePose;
    }

    static void end() {
        pose = null;
    }

    public static boolean active() {
        return pose != null;
    }

    /** The pose of the running virtual pass, or null outside it. */
    public static CameraPose pose() {
        return pose;
    }

    /** False when Sodium/Embeddium replaced the vanilla terrain culling; they handle a moved camera themselves. */
    public static boolean vanillaTerrain() {
        if (vanillaTerrain == null) {
            vanillaTerrain = !RenderCompat.sodiumLike();
        }
        return vanillaTerrain;
    }
}
