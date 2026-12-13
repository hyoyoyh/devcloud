package com.mcstudio.bridge.client.bbmodel;

import java.util.Map;

import com.mcstudio.bridge.client.ClientTextureRegistry;
import com.mcstudio.bridge.client.render.InGameGizmoRenderer;
import com.mcstudio.bridge.pose.ActorProps;
import com.mcstudio.bridge.pose.ActorTransform;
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
    private BbModelRenderer() {
    }

    public static void render(LivingEntity entity, LoadedBbModel loaded, PoseState pose, float partialTick,
            PoseStack poseStack, MultiBufferSource buffers, int packedLight) {
        ActorProps props = pose == null ? ActorProps.DEFAULT : pose.props();
        if (!props.visible()) {
            return;
        }
        Map<String, BoneTransform> bones = pose == null ? Map.of() : pose.sample(System.nanoTime());
        int overlay = LivingEntityRenderer.getOverlayCoords(entity, 0);
        int colorArgb = props.colorArgb();
        boolean translucent = props.isTranslucent();
        int effectiveLight = props.resolvePackedLight(packedLight);
        ResourceLocation overrideTex = resolveOverrideTexture(props.textureId());

        poseStack.pushPose();
        float bodyYaw = Mth.rotLerp(partialTick, entity.yBodyRotO, entity.yBodyRot);
        poseStack.mulPose(Axis.YP.rotationDegrees(180f - bodyYaw));
        ActorTransform tf = pose == null ? null : pose.transform();
        if (tf != null && tf.hasCustomScale()) {
            poseStack.scale(tf.scaleX(), tf.scaleY(), tf.scaleZ());
        }
        poseStack.scale(1 / 16f, 1 / 16f, 1 / 16f);
        if ("java_block".equals(loaded.model().format())) {
            poseStack.translate(-8, 0, -8); // block models are authored in 0..16 instead of centred on 0
        }
        // One pass per texture keeps a single vertex buffer active at a time.
        for (int tex = 0; tex < loaded.textures().size(); tex++) {
            ResourceLocation location = overrideTex != null ? overrideTex : loaded.textures().get(tex);
            if (location != null) {
                RenderType renderType = translucent
                        ? RenderType.entityTranslucent(location)
                        : RenderType.entityCutoutNoCull(location);
                VertexConsumer consumer = buffers.getBuffer(renderType);
                drawBone(loaded.mesh().root(), tex, bones, poseStack, consumer, effectiveLight, overlay, colorArgb);
            }
        }
        if (InGameGizmoRenderer.shouldDrawFor(entity)) {
            InGameGizmoRenderer.renderBbModelOverlay(loaded.mesh().root(), bones, poseStack, buffers);
        }
        poseStack.popPose();
    }

    private static ResourceLocation resolveOverrideTexture(String textureId) {
        if (textureId == null || textureId.isEmpty()) {
            return null;
        }
        ResourceLocation custom = ClientTextureRegistry.get(textureId);
        if (custom != null) {
            return custom;
        }
        if (textureId.contains(":")) {
            return ResourceLocation.tryParse(textureId);
        }
        return null;
    }

    /** Parent first: each bone's matrix is pushed on top of its parent's and popped after its subtree. */
    private static void drawBone(BbMesh.Bone bone, int tex, Map<String, BoneTransform> bones, PoseStack poseStack,
            VertexConsumer consumer, int light, int overlay, int colorArgb) {
        poseStack.pushPose();
        // The unnamed root only holds top-level cubes and has no transform.
        if (!bone.name.isEmpty()) {
            poseStack.mulPose(BbPose.bone(bone.origin, bone.rotation, bones.get(bone.name)));
        }
        for (BbMesh.Cube cube : bone.cubes) {
            drawCube(cube, tex, poseStack, consumer, light, overlay, colorArgb);
        }
        for (BbMesh.Bone child : bone.children) {
            drawBone(child, tex, bones, poseStack, consumer, light, overlay, colorArgb);
        }
        poseStack.popPose();
    }

    private static void drawCube(BbMesh.Cube cube, int tex, PoseStack poseStack, VertexConsumer consumer, int light,
            int overlay, int colorArgb) {
        boolean rotated = !BbPose.isIdentityRotation(cube.rotation());
        if (rotated) {
            poseStack.pushPose();
            poseStack.mulPose(BbPose.cube(cube.origin(), cube.rotation()));
        }
        PoseStack.Pose pose = poseStack.last();
        for (BbMesh.Face face : cube.faces()) {
            if (face.texture() != tex) {
                continue;
            }
            float[] c = face.corners();
            float[] n = face.normal();
            float[] uv = face.uv();
            for (int i = 0; i < 4; i++) {
                consumer.addVertex(pose, c[i * 3], c[i * 3 + 1], c[i * 3 + 2]).setColor(colorArgb)
                        .setUv(uv[i * 2], uv[i * 2 + 1]).setOverlay(overlay).setLight(light)
                        .setNormal(pose, n[0], n[1], n[2]);
            }
        }
        if (rotated) {
            poseStack.popPose();
        }
    }
}
