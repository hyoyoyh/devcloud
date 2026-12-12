package com.mcstudio.bridge.client.bbmodel;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.joml.Matrix4f;
import org.joml.Vector3f;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import com.mcstudio.bridge.pose.BoneTransform;

/**
 * Golden checks against docs/fixtures/arm_rig.bbmodel. web/src/bbmodel/bbmodel.test.ts asserts the same numbers
 * (computed independently with plain Z·Y·X matrices), so both parsers and both skeleton builders agree.
 */
class BbModelGoldenTest {
    private static BbModel model;
    private static BbMesh mesh;

    @BeforeAll
    static void load() throws IOException, BbModelException {
        model = BbModelParser.parse(Files.readAllBytes(Path.of("..", "docs", "fixtures", "arm_rig.bbmodel")));
        mesh = BbMesh.bake(model);
    }

    private static BbMesh.Bone bone(BbMesh.Bone parent, String name) {
        return parent.children.stream().filter(b -> b.name.equals(name)).findFirst().orElseThrow();
    }

    private static Matrix4f world(List<BbMesh.Bone> chain, List<BoneTransform> poses) {
        Matrix4f m = new Matrix4f();
        for (int i = 0; i < chain.size(); i++) {
            m.mul(BbPose.bone(chain.get(i).origin, chain.get(i).rotation, poses.get(i)));
        }
        return m;
    }

    private static void assertPoint(float x, float y, float z, Vector3f actual) {
        assertEquals(x, actual.x, 1e-3f, "x of " + actual);
        assertEquals(y, actual.y, 1e-3f, "y of " + actual);
        assertEquals(z, actual.z, 1e-3f, "z of " + actual);
    }

    @Test
    void parsesTheBoneTree() {
        BbMesh.Bone body = bone(mesh.root(), "body");
        BbMesh.Bone arm = bone(body, "arm");
        BbMesh.Bone hand = bone(arm, "hand");
        assertArrayEquals(new float[] {6, 22, 0}, arm.origin);
        assertArrayEquals(new float[] {0, 0, 10}, arm.rotation);
        assertArrayEquals(new float[] {6, 12, 0}, hand.origin);
        assertEquals(1, mesh.root().cubes.size(), "top-level cube stays in the unnamed root");
        assertEquals(1, mesh.textureCount());
        assertEquals(16, model.textures().get(0).uvWidth());
        assertTrue(model.textures().get(0).png().length > 0);
    }

    @Test
    void armPoseMatchesReference() {
        BbMesh.Bone body = bone(mesh.root(), "body");
        BbMesh.Bone arm = bone(body, "arm");
        Matrix4f m = world(List.of(body, arm), List.of(
                BoneTransform.IDENTITY, new BoneTransform(90, 20, 0, 0, 1, 0, 1, 1, 1)));
        assertPoint(2.63176f, 22.40609f, -9.39693f, m.transformPosition(new Vector3f(6, 12, 0)));
    }

    @Test
    void nestedPoseWithPositionAndScaleMatchesReference() {
        BbMesh.Bone body = bone(mesh.root(), "body");
        BbMesh.Bone arm = bone(body, "arm");
        BbMesh.Bone hand = bone(arm, "hand");
        Matrix4f m = world(List.of(body, arm, hand), List.of(
                new BoneTransform(0, 0, 15, 0, 0, 0, 1, 1, 1),
                new BoneTransform(10, 0, 0, 1, 0, 0, 1, 1, 1),
                new BoneTransform(0, 0, 45, 0, 0, 0, 2, 2, 2)));
        assertPoint(12.91577f, 14.76162f, -0.01244f, m.transformPosition(new Vector3f(7, 10, 1)));
    }

    @Test
    void cubeRotationTurnsAroundItsOwnOrigin() {
        BbMesh.Bone body = bone(mesh.root(), "body");
        BbMesh.Bone arm = bone(body, "arm");
        BbMesh.Bone hand = bone(arm, "hand");
        BbMesh.Cube cuff = hand.cubes.get(0);
        Matrix4f m = world(List.of(body, arm, hand), java.util.Arrays.asList((BoneTransform) null, null, null))
                .mul(BbPose.cube(cuff.origin(), cuff.rotation()));
        assertPoint(9.08175f, 12.38913f, 0.36603f, m.transformPosition(new Vector3f(7, 12, 1)));
    }

    @Test
    void bakesFaceCornersAndUvsLikeTheWebViewer() {
        BbMesh.Cube torso = bone(mesh.root(), "body").cubes.get(0);
        BbMesh.Face north = torso.faces().stream().filter(f -> f.normal()[2] == -1).findFirst().orElseThrow();
        // top-left, top-right, bottom-right, bottom-left seen from outside (north = -Z, so x2 is on the left)
        assertArrayEquals(new float[] {4, 24, -2, -4, 24, -2, -4, 12, -2, 4, 12, -2}, north.corners());
        assertArrayEquals(new float[] {0.25f, 0.125f, 0.75f, 0.125f, 0.75f, 0.875f, 0.25f, 0.875f}, north.uv());

        // "up" has rotation 90: uv corners shift by one position
        BbMesh.Face up = torso.faces().stream().filter(f -> f.normal()[1] == 1).findFirst().orElseThrow();
        assertArrayEquals(new float[] {-4, 24, -2, 4, 24, -2, 4, 24, 2, -4, 24, 2}, up.corners());
        assertArrayEquals(new float[] {0.25f, 0.125f, 0.25f, 0f, 0.75f, 0f, 0.75f, 0.125f}, up.uv());
    }

    @Test
    void inflateGrowsEveryFace() {
        BbMesh.Cube arm = bone(bone(mesh.root(), "body"), "arm").cubes.get(0);
        BbMesh.Face south = arm.faces().stream().filter(f -> f.normal()[2] == 1).findFirst().orElseThrow();
        assertArrayEquals(new float[] {3.75f, 24.25f, 2.25f, 8.25f, 24.25f, 2.25f, 8.25f, 11.75f, 2.25f, 3.75f, 11.75f, 2.25f},
                south.corners());
    }

    @Test
    void boxUvFacesAreDerivedFromTheUvOffset() {
        BbMesh.Cube cube = mesh.root().cubes.get(0); // 2 x 4 x 2 at uv_offset (0, 0), texture 16x16
        assertEquals(6, cube.faces().size());
        BbMesh.Face north = cube.faces().stream().filter(f -> f.normal()[2] == -1).findFirst().orElseThrow();
        // north: [d, d, d+w, d+h] = [2, 2, 4, 6]
        assertArrayEquals(new float[] {2 / 16f, 2 / 16f, 4 / 16f, 2 / 16f, 4 / 16f, 6 / 16f, 2 / 16f, 6 / 16f}, north.uv());
        BbMesh.Face down = cube.faces().stream().filter(f -> f.normal()[1] == -1).findFirst().orElseThrow();
        assertArrayEquals(new float[] {4 / 16f, 0f, 6 / 16f, 0f, 6 / 16f, 2 / 16f, 4 / 16f, 2 / 16f}, down.uv());
        assertFalse(cube.faces().isEmpty());
    }
}
