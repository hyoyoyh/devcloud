package com.mcstudio.bridge.client.bbmodel;

import java.util.ArrayList;
import java.util.List;

/**
 * A {@link BbModel} baked into ready-to-emit quads: every face holds its four corners (top-left, top-right,
 * bottom-right, bottom-left as seen from outside), its normal and normalised UVs, so rendering a frame does no
 * table lookups or allocations. Corners are in model pixels, before the cube's own rotation.
 * Faces whose texture index does not exist are dropped.
 * The web viewer's {@code web/src/bbmodel/mesh.ts} bakes the same numbers.
 */
public final class BbMesh {
    public record Face(int texture, float[] corners, float[] normal, float[] uv) {
    }

    public record Cube(float[] origin, float[] rotation, List<Face> faces, float[] bounds) {
        public Cube(float[] origin, float[] rotation, List<Face> faces) {
            this(origin, rotation, faces, computeBounds(faces));
        }

        private static float[] computeBounds(List<Face> faces) {
            float minX = Float.POSITIVE_INFINITY, minY = Float.POSITIVE_INFINITY, minZ = Float.POSITIVE_INFINITY;
            float maxX = Float.NEGATIVE_INFINITY, maxY = Float.NEGATIVE_INFINITY, maxZ = Float.NEGATIVE_INFINITY;
            for (Face face : faces) {
                float[] c = face.corners();
                for (int i = 0; i < 4; i++) {
                    float x = c[i * 3], y = c[i * 3 + 1], z = c[i * 3 + 2];
                    if (x < minX) minX = x;
                    if (y < minY) minY = y;
                    if (z < minZ) minZ = z;
                    if (x > maxX) maxX = x;
                    if (y > maxY) maxY = y;
                    if (z > maxZ) maxZ = z;
                }
            }
            return minX <= maxX ? new float[] {minX, minY, minZ, maxX, maxY, maxZ} : null;
        }
    }

    public static final class Bone {
        public final String name;
        public final float[] origin;
        public final float[] rotation;
        public final List<Cube> cubes = new ArrayList<>();
        public final List<Bone> children = new ArrayList<>();

        Bone(String name, float[] origin, float[] rotation) {
            this.name = name;
            this.origin = origin;
            this.rotation = rotation;
        }
    }

    private final Bone root;
    private final int textureCount;

    private BbMesh(Bone root, int textureCount) {
        this.root = root;
        this.textureCount = textureCount;
    }

    public Bone root() {
        return root;
    }

    public int textureCount() {
        return textureCount;
    }

    public static BbMesh bake(BbModel model) {
        return new BbMesh(bakeGroup(model.root(), model.textures()), model.textures().size());
    }

    private static final float[] ZERO = {0, 0, 0};

    private static Bone bakeGroup(BbModel.Group group, List<BbModel.Texture> textures) {
        Bone bone = new Bone(group.name, group.origin, group.rotation);
        for (BbModel.Cube cube : group.cubes) {
            bone.cubes.add(new Cube(cube.origin(), cube.rotation(), bakeFaces(cube, textures)));
        }
        if (!group.rawFaces.isEmpty()) {
            List<Face> rawBaked = new ArrayList<>(group.rawFaces.size());
            for (BbModel.RawFace rf : group.rawFaces) {
                if (rf.texture() < 0 || rf.texture() >= textures.size()) {
                    continue;
                }
                rawBaked.add(new Face(rf.texture(), rf.corners(), rf.normal(), rf.uv()));
            }
            if (!rawBaked.isEmpty()) {
                bone.cubes.add(new Cube(ZERO, ZERO, rawBaked));
            }
        }
        for (BbModel.Group child : group.children) {
            bone.children.add(bakeGroup(child, textures));
        }
        return bone;
    }

    private static List<Face> bakeFaces(BbModel.Cube cube, List<BbModel.Texture> textures) {
        float g = cube.inflate();
        float x1 = Math.min(cube.from()[0], cube.to()[0]) - g, x2 = Math.max(cube.from()[0], cube.to()[0]) + g;
        float y1 = Math.min(cube.from()[1], cube.to()[1]) - g, y2 = Math.max(cube.from()[1], cube.to()[1]) + g;
        float z1 = Math.min(cube.from()[2], cube.to()[2]) - g, z2 = Math.max(cube.from()[2], cube.to()[2]) + g;

        List<Face> faces = new ArrayList<>(6);
        for (BbModel.FaceDir dir : BbModel.FaceDir.values()) {
            BbModel.Face face = cube.faces()[dir.ordinal()];
            if (face == null || face.texture() < 0 || face.texture() >= textures.size()) {
                continue;
            }
            float[] c = switch (dir) {
                case NORTH -> new float[] {x2, y2, z1, x1, y2, z1, x1, y1, z1, x2, y1, z1};
                case SOUTH -> new float[] {x1, y2, z2, x2, y2, z2, x2, y1, z2, x1, y1, z2};
                case EAST -> new float[] {x2, y2, z2, x2, y2, z1, x2, y1, z1, x2, y1, z2};
                case WEST -> new float[] {x1, y2, z1, x1, y2, z2, x1, y1, z2, x1, y1, z1};
                case UP -> new float[] {x1, y2, z1, x2, y2, z1, x2, y2, z2, x1, y2, z2};
                case DOWN -> new float[] {x1, y1, z2, x2, y1, z2, x2, y1, z1, x1, y1, z1};
            };
            float[] n = switch (dir) {
                case NORTH -> new float[] {0, 0, -1};
                case SOUTH -> new float[] {0, 0, 1};
                case EAST -> new float[] {1, 0, 0};
                case WEST -> new float[] {-1, 0, 0};
                case UP -> new float[] {0, 1, 0};
                case DOWN -> new float[] {0, -1, 0};
            };
            BbModel.Texture texture = textures.get(face.texture());
            float u1 = face.u1() / texture.uvWidth(), u2 = face.u2() / texture.uvWidth();
            float v1 = face.v1() / texture.uvHeight(), v2 = face.v2() / texture.uvHeight();
            float[] corner = {u1, v1, u2, v1, u2, v2, u1, v2};
            int shift = Math.floorMod(face.rotation() / 90, 4); // texture rotated clockwise
            float[] uv = new float[8];
            for (int i = 0; i < 4; i++) {
                int src = Math.floorMod(i - shift, 4);
                uv[i * 2] = corner[src * 2];
                uv[i * 2 + 1] = corner[src * 2 + 1];
            }
            faces.add(new Face(face.texture(), c, n, uv));
        }
        return faces;
    }
}
