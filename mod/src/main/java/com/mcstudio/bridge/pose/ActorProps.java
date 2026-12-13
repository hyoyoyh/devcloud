package com.mcstudio.bridge.pose;

/**
 * Immutable runtime visual & action properties driven by BBS {@code propertyTracks} for one entity.
 *
 * @param textureId  Key in {@code ClientTextureRegistry} (empty string = default model texture).
 * @param visible    When {@code false}, entity rendering is skipped.
 * @param colorArgb  Packed {@code 0xAARRGGBB} tint + alpha multiplier (default {@code 0xFFFFFFFF}).
 * @param lighting   PackedLight override level {@code 0..15}, or {@code -1} to keep world lighting.
 * @param actionClip Active action preset name ({@code "none"}, {@code "idle"}, {@code "walk"}, {@code "swing"}).
 */
public record ActorProps(
        String textureId,
        boolean visible,
        int colorArgb,
        int lighting,
        String actionClip) {

    public static final int DEFAULT_COLOR = 0xFFFFFFFF;
    public static final int WORLD_LIGHT = -1;
    public static final ActorProps DEFAULT = new ActorProps("", true, DEFAULT_COLOR, WORLD_LIGHT, "none");

    public ActorProps {
        textureId = textureId == null ? "" : textureId;
        lighting = lighting < 0 ? WORLD_LIGHT : Math.min(15, lighting);
        actionClip = (actionClip == null || actionClip.isEmpty()) ? "none" : actionClip;
    }

    /** Returns the alpha channel in {@code 0..255}. */
    public int alpha() {
        return (colorArgb >>> 24) & 0xFF;
    }

    /** True when alpha is below 255 and translucent blending is required. */
    public boolean isTranslucent() {
        return alpha() < 0xFF;
    }

    /** True when color differs from opaque white ({@code 0xFFFFFFFF}). */
    public boolean hasTint() {
        return colorArgb != DEFAULT_COLOR;
    }

    /**
     * Resolves the effective Minecraft packedLight value for rendering.
     * When {@code lighting} is in {@code 0..15}, overrides both block and sky light to
     * {@code (lighting << 20) | (lighting << 4)} (identical to {@code LightTexture.pack(level, level)}).
     */
    public int resolvePackedLight(int worldPackedLight) {
        if (lighting < 0) {
            return worldPackedLight;
        }
        int clamped = Math.max(0, Math.min(15, lighting));
        return (clamped << 20) | (clamped << 4);
    }

    /** Component-wise multiplies two packed {@code 0xAARRGGBB} colors. */
    public static int multiplyArgb(int a, int b) {
        if (a == DEFAULT_COLOR) {
            return b;
        }
        if (b == DEFAULT_COLOR) {
            return a;
        }
        int alpha = (((a >>> 24) & 0xFF) * ((b >>> 24) & 0xFF)) / 255;
        int red = (((a >>> 16) & 0xFF) * ((b >>> 16) & 0xFF)) / 255;
        int green = (((a >>> 8) & 0xFF) * ((b >>> 8) & 0xFF)) / 255;
        int blue = ((a & 0xFF) * (b & 0xFF)) / 255;
        return (alpha << 24) | (red << 16) | (green << 8) | blue;
    }
}
