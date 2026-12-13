package com.mcstudio.bridge.pose;

/**
 * Immutable world-space transform and non-uniform render scale for one studio actor.
 * <p>
 * Position ({@code x, y, z}) and rotations ({@code yaw, pitch, bodyYaw}) are synchronized to the
 * {@code StudioActorEntity} in singleplayer; non-uniform scale ({@code scaleX, scaleY, scaleZ}) is applied
 * directly to the {@code PoseStack} during rendering.
 */
public record ActorTransform(
        double x,
        double y,
        double z,
        float yaw,
        float pitch,
        float bodyYaw,
        float scaleX,
        float scaleY,
        float scaleZ) {

    public static final float MIN_SCALE = 0.01f;
    public static final float MAX_SCALE = 100.0f;

    public ActorTransform {
        scaleX = clampScale(scaleX);
        scaleY = clampScale(scaleY);
        scaleZ = clampScale(scaleZ);
    }

    public boolean hasCustomScale() {
        return Math.abs(scaleX - 1.0f) > 1e-4f
                || Math.abs(scaleY - 1.0f) > 1e-4f
                || Math.abs(scaleZ - 1.0f) > 1e-4f;
    }

    private static float clampScale(float v) {
        if (!Float.isFinite(v) || v <= 0f) {
            return 1.0f;
        }
        return Math.max(MIN_SCALE, Math.min(MAX_SCALE, v));
    }
}
