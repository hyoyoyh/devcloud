package com.mcstudio.bridge.client.camera;

import org.lwjgl.glfw.GLFW;

import com.mcstudio.bridge.McStudioBridge;
import com.mcstudio.bridge.client.ClientBridge;
import com.mcstudio.bridge.net.BridgeServer;
import com.mcstudio.bridge.protocol.CameraPose;
import com.mcstudio.bridge.protocol.S2CPacket;
import com.mcstudio.bridge.video.OfflineVideoExporter;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexConsumer;
import com.mojang.math.Axis;

import net.minecraft.ChatFormatting;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.RenderType;
import net.minecraft.network.chat.Component;
import net.minecraft.util.Mth;
import net.minecraft.world.phys.Vec3;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.common.EventBusSubscriber;
import net.neoforged.neoforge.client.event.InputEvent;
import net.neoforged.neoforge.client.event.RenderGuiEvent;
import net.neoforged.neoforge.client.event.RenderLevelStageEvent;

/**
 * In-game camera control UX:
 * 1. Displays a "지금은 카메라가 사용중입니다" banner ONLY on the Minecraft window (GUI pass runs after FBO capture,
 *    so it never appears in the app's viewport stream or video export).
 * 2. Pressing any regular key while Minecraft is focused releases camera override immediately and notifies the
 *    dashboard ({@link S2CPacket.CameraReleased}) so the player can walk/fly freely.
 * 3. Renders a clean 3D cinema camera wireframe model + lens frustum at the virtual camera's world position
 *    whenever the user is looking freely in Minecraft (hidden during FBO capture, export, or active override).
 */
@EventBusSubscriber(modid = McStudioBridge.MODID, value = Dist.CLIENT)
public final class CameraOverlayAndMarker {
    private CameraOverlayAndMarker() {
    }

    private static boolean isIgnoredReleaseKey(int key) {
        return key == GLFW.GLFW_KEY_UNKNOWN
                || key == GLFW.GLFW_KEY_LEFT_SHIFT
                || key == GLFW.GLFW_KEY_RIGHT_SHIFT
                || key == GLFW.GLFW_KEY_LEFT_CONTROL
                || key == GLFW.GLFW_KEY_RIGHT_CONTROL
                || key == GLFW.GLFW_KEY_LEFT_ALT
                || key == GLFW.GLFW_KEY_RIGHT_ALT
                || key == GLFW.GLFW_KEY_LEFT_SUPER
                || key == GLFW.GLFW_KEY_RIGHT_SUPER
                || key == GLFW.GLFW_KEY_CAPS_LOCK
                || key == GLFW.GLFW_KEY_NUM_LOCK
                || key == GLFW.GLFW_KEY_SCROLL_LOCK
                || key == GLFW.GLFW_KEY_PRINT_SCREEN
                || key == GLFW.GLFW_KEY_F1
                || key == GLFW.GLFW_KEY_F2
                || key == GLFW.GLFW_KEY_F3
                || key == GLFW.GLFW_KEY_F7
                || key == GLFW.GLFW_KEY_F9
                || key == GLFW.GLFW_KEY_F11;
    }

    /** Any regular key press while focused in Minecraft releases camera override for instant free movement. */
    @SubscribeEvent
    public static void onKeyInput(InputEvent.Key event) {
        if (event.getAction() != GLFW.GLFW_PRESS) {
            return;
        }
        if (isIgnoredReleaseKey(event.getKey())) {
            return;
        }
        Minecraft mc = Minecraft.getInstance();
        if (mc.player == null || mc.screen != null || !mc.isWindowActive()) {
            return;
        }
        if (!ClientBridge.STATE.isCameraOverrideActive()) {
            return;
        }

        ClientBridge.STATE.releaseCameraOverride();
        BridgeServer server = ClientBridge.server();
        if (server != null && server.clientCount() > 0) {
            server.broadcast(new S2CPacket.CameraReleased());
        }
        mc.player.displayClientMessage(
                Component.literal("카메라 제어 해제됨 — 이제 직접 이동할 수 있습니다").withStyle(ChatFormatting.GREEN),
                true);
    }

    /**
     * Minecraft-window-only HUD banner when the dashboard is driving the main camera.
     * RenderGuiEvent.Post executes after VirtualCameraCapture's AFTER_LEVEL readback, so the web stream stays clean.
     */
    @SubscribeEvent
    public static void onRenderGui(RenderGuiEvent.Post event) {
        if (CaptureState.pose() != null || OfflineVideoExporter.isRunning()) {
            return;
        }
        Minecraft mc = Minecraft.getInstance();
        if (mc.level == null || mc.player == null || !ClientBridge.STATE.isCameraOverrideActive()) {
            return;
        }

        GuiGraphics gfx = event.getGuiGraphics();
        Font font = mc.font;
        int w = gfx.guiWidth();

        String title = "지금은 카메라가 사용중입니다";
        String sub = "아무 키나 누르면 카메라 제어를 해제하고 직접 이동할 수 있습니다";
        int boxW = Math.max(font.width(title), font.width(sub)) + 24;
        int boxH = 38;
        int x1 = (w - boxW) / 2;
        int y1 = 18;
        int x2 = x1 + boxW;
        int y2 = y1 + boxH;

        // Sharp dark panel + #0084FF border
        gfx.fill(x1, y1, x2, y2, 0xCC080A0D);
        int border = 0xFF0084FF;
        gfx.fill(x1, y1, x2, y1 + 1, border);
        gfx.fill(x1, y2 - 1, x2, y2, border);
        gfx.fill(x1, y1, x1 + 1, y2, border);
        gfx.fill(x2 - 1, y1, x2, y2, border);

        // Small cyan camera badge bar on left edge
        gfx.fill(x1 + 1, y1 + 1, x1 + 4, y2 - 1, border);

        gfx.drawCenteredString(font, title, w / 2, y1 + 8, 0xFFFFFFFF);
        gfx.drawCenteredString(font, sub, w / 2, y1 + 22, 0xFF93C5FD);
    }

    /**
     * Renders a simple 3D camera model + viewing frustum at the virtual camera's world coordinates when the user
     * is moving freely in Minecraft (hidden during FBO capture, offline export, or active main-camera override).
     */
    @SubscribeEvent
    public static void onRenderLevel(RenderLevelStageEvent event) {
        if (event.getStage() != RenderLevelStageEvent.Stage.AFTER_TRANSLUCENT_BLOCKS) {
            return;
        }
        if (CaptureState.pose() != null || OfflineVideoExporter.isRunning()) {
            return;
        }
        // Hide 3D camera marker whenever camera control is active (override or virtual camera).
        // Only show it when the user is moving freely in Minecraft with camera control off.
        if (ClientBridge.STATE.cameraControl().pose() != null) {
            return;
        }
        CameraPose camPose = ClientBridge.STATE.lastCameraPose();
        if (camPose == null) {
            return;
        }
        Minecraft mc = Minecraft.getInstance();
        if (mc.level == null) {
            return;
        }

        Vec3 viewPos = event.getCamera().getPosition();
        double dx = camPose.x() - viewPos.x;
        double dy = camPose.y() - viewPos.y;
        double dz = camPose.z() - viewPos.z;
        if (dx * dx + dy * dy + dz * dz < 0.12) {
            return; // too close to player's own eyes
        }

        PoseStack poseStack = event.getPoseStack();
        MultiBufferSource.BufferSource buffers = mc.renderBuffers().bufferSource();
        VertexConsumer lines = buffers.getBuffer(RenderType.lines());

        poseStack.pushPose();
        poseStack.translate(dx, dy, dz);
        // Minecraft camera convention: yaw 0 looks +Z (south), yaw 90 looks -X (west), +pitch looks down (-Y).
        poseStack.mulPose(Axis.YP.rotationDegrees(-camPose.yaw()));
        poseStack.mulPose(Axis.XP.rotationDegrees(camPose.pitch()));
        poseStack.mulPose(Axis.ZP.rotationDegrees(camPose.roll()));

        // 1. Camera Body (cyan wireframe box)
        drawBox(poseStack, lines, -0.18f, -0.13f, -0.22f, 0.18f, 0.13f, 0.16f, 0.22f, 0.74f, 0.97f, 0.95f);

        // 2. Top Handle / Film Reel box (lighter blue)
        drawBox(poseStack, lines, -0.07f, 0.13f, -0.12f, 0.07f, 0.21f, 0.08f, 0.58f, 0.77f, 0.99f, 0.9f);

        // 3. Red REC indicator dot on top-rear
        drawBox(poseStack, lines, -0.03f, 0.14f, -0.20f, 0.03f, 0.19f, -0.14f, 0.95f, 0.28f, 0.28f, 0.95f);

        // 4. Front Lens Barrel (truncated pyramid extending along +Z)
        float lz1 = 0.16f, lz2 = 0.34f;
        float r1 = 0.08f, r2 = 0.15f;
        drawFrustum(poseStack, lines, r1, r1, lz1, r2, r2, lz2, 1.0f, 1.0f, 1.0f, 0.95f);

        // 5. Viewing Frustum Sight Cone (subtle cyan cone showing FOV & UP direction)
        float halfRad = (float) Math.toRadians(Mth.clamp(camPose.fov(), 20f, 120f) * 0.5f);
        float coneDist = 0.85f;
        float halfH = Math.min(0.7f, (float) Math.tan(halfRad) * coneDist * 0.55f);
        float halfW = halfH * (16f / 9f);
        drawFrustum(poseStack, lines, r2, r2, lz2, halfW, halfH, lz2 + coneDist, 0.22f, 0.74f, 0.97f, 0.45f);

        // Up-indicator triangle on top of the frustum plane
        float fz = lz2 + coneDist;
        line(poseStack, lines, -halfW * 0.28f, halfH + 0.02f, fz, halfW * 0.28f, halfH + 0.02f, fz, 0.98f, 0.80f, 0.08f, 0.85f);
        line(poseStack, lines, -halfW * 0.28f, halfH + 0.02f, fz, 0f, halfH + 0.16f, fz, 0.98f, 0.80f, 0.08f, 0.85f);
        line(poseStack, lines, halfW * 0.28f, halfH + 0.02f, fz, 0f, halfH + 0.16f, fz, 0.98f, 0.80f, 0.08f, 0.85f);

        poseStack.popPose();
        buffers.endBatch(RenderType.lines());
    }

    private static void drawBox(PoseStack poseStack, VertexConsumer lines,
            float x1, float y1, float z1, float x2, float y2, float z2,
            float r, float g, float b, float a) {
        line(poseStack, lines, x1, y1, z1, x2, y1, z1, r, g, b, a);
        line(poseStack, lines, x2, y1, z1, x2, y1, z2, r, g, b, a);
        line(poseStack, lines, x2, y1, z2, x1, y1, z2, r, g, b, a);
        line(poseStack, lines, x1, y1, z2, x1, y1, z1, r, g, b, a);

        line(poseStack, lines, x1, y2, z1, x2, y2, z1, r, g, b, a);
        line(poseStack, lines, x2, y2, z1, x2, y2, z2, r, g, b, a);
        line(poseStack, lines, x2, y2, z2, x1, y2, z2, r, g, b, a);
        line(poseStack, lines, x1, y2, z2, x1, y2, z1, r, g, b, a);

        line(poseStack, lines, x1, y1, z1, x1, y2, z1, r, g, b, a);
        line(poseStack, lines, x2, y1, z1, x2, y2, z1, r, g, b, a);
        line(poseStack, lines, x2, y1, z2, x2, y2, z2, r, g, b, a);
        line(poseStack, lines, x1, y1, z2, x1, y2, z2, r, g, b, a);
    }

    private static void drawFrustum(PoseStack poseStack, VertexConsumer lines,
            float w1, float h1, float z1, float w2, float h2, float z2,
            float r, float g, float b, float a) {
        // Near rect
        line(poseStack, lines, -w1, -h1, z1, w1, -h1, z1, r, g, b, a);
        line(poseStack, lines, w1, -h1, z1, w1, h1, z1, r, g, b, a);
        line(poseStack, lines, w1, h1, z1, -w1, h1, z1, r, g, b, a);
        line(poseStack, lines, -w1, h1, z1, -w1, -h1, z1, r, g, b, a);
        // Far rect
        line(poseStack, lines, -w2, -h2, z2, w2, -h2, z2, r, g, b, a);
        line(poseStack, lines, w2, -h2, z2, w2, h2, z2, r, g, b, a);
        line(poseStack, lines, w2, h2, z2, -w2, h2, z2, r, g, b, a);
        line(poseStack, lines, -w2, h2, z2, -w2, -h2, z2, r, g, b, a);
        // Connecting edges
        line(poseStack, lines, -w1, -h1, z1, -w2, -h2, z2, r, g, b, a);
        line(poseStack, lines, w1, -h1, z1, w2, -h2, z2, r, g, b, a);
        line(poseStack, lines, w1, h1, z1, w2, h2, z2, r, g, b, a);
        line(poseStack, lines, -w1, h1, z1, -w2, h2, z2, r, g, b, a);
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
