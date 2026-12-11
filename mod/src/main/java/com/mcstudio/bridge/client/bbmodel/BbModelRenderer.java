package com.mcstudio.bridge.client.bbmodel;

import java.util.Map;

import org.joml.Quaternionf;

import com.mcstudio.bridge.pose.BoneTransform;
import com.mcstudio.bridge.pose.PoseState;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexConsumer;
import com.mojang.math.Axis;

import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.RenderType;
import net.minecraft.client.renderer.entity.LivingEntityRenderer;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.util.Mth;
import net.minecraft.world.entity.LivingEntity;

/**
 * Draws a {@link LoadedBbModel} at an entity. The model's front (Blockbench north, -Z) faces where the entity's
 * body faces. Bone transforms apply to groups of the same name: rotation on top of the group's own rotation
 * (degrees, Z-Y-X order like Blockbench), position in model pixels, scale around the group pivot.
 */
public final class BbModelRenderer {
    private static final int WHITE = 0xFFFFFFFF;
    private static final float DEG = Mth.DEG_TO_RAD;

    private BbModelRenderer() {
    }

    public static void render(LivingEntity entity, LoadedBbModel loaded, PoseState pose, float partialTick,
            PoseStack poseStack, MultiBufferSource buffers, int packedLight) {
        Map<String, BoneTransform> bones = pose == null ? Map.of() : pose.sample(System.nanoTime());
        int overlay = LivingEntityRenderer.getOverlayCoords(entity, 0);
        BbModel model = loaded.model();

        poseStack.pushPose();
        float bodyYaw = Mth.rotLerp(partialTick, entity.yBodyRotO, entity.yBodyRot);
        poseStack.mulPose(Axis.YP.rotationDegrees(180f - bodyYaw));
        poseStack.scale(1 / 16f, 1 / 16f, 1 / 16f);
        if ("java_block".equals(model.format())) {
            poseStack.translate(-8, 0, -8); // block models are authored in 0..16 instead of centred on 0
        }
        // One pass per texture keeps a single vertex buffer active at a time.
        for (int tex = 0; tex < loaded.textures().size(); tex++) {
            ResourceLocation location = loaded.textures().get(tex);
            if (location != null) {
                VertexConsumer consumer = buffers.getBuffer(RenderType.entityCutoutNoCull(location));
                drawGroup(model.root(), tex, model.textures().get(tex), bones, poseStack, consumer, packedLight, overlay);
            }
        }
        poseStack.popPose();
    }

    private static void drawGroup(BbModel.Group group, int tex, BbModel.Texture texture,
            Map<String, BoneTransform> bones, PoseStack poseStack, VertexConsumer consumer, int light, int overlay) {
        poseStack.pushPose();
        BoneTransform bone = group.name.isEmpty() ? null : bones.get(group.name);
        float[] o = group.origin;
        if (bone != null) {
            poseStack.translate(o[0] + bone.px(), o[1] + bone.py(), o[2] + bone.pz());
        } else {
            poseStack.translate(o[0], o[1], o[2]);
        }
        rotate(poseStack, group.rotation[0], group.rotation[1], group.rotation[2]);
        if (bone != null) {
            rotate(poseStack, bone.rx(), bone.ry(), bone.rz());
            poseStack.scale(bone.sx(), bone.sy(), bone.sz());
        }
        poseStack.translate(-o[0], -o[1], -o[2]);

        for (BbModel.Cube cube : group.cubes) {
            drawCube(cube, tex, texture, poseStack, consumer, light, overlay);
        }
        for (BbModel.Group child : group.children) {
            drawGroup(child, tex, texture, bones, poseStack, consumer, light, overlay);
        }
        poseStack.popPose();
    }

    private static void rotate(PoseStack poseStack, float xDeg, float yDeg, float zDeg) {
        if (xDeg != 0 || yDeg != 0 || zDeg != 0) {
            poseStack.mulPose(new Quaternionf().rotationZYX(zDeg * DEG, yDeg * DEG, xDeg * DEG));
        }
    }

    private static void drawCube(BbModel.Cube cube, int tex, BbModel.Texture texture, PoseStack poseStack,
            VertexConsumer consumer, int light, int overlay) {
        poseStack.pushPose();
        float[] o = cube.origin();
        poseStack.translate(o[0], o[1], o[2]);
        rotate(poseStack, cube.rotation()[0], cube.rotation()[1], cube.rotation()[2]);
        poseStack.translate(-o[0], -o[1], -o[2]);

        float g = cube.inflate();
        float x1 = Math.min(cube.from()[0], cube.to()[0]) - g, x2 = Math.max(cube.from()[0], cube.to()[0]) + g;
        float y1 = Math.min(cube.from()[1], cube.to()[1]) - g, y2 = Math.max(cube.from()[1], cube.to()[1]) + g;
        float z1 = Math.min(cube.from()[2], cube.to()[2]) - g, z2 = Math.max(cube.from()[2], cube.to()[2]) + g;
        PoseStack.Pose pose = poseStack.last();

        for (BbModel.FaceDir dir : BbModel.FaceDir.values()) {
            BbModel.Face face = cube.faces()[dir.ordinal()];
            if (face == null || face.texture() != tex) {
                continue;
            }
            // Corners in order top-left, top-right, bottom-right, bottom-left as seen from outside the face,
            // matching Blockbench / vanilla block-model UV orientation.
            float[][] c = switch (dir) {
                case NORTH -> new float[][] {{x2, y2, z1}, {x1, y2, z1}, {x1, y1, z1}, {x2, y1, z1}};
                case SOUTH -> new float[][] {{x1, y2, z2}, {x2, y2, z2}, {x2, y1, z2}, {x1, y1, z2}};
                case EAST -> new float[][] {{x2, y2, z2}, {x2, y2, z1}, {x2, y1, z1}, {x2, y1, z2}};
                case WEST -> new float[][] {{x1, y2, z1}, {x1, y2, z2}, {x1, y1, z2}, {x1, y1, z1}};
                case UP -> new float[][] {{x1, y2, z1}, {x2, y2, z1}, {x2, y2, z2}, {x1, y2, z2}};
                case DOWN -> new float[][] {{x1, y1, z2}, {x2, y1, z2}, {x2, y1, z1}, {x1, y1, z1}};
            };
            float[] n = switch (dir) {
                case NORTH -> new float[] {0, 0, -1};
                case SOUTH -> new float[] {0, 0, 1};
                case EAST -> new float[] {1, 0, 0};
                case WEST -> new float[] {-1, 0, 0};
                case UP -> new float[] {0, 1, 0};
                case DOWN -> new float[] {0, -1, 0};
            };
            float u1 = face.u1() / texture.uvWidth(), u2 = face.u2() / texture.uvWidth();
            float v1 = face.v1() / texture.uvHeight(), v2 = face.v2() / texture.uvHeight();
            float[][] uv = {{u1, v1}, {u2, v1}, {u2, v2}, {u1, v2}};
            int shift = Math.floorMod(face.rotation() / 90, 4); // texture rotated clockwise
            for (int i = 0; i < 4; i++) {
                float[] p = c[i];
                float[] t = uv[Math.floorMod(i - shift, 4)];
                consumer.addVertex(pose, p[0], p[1], p[2]).setColor(WHITE).setUv(t[0], t[1]).setOverlay(overlay)
                        .setLight(light).setNormal(pose, n[0], n[1], n[2]);
            }
        }
        poseStack.popPose();
    }
}
