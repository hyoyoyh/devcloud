package com.mcstudio.bridge.pose;

/**
 * Transform of one bone relative to its rest pose.
 * <ul>
 * <li>rotation: degrees, applied in the model's native space (Z, Y, X order like vanilla {@code ModelPart})</li>
 * <li>position: model pixels (1/16 block), Y up</li>
 * <li>scale: multiplier, 1 = unchanged</li>
 * </ul>
 */
public record BoneTransform(float rx, float ry, float rz, float px, float py, float pz, float sx, float sy, float sz) {
    public static final BoneTransform IDENTITY = new BoneTransform(0, 0, 0, 0, 0, 0, 1, 1, 1);

    public static BoneTransform rotation(float rx, float ry, float rz) {
        return new BoneTransform(rx, ry, rz, 0, 0, 0, 1, 1, 1);
    }

    public boolean isFinite() {
        return Float.isFinite(rx) && Float.isFinite(ry) && Float.isFinite(rz)
                && Float.isFinite(px) && Float.isFinite(py) && Float.isFinite(pz)
                && Float.isFinite(sx) && Float.isFinite(sy) && Float.isFinite(sz);
    }

    /** Linear blend; rotations take the shortest way around so 179° → -179° does not spin backwards. */
    public static BoneTransform lerp(BoneTransform a, BoneTransform b, float t) {
        if (t <= 0) {
            return a;
        }
        if (t >= 1) {
            return b;
        }
        return new BoneTransform(
                lerpAngle(a.rx, b.rx, t), lerpAngle(a.ry, b.ry, t), lerpAngle(a.rz, b.rz, t),
                lerp(a.px, b.px, t), lerp(a.py, b.py, t), lerp(a.pz, b.pz, t),
                lerp(a.sx, b.sx, t), lerp(a.sy, b.sy, t), lerp(a.sz, b.sz, t));
    }

    private static float lerp(float a, float b, float t) {
        return a + (b - a) * t;
    }

    static float lerpAngle(float a, float b, float t) {
        float delta = (b - a) % 360f;
        if (delta > 180f) {
            delta -= 360f;
        } else if (delta < -180f) {
            delta += 360f;
        }
        return a + delta * t;
    }
}
