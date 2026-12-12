package com.mcstudio.bridge.client.bbmodel;

import org.joml.Matrix4f;

import com.mcstudio.bridge.pose.BoneTransform;

/**
 * The matrices of the bone hierarchy, shared by the renderer and tests. Units are model pixels; the web viewer
 * ({@code web/src/bbmodel/skeleton.ts}) builds the same matrices with Three.js and is checked against the same
 * golden numbers.
 * <ul>
 * <li>bone: {@code T(o + p) · R(rest) · R(pose) · S · T(-o)}</li>
 * <li>cube: {@code T(o) · R(rot) · T(-o)}</li>
 * <li>{@code R(x, y, z) = Rz · Ry · Rx}, angles in degrees</li>
 * </ul>
 */
public final class BbPose {
    private static final float DEG = (float) (Math.PI / 180.0);

    private BbPose() {
    }

    /** @param bone the pose of this group, or {@code null} for the rest pose */
    public static Matrix4f bone(float[] origin, float[] rotation, BoneTransform bone) {
        Matrix4f m = new Matrix4f();
        if (bone != null) {
            m.translate(origin[0] + bone.px(), origin[1] + bone.py(), origin[2] + bone.pz());
        } else {
            m.translate(origin[0], origin[1], origin[2]);
        }
        rotate(m, rotation[0], rotation[1], rotation[2]);
        if (bone != null) {
            rotate(m, bone.rx(), bone.ry(), bone.rz());
            m.scale(bone.sx(), bone.sy(), bone.sz());
        }
        return m.translate(-origin[0], -origin[1], -origin[2]);
    }

    public static Matrix4f cube(float[] origin, float[] rotation) {
        Matrix4f m = new Matrix4f().translate(origin[0], origin[1], origin[2]);
        rotate(m, rotation[0], rotation[1], rotation[2]);
        return m.translate(-origin[0], -origin[1], -origin[2]);
    }

    public static boolean isIdentityRotation(float[] rotation) {
        return rotation[0] == 0 && rotation[1] == 0 && rotation[2] == 0;
    }

    private static void rotate(Matrix4f m, float xDeg, float yDeg, float zDeg) {
        if (xDeg != 0 || yDeg != 0 || zDeg != 0) {
            m.rotateZYX(zDeg * DEG, yDeg * DEG, xDeg * DEG);
        }
    }
}
