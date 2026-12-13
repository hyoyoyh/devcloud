package com.mcstudio.bridge.client.bbmodel;

import java.util.ArrayList;
import java.util.List;

/**
 * Geometry of a Blockbench {@code .bbmodel} file: cubes organised in a group (bone) tree, plus embedded textures.
 * Units are Blockbench pixels, Y up. Bone names are the group names.
 */
public record BbModel(String format, List<Texture> textures, Group root) {

    public record Texture(byte[] png, float uvWidth, float uvHeight) {
    }

    /** Face order used by {@link Cube#faces()}. */
    public enum FaceDir {
        NORTH, EAST, SOUTH, WEST, UP, DOWN
    }

    /** UV in texture pixels (top-left u1/v1, bottom-right u2/v2); rotation in degrees (0/90/180/270). */
    public record Face(float u1, float v1, float u2, float v2, int texture, int rotation) {
    }

    /** {@code faces} is indexed by {@link FaceDir#ordinal()}; missing or untextured faces are {@code null}. */
    public record Cube(float[] from, float[] to, float[] origin, float[] rotation, float inflate, Face[] faces) {
    }

    /** Arbitrary quad/triangle face (used by BBS .bobj imports): 4 corners × xyz in pixels, normal, 4 corners × uv. */
    public record RawFace(int texture, float[] corners, float[] normal, float[] uv) {
    }

    public static final class Group {
        public final String name;
        public final float[] origin;
        public final float[] rotation;
        public final List<Group> children = new ArrayList<>();
        public final List<Cube> cubes = new ArrayList<>();
        public final List<RawFace> rawFaces = new ArrayList<>();

        public Group(String name, float[] origin, float[] rotation) {
            this.name = name;
            this.origin = origin;
            this.rotation = rotation;
        }
    }
}
