package com.mcstudio.bridge.client.render;

import java.util.Map;
import java.util.UUID;

import com.mcstudio.bridge.client.ClientBridge;
import com.mcstudio.bridge.client.bbmodel.BbMesh;
import com.mcstudio.bridge.client.bbmodel.BbPose;
import com.mcstudio.bridge.pose.ActorTransform;
import com.mcstudio.bridge.pose.BoneTransform;
import com.mcstudio.bridge.pose.PoseState;
import com.mcstudio.bridge.state.BridgeState;
import com.mcstudio.bridge.video.OfflineVideoExporter;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexConsumer;

import net.minecraft.client.model.PlayerModel;
import net.minecraft.client.model.geom.ModelPart;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.RenderType;
import net.minecraft.util.Mth;
import net.minecraft.world.entity.LivingEntity;

/**
 * Draws bone selection/hover wireframes and RGB X/Y/Z rotate/translate gizmos directly on the entity's
 * {@link PoseStack}. Because it renders in the exact same GL frame and camera pass as the character, there is
 * zero visual lag or sliding relative to the streamed video. Automatically disabled during offline video export.
 */
public final class InGameGizmoRenderer {
    private static final int RING_SEGMENTS = 28;
    private static final float RING_RADIUS_PX = 7.5f;
    private static final float ARROW_LEN_PX = 9.0f;
    private static final float ARROW_HEAD_PX = 1.6f;

    private InGameGizmoRenderer() {
    }

    public static boolean shouldDrawFor(LivingEntity entity) {
        if (OfflineVideoExporter.isRunning()) {
            return false;
        }
        BridgeState.GizmoState gz = ClientBridge.STATE.gizmoState();
        if (!gz.visible()) {
            return false;
        }
        UUID active = ClientBridge.TARGETS.resolve(gz.target());
        return active != null && active.equals(entity.getUUID());
    }

    /**
     * Renders bone wireframes and the selected bone's RGB gizmo for a {@code .bbmodel} inside the caller's
     * already-scaled {@code poseStack} (1/16 block units, matching {@code BbModelRenderer}).
     */
    public static void renderBbModelOverlay(BbMesh.Bone root, Map<String, BoneTransform> bones, PoseStack poseStack,
            MultiBufferSource buffers) {
        BridgeState.GizmoState gz = ClientBridge.STATE.gizmoState();
        VertexConsumer lines = buffers.getBuffer(RenderType.lines());
        drawBbBone(root, bones, gz, poseStack, lines);
    }

    private static void drawBbBone(BbMesh.Bone bone, Map<String, BoneTransform> bones, BridgeState.GizmoState gz,
            PoseStack poseStack, VertexConsumer lines) {
        poseStack.pushPose();
        if (!bone.name.isEmpty()) {
            poseStack.mulPose(BbPose.bone(bone.origin, bone.rotation, bones.get(bone.name)));
        }
        boolean isSelected = !bone.name.isEmpty() && bone.name.equals(gz.selectedBone());
        boolean isHovered = !bone.name.isEmpty() && !isSelected && bone.name.equals(gz.hoveredBone());

        if (isSelected || isHovered || (!bone.name.isEmpty() && gz.showAllBones())) {
            float r = isSelected ? 0.98f : 0.22f;
            float g = isSelected ? 0.80f : 0.74f;
            float b = isSelected ? 0.08f : 0.97f;
            float a = isSelected ? 0.95f : (isHovered ? 0.85f : 0.32f);
            for (BbMesh.Cube cube : bone.cubes) {
                drawBbCubeWireframe(cube, poseStack, lines, r, g, b, a);
            }
            if (!isSelected && gz.showAllBones() && !bone.name.isEmpty()) {
                drawPivotCross(poseStack, lines, bone.origin[0], bone.origin[1], bone.origin[2], 1.1f, r, g, b, 0.7f);
            }
        }
        if (isSelected) {
            poseStack.pushPose();
            poseStack.translate(bone.origin[0], bone.origin[1], bone.origin[2]);
            drawTransformGizmo(poseStack, lines, gz.mode(), gz.activeAxis(), RING_RADIUS_PX, ARROW_LEN_PX, ARROW_HEAD_PX);
            poseStack.popPose();
        }
        for (BbMesh.Bone child : bone.children) {
            drawBbBone(child, bones, gz, poseStack, lines);
        }
        poseStack.popPose();
    }

    private static void drawBbCubeWireframe(BbMesh.Cube cube, PoseStack poseStack, VertexConsumer lines,
            float r, float g, float b, float a) {
        float[] bounds = cube.bounds();
        if (bounds == null) {
            return;
        }
        boolean rotated = !BbPose.isIdentityRotation(cube.rotation());
        if (rotated) {
            poseStack.pushPose();
            poseStack.mulPose(BbPose.cube(cube.origin(), cube.rotation()));
        }
        drawBox(poseStack, lines, bounds[0], bounds[1], bounds[2], bounds[3], bounds[4], bounds[5], r, g, b, a);
        if (rotated) {
            poseStack.popPose();
        }
    }

    /**
     * Renders bone wireframes and the selected bone's RGB gizmo for a vanilla {@link PlayerModel} humanoid
     * (matching {@code StudioHumanoidRenderer}'s 0.9375 scale and {@code scale(-1, -1, 1)}).
     */
    public static void renderHumanoidOverlay(LivingEntity entity, PlayerModel<?> model, float partialTick,
            PoseStack poseStack, MultiBufferSource buffers) {
        BridgeState.GizmoState gz = ClientBridge.STATE.gizmoState();
        VertexConsumer lines = buffers.getBuffer(RenderType.lines());

        poseStack.pushPose();
        float bodyYaw = Mth.rotLerp(partialTick, entity.yBodyRotO, entity.yBodyRot);
        poseStack.mulPose(com.mojang.math.Axis.YP.rotationDegrees(180.0f - bodyYaw));
        PoseState poseState = ClientBridge.REGISTRY.get(entity.getUUID());
        ActorTransform tf = poseState == null ? null : poseState.transform();
        if (tf != null && tf.hasCustomScale()) {
            poseStack.scale(0.9375f * tf.scaleX(), 0.9375f * tf.scaleY(), 0.9375f * tf.scaleZ());
        } else {
            poseStack.scale(0.9375f, 0.9375f, 0.9375f);
        }
        poseStack.scale(-1.0f, -1.0f, 1.0f);
        poseStack.translate(0.0f, -1.501f, 0.0f);

        drawHumanoidPart("head", model.head, -4, -8, -4, 4, 0, 4, gz, poseStack, lines);
        drawHumanoidPart("body", model.body, -4, 0, -2, 4, 12, 2, gz, poseStack, lines);
        drawHumanoidPart("right_arm", model.rightArm, -3, -2, -2, 1, 10, 2, gz, poseStack, lines);
        drawHumanoidPart("left_arm", model.leftArm, -1, -2, -2, 3, 10, 2, gz, poseStack, lines);
        drawHumanoidPart("right_leg", model.rightLeg, -2, 0, -2, 2, 12, 2, gz, poseStack, lines);
        drawHumanoidPart("left_leg", model.leftLeg, -2, 0, -2, 2, 12, 2, gz, poseStack, lines);

        poseStack.popPose();
    }

    private static void drawHumanoidPart(String name, ModelPart part, float x1, float y1, float z1,
            float x2, float y2, float z2, BridgeState.GizmoState gz, PoseStack poseStack, VertexConsumer lines) {
        boolean isSelected = name.equals(gz.selectedBone());
        boolean isHovered = !isSelected && name.equals(gz.hoveredBone());
        if (!isSelected && !isHovered && !gz.showAllBones()) {
            return;
        }
        poseStack.pushPose();
        part.translateAndRotate(poseStack);
        // ModelPart boxes are in 1/16 blocks
        float s = 1.0f / 16.0f;
        float r = isSelected ? 0.98f : 0.22f;
        float g = isSelected ? 0.80f : 0.74f;
        float b = isSelected ? 0.08f : 0.97f;
        float a = isSelected ? 0.95f : (isHovered ? 0.85f : 0.32f);
        drawBox(poseStack, lines, x1 * s, y1 * s, z1 * s, x2 * s, y2 * s, z2 * s, r, g, b, a);
        if (isSelected) {
            drawTransformGizmo(poseStack, lines, gz.mode(), gz.activeAxis(),
                    RING_RADIUS_PX * s, ARROW_LEN_PX * s, ARROW_HEAD_PX * s);
        } else if (gz.showAllBones()) {
            drawPivotCross(poseStack, lines, 0, 0, 0, 1.1f * s, r, g, b, 0.7f);
        }
        poseStack.popPose();
    }

    private static void drawTransformGizmo(PoseStack poseStack, VertexConsumer lines, int mode, String activeAxis,
            float ringRadius, float arrowLen, float arrowHead) {
        String ax = activeAxis != null ? activeAxis : "";
        boolean hiX = ax.contains("X");
        boolean hiY = ax.contains("Y");
        boolean hiZ = ax.contains("Z");

        float xr = hiX ? 1.0f : 0.94f, xg = hiX ? 0.95f : 0.27f, xb = hiX ? 0.35f : 0.27f;
        float yr = hiY ? 1.0f : 0.13f, yg = hiY ? 0.95f : 0.77f, yb = hiY ? 0.35f : 0.37f;
        float zr = hiZ ? 1.0f : 0.23f, zg = hiZ ? 0.95f : 0.51f, zb = hiZ ? 0.35f : 0.96f;

        if (mode == 1) {
            // Translate: RGB arrows + arrowheads
            drawArrow(poseStack, lines, arrowLen, 0, 0, 0, arrowHead, 0, xr, xg, xb, 1.0f);
            drawArrow(poseStack, lines, 0, arrowLen, 0, arrowHead, 0, 0, yr, yg, yb, 1.0f);
            drawArrow(poseStack, lines, 0, 0, arrowLen, 0, arrowHead, 0, zr, zg, zb, 1.0f);
        } else {
            // Rotate: 3 orthogonal RGB rings + subtle center axes
            drawRing(poseStack, lines, 0, ringRadius, xr, xg, xb, 0.95f); // YZ plane (X rotation)
            drawRing(poseStack, lines, 1, ringRadius, yr, yg, yb, 0.95f); // XZ plane (Y rotation)
            drawRing(poseStack, lines, 2, ringRadius, zr, zg, zb, 0.95f); // XY plane (Z rotation)
            float stub = ringRadius * 0.35f;
            line(poseStack, lines, 0, 0, 0, stub, 0, 0, xr, xg, xb, 0.8f);
            line(poseStack, lines, 0, 0, 0, 0, stub, 0, yr, yg, yb, 0.8f);
            line(poseStack, lines, 0, 0, 0, 0, 0, stub, zr, zg, zb, 0.8f);
        }
    }

    private static void drawRing(PoseStack poseStack, VertexConsumer lines, int axis, float radius,
            float r, float g, float b, float a) {
        for (int i = 0; i < RING_SEGMENTS; i++) {
            float t0 = (float) (i * 2.0 * Math.PI / RING_SEGMENTS);
            float t1 = (float) ((i + 1) * 2.0 * Math.PI / RING_SEGMENTS);
            float c0 = Mth.cos(t0) * radius, s0 = Mth.sin(t0) * radius;
            float c1 = Mth.cos(t1) * radius, s1 = Mth.sin(t1) * radius;
            if (axis == 0) {
                line(poseStack, lines, 0, c0, s0, 0, c1, s1, r, g, b, a);
            } else if (axis == 1) {
                line(poseStack, lines, c0, 0, s0, c1, 0, s1, r, g, b, a);
            } else {
                line(poseStack, lines, c0, s0, 0, c1, s1, 0, r, g, b, a);
            }
        }
    }

    private static void drawArrow(PoseStack poseStack, VertexConsumer lines,
            float tx, float ty, float tz, float hx, float hy, float hz,
            float r, float g, float b, float a) {
        line(poseStack, lines, 0, 0, 0, tx, ty, tz, r, g, b, a);
        float bx = tx * 0.82f, by = ty * 0.82f, bz = tz * 0.82f;
        line(poseStack, lines, tx, ty, tz, bx + hx, by + hy, bz + hz, r, g, b, a);
        line(poseStack, lines, tx, ty, tz, bx - hx, by - hy, bz - hz, r, g, b, a);
    }

    private static void drawPivotCross(PoseStack poseStack, VertexConsumer lines,
            float cx, float cy, float cz, float size, float r, float g, float b, float a) {
        line(poseStack, lines, cx - size, cy, cz, cx + size, cy, cz, r, g, b, a);
        line(poseStack, lines, cx, cy - size, cz, cx, cy + size, cz, r, g, b, a);
        line(poseStack, lines, cx, cy, cz - size, cx, cy, cz + size, r, g, b, a);
    }

    private static void drawBox(PoseStack poseStack, VertexConsumer lines,
            float x1, float y1, float z1, float x2, float y2, float z2,
            float r, float g, float b, float a) {
        // Bottom face
        line(poseStack, lines, x1, y1, z1, x2, y1, z1, r, g, b, a);
        line(poseStack, lines, x2, y1, z1, x2, y1, z2, r, g, b, a);
        line(poseStack, lines, x2, y1, z2, x1, y1, z2, r, g, b, a);
        line(poseStack, lines, x1, y1, z2, x1, y1, z1, r, g, b, a);
        // Top face
        line(poseStack, lines, x1, y2, z1, x2, y2, z1, r, g, b, a);
        line(poseStack, lines, x2, y2, z1, x2, y2, z2, r, g, b, a);
        line(poseStack, lines, x2, y2, z2, x1, y2, z2, r, g, b, a);
        line(poseStack, lines, x1, y2, z2, x1, y2, z1, r, g, b, a);
        // Vertical edges
        line(poseStack, lines, x1, y1, z1, x1, y2, z1, r, g, b, a);
        line(poseStack, lines, x2, y1, z1, x2, y2, z1, r, g, b, a);
        line(poseStack, lines, x2, y1, z2, x2, y2, z2, r, g, b, a);
        line(poseStack, lines, x1, y1, z2, x1, y2, z2, r, g, b, a);
    }

    private static void line(PoseStack poseStack, VertexConsumer lines,
            float x1, float y1, float z1, float x2, float y2, float z2,
            float r, float g, float b, float a) {
        float dx = x2 - x1, dy = y2 - y1, dz = z2 - z1;
        float len = Mth.sqrt(dx * dx + dy * dy + dz * dz);
        float nx = len > 1e-6f ? dx / len : 0f;
        float ny = len > 1e-6f ? dy / len : 1f;
        float nz = len > 1e-6f ? dz / len : 0f;
        PoseStack.Pose pose = poseStack.last();
        lines.addVertex(pose, x1, y1, z1).setColor(r, g, b, a).setNormal(pose, nx, ny, nz);
        lines.addVertex(pose, x2, y2, z2).setColor(r, g, b, a).setNormal(pose, nx, ny, nz);
    }
}
