package com.mcstudio.bridge.client.camera;

import java.nio.ByteBuffer;

import org.joml.Matrix4fStack;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL30;
import org.slf4j.Logger;

import com.mcstudio.bridge.McStudioBridge;
import com.mcstudio.bridge.client.ClientBridge;
import com.mcstudio.bridge.mixin.MinecraftAccessor;
import com.mcstudio.bridge.net.BridgeServer;
import com.mcstudio.bridge.protocol.CameraPose;
import com.mcstudio.bridge.protocol.Protocol;
import com.mcstudio.bridge.state.BridgeState;
import com.mcstudio.bridge.video.FrameStreamer;
import com.mcstudio.bridge.video.OfflineVideoExporter;
import com.mcstudio.bridge.video.StreamPacer;
import com.mojang.blaze3d.pipeline.RenderTarget;
import com.mojang.blaze3d.pipeline.TextureTarget;
import com.mojang.blaze3d.platform.GlStateManager;
import com.mojang.blaze3d.platform.Window;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.logging.LogUtils;

import net.minecraft.client.DeltaTracker;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.GameRenderer;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.phys.HitResult;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.EventPriority;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.common.EventBusSubscriber;
import net.neoforged.neoforge.client.event.RenderFrameEvent;
import net.neoforged.neoforge.client.event.RenderHighlightEvent;
import net.neoforged.neoforge.client.event.RenderLevelStageEvent;
import net.neoforged.neoforge.client.event.ViewportEvent;

/**
 * Offscreen virtual camera stream (design: {@code docs/phase4-camera.md}). Everything here runs on the render thread
 * and only issues GL commands; JPEG encoding and sending happen on {@link FrameStreamer}'s thread.
 * <ul>
 * <li>{@link RenderFrameEvent.Pre}: WORLD mode, renders the level from the dashboard's camera into our FBO right
 * before the main view renders (the main pass then recomputes every shared state we touched).</li>
 * <li>{@link RenderLevelStageEvent} AFTER_LEVEL: MIRROR modes, scales the finished main view (world only, before
 * hand and GUI) into our FBO.</li>
 * <li>{@link RenderFrameEvent.Post}: collects finished asynchronous readbacks.</li>
 * </ul>
 * Nothing is allocated or rendered while no dashboard subscribed to the stream.
 */
@EventBusSubscriber(modid = McStudioBridge.MODID, value = Dist.CLIENT)
public final class VirtualCameraCapture {
    private static final Logger LOGGER = LogUtils.getLogger();
    /** GL resources are freed after the stream has been unused this long (subscribers come and go on reconnects). */
    private static final long RELEASE_AFTER_NANOS = 3_000_000_000L;

    private static StreamPacer pacer = new StreamPacer(Protocol.VIDEO_FPS);
    private static BridgeState.StreamProfile activeProfile;
    private static TextureTarget target;
    private static PboReadback readback;
    private static FrameStreamer streamer;
    /** Dedicated render target & buffer for active offline FFmpeg / PNG sequence export (captures AFTER_LEVEL w/ shaders). */
    private static TextureTarget exportTarget;
    private static ByteBuffer exportBuffer;
    private static StreamPacer exportPacer;
    private static int exportFps;
    private static long unusedSince = -1;
    /** Mode chosen at the start of the current frame. */
    private static int frameMode = Protocol.VIDEO_MODE_MIRROR;
    /** True when the main pass itself renders the desired frame (overrideActive or mirror fallback). */
    private static boolean captureFromMainPass = true;
    /** Set when the virtual world render threw: an incompatible mod; mirror for the rest of the session. */
    private static boolean worldRenderBroken;
    private static float lastMainFov = 70f;

    private VirtualCameraCapture() {
    }

    /** FOV of the last main-view frame (including sprint/fluid effects): what F9 snapshots record. */
    public static float lastMainFov() {
        return lastMainFov;
    }

    // ---------------------------------------------------------------- hooks

    @SubscribeEvent(priority = EventPriority.LOWEST)
    public static void onFramePre(RenderFrameEvent.Pre event) {
        long now = System.nanoTime();
        if (!streamWanted()) {
            releaseWhenUnused(now);
            return;
        }
        unusedSince = -1;
        Minecraft mc = Minecraft.getInstance();
        if (mc.level == null || mc.player == null || mc.getOverlay() != null) {
            return;
        }
        ensureResources(ClientBridge.STATE.streamProfile());
        BridgeState.CameraControl control = ClientBridge.STATE.cameraControl();
        CameraPose pose = control.pose();
        if (pose != null && control.overrideActive()) {
            // Main pass itself renders from the virtual camera pose (with full Iris shaders & Fabulous
            // transparency and zero double-rendering cost). Capture it once at AFTER_LEVEL.
            frameMode = Protocol.VIDEO_MODE_WORLD;
            captureFromMainPass = true;
            return;
        }
        frameMode = chooseMode(pose);
        captureFromMainPass = frameMode != Protocol.VIDEO_MODE_WORLD;
        if (captureFromMainPass || !readback.hasFreeSlot() || !pacer.tryAcquire(now)) {
            return;
        }
        FramebufferBinding saved = FramebufferBinding.save();
        try {
            renderWorld(mc, event.getPartialTick(), pose);
            readback.start(target, Protocol.VIDEO_MODE_WORLD);
        } catch (Throwable t) {
            worldRenderBroken = true;
            LOGGER.error("Virtual camera render failed; the camera stream mirrors the main view for this session", t);
        } finally {
            saved.restore();
        }
    }

    @SubscribeEvent
    public static void onRenderStage(RenderLevelStageEvent event) {
        // AFTER_LEVEL also fires inside our own virtual pass: ignore it there.
        if (event.getStage() != RenderLevelStageEvent.Stage.AFTER_LEVEL || CaptureState.active()) {
            return;
        }
        long now = System.nanoTime();
        RenderTarget mainTarget = Minecraft.getInstance().getMainRenderTarget();

        // 1. Offline video export capture (WYSIWYG shaded main pass, independent of live stream subscription)
        if (OfflineVideoExporter.isRunning()) {
            captureExportFrame(mainTarget, now);
        } else if (exportTarget != null) {
            disposeExportResources();
        }

        // 2. Live viewport stream capture
        if (target == null || !captureFromMainPass || !streamWanted()) {
            return;
        }
        if (!readback.hasFreeSlot() || !pacer.tryAcquire(now)) {
            return;
        }
        FramebufferBinding saved = FramebufferBinding.save();
        try {
            blitAspectCrop(mainTarget, target);
            readback.start(target, frameMode);
        } finally {
            saved.restore();
        }
    }

    /** Hides the vanilla black block outline wireframe while the dashboard controls the main camera. */
    @SubscribeEvent
    public static void onRenderBlockHighlight(RenderHighlightEvent.Block event) {
        if (ClientBridge.STATE.isCameraOverrideActive()) {
            event.setCanceled(true);
        }
    }

    @SubscribeEvent
    public static void onFramePost(RenderFrameEvent.Post event) {
        if (readback != null) {
            readback.poll(streamer);
        }
    }

    /**
     * Resolves the camera pose that should drive the current render pass: the offscreen virtual pass takes priority,
     * followed by an active main-view override from the web camera editor.
     */
    private static CameraPose activeCameraPose() {
        CameraPose virtual = CaptureState.pose();
        if (virtual != null) {
            return virtual;
        }
        var control = ClientBridge.STATE.cameraControl();
        return control.overrideActive() ? control.pose() : null;
    }

    /** Applies dashboard Yaw/Pitch/Roll to both the virtual FBO pass and the overridden main view (incl. shaders). */
    @SubscribeEvent(priority = EventPriority.LOWEST)
    public static void onComputeCameraAngles(ViewportEvent.ComputeCameraAngles event) {
        CameraPose pose = activeCameraPose();
        if (pose != null) {
            event.setYaw(pose.yaw());
            event.setPitch(pose.pitch());
            event.setRoll(pose.roll());
        }
    }

    /** Main view: remember the FOV for F9. Virtual pass or main override: use the dashboard's FOV. */
    @SubscribeEvent(priority = EventPriority.LOWEST)
    public static void onComputeFov(ViewportEvent.ComputeFov event) {
        if (!event.usedConfiguredFov()) {
            return; // the hand pass uses a fixed 70°
        }
        CameraPose pose = activeCameraPose();
        if (pose != null) {
            event.setFOV(pose.fov());
            if (!CaptureState.active()) {
                lastMainFov = pose.fov();
            }
        } else {
            lastMainFov = (float) event.getFOV();
        }
    }

    // ---------------------------------------------------------------- capture

    private static int chooseMode(CameraPose pose) {
        if (pose == null) {
            return Protocol.VIDEO_MODE_MIRROR;
        }
        if (RenderCompat.irisShadersActive()) {
            return Protocol.VIDEO_MODE_MIRROR_SHADER;
        }
        if (Minecraft.useShaderTransparency()) {
            return Protocol.VIDEO_MODE_MIRROR_FABULOUS;
        }
        return worldRenderBroken ? Protocol.VIDEO_MODE_MIRROR_FALLBACK : Protocol.VIDEO_MODE_WORLD;
    }

    /**
     * Renders the level from {@code pose} into {@link #target}. Every piece of shared state it changes is listed in
     * docs/phase4-camera.md section 2 and restored in the finally block, in reverse order.
     */
    private static void renderWorld(Minecraft mc, DeltaTracker deltaTracker, CameraPose pose) {
        GameRenderer gameRenderer = mc.gameRenderer;
        Window window = mc.getWindow();
        RenderTarget mainTarget = mc.getMainRenderTarget();
        int windowWidth = window.getWidth();
        int windowHeight = window.getHeight();
        HitResult hitResult = mc.hitResult;
        Entity crosshairPickEntity = mc.crosshairPickEntity;
        Matrix4fStack modelView = RenderSystem.getModelViewStack();
        RenderSystem.backupProjectionMatrix();
        modelView.pushMatrix();
        CaptureState.begin(pose);
        try {
            ((MinecraftAccessor) mc).mcsb$setMainRenderTarget(target);
            // GameRenderer.getProjectionMatrix takes the aspect ratio from the window (as in vanilla's panorama grab).
            window.setWidth(target.width);
            window.setHeight(target.height);
            target.bindWrite(true);
            gameRenderer.setRenderHand(false);
            gameRenderer.setRenderBlockOutline(false);
            gameRenderer.renderLevel(deltaTracker);
        } finally {
            CaptureState.end();
            gameRenderer.setRenderBlockOutline(true);
            gameRenderer.setRenderHand(true);
            window.setWidth(windowWidth);
            window.setHeight(windowHeight);
            ((MinecraftAccessor) mc).mcsb$setMainRenderTarget(mainTarget);
            ((LevelRendererHooks) mc.levelRenderer).mcsb$refreshVisibleSections();
            mc.hitResult = hitResult;
            mc.crosshairPickEntity = crosshairPickEntity;
            restoreMainCamera(mc, deltaTracker);
            modelView.popMatrix();
            RenderSystem.applyModelViewMatrix();
            RenderSystem.restoreProjectionMatrix();
            mainTarget.bindWrite(true);
        }
    }

    /**
     * The main pass sets the camera up again anyway; doing it here as well keeps the sound listener and anything else
     * reading the main camera correct even on a frame where the main view does not render the level.
     */
    private static void restoreMainCamera(Minecraft mc, DeltaTracker deltaTracker) {
        Entity entity = mc.getCameraEntity() != null ? mc.getCameraEntity() : mc.player;
        if (entity == null || mc.level == null) {
            return;
        }
        mc.gameRenderer.getMainCamera().setup(mc.level, entity, !mc.options.getCameraType().isFirstPerson(),
                mc.options.getCameraType().isMirrored(), deltaTracker.getGameTimeDeltaPartialTick(true));
    }

    /** Centre aspect-ratio crop of {@code src}, scaled into {@code dst} with linear filtering. */
    private static void blitAspectCrop(RenderTarget src, RenderTarget dst) {
        int cropWidth = src.width;
        int cropHeight = (int) Math.round((double) src.width * dst.height / dst.width);
        if (cropHeight > src.height) {
            cropHeight = src.height;
            cropWidth = (int) Math.round((double) src.height * dst.width / dst.height);
        }
        int x = Math.max(0, (src.width - cropWidth) / 2);
        int y = Math.max(0, (src.height - cropHeight) / 2);
        GlStateManager._glBindFramebuffer(GL30.GL_READ_FRAMEBUFFER, src.frameBufferId);
        GlStateManager._glBindFramebuffer(GL30.GL_DRAW_FRAMEBUFFER, dst.frameBufferId);
        GlStateManager._glBlitFrameBuffer(x, y, x + cropWidth, y + cropHeight, 0, 0, dst.width, dst.height,
                GL11.GL_COLOR_BUFFER_BIT, GL11.GL_LINEAR);
    }

    /** Captures a shaded AFTER_LEVEL frame into the active {@link OfflineVideoExporter} session. */
    private static void captureExportFrame(RenderTarget mainTarget, long nowNanos) {
        int w = OfflineVideoExporter.activeWidth();
        int h = OfflineVideoExporter.activeHeight();
        int fps = Math.max(1, OfflineVideoExporter.activeFps());
        if (w <= 0 || h <= 0) {
            return;
        }
        if (exportTarget == null || exportTarget.width != w || exportTarget.height != h || exportFps != fps) {
            disposeExportResources();
            exportTarget = new TextureTarget(w, h, false, Minecraft.ON_OSX);
            exportBuffer = BufferUtils.createByteBuffer(w * h * 4);
            exportPacer = new StreamPacer(fps);
            exportFps = fps;
        }
        if (!exportPacer.tryAcquire(nowNanos)) {
            return;
        }
        FramebufferBinding saved = FramebufferBinding.save();
        try {
            blitAspectCrop(mainTarget, exportTarget);
            GlStateManager._glBindFramebuffer(GL30.GL_READ_FRAMEBUFFER, exportTarget.frameBufferId);
            GlStateManager._pixelStore(GL11.GL_PACK_ALIGNMENT, 4);
            exportBuffer.clear();
            GL11.glReadPixels(0, 0, w, h, GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, exportBuffer);
            byte[] rgba = new byte[w * h * 4];
            exportBuffer.get(rgba);
            OfflineVideoExporter.offerRgbaFrame(rgba);
        } finally {
            saved.restore();
        }
    }

    private static void disposeExportResources() {
        if (exportTarget != null) {
            exportTarget.destroyBuffers();
            exportTarget = null;
        }
        exportBuffer = null;
        exportPacer = null;
        exportFps = 0;
    }

    // ---------------------------------------------------------------- resources

    private static boolean streamWanted() {
        return ClientBridge.STATE.streamSubscribers() > 0 && ClientBridge.server() != null;
    }

    private static void ensureResources(BridgeState.StreamProfile wanted) {
        BridgeState.StreamProfile profile = wanted != null ? wanted : BridgeState.StreamProfile.DEFAULT;
        if (target != null && profile.equals(activeProfile)) {
            return;
        }
        disposeResources();
        target = new TextureTarget(profile.width(), profile.height(), true, Minecraft.ON_OSX);
        readback = new PboReadback(profile.width(), profile.height());
        streamer = new FrameStreamer(profile.width(), profile.height(), profile.qualityFloat(), frame -> {
            BridgeServer server = ClientBridge.server();
            if (server != null) {
                server.broadcastVideo(frame);
            }
        });
        pacer = new StreamPacer(profile.fps());
        activeProfile = profile;
        LOGGER.info("Camera stream configured ({}x{} @ {} fps, q={}%)", profile.width(), profile.height(),
                profile.fps(), profile.quality());
    }

    private static void disposeResources() {
        if (readback != null) {
            readback.close();
            readback = null;
        }
        if (target != null) {
            target.destroyBuffers();
            target = null;
        }
        if (streamer != null) {
            streamer.close();
            streamer = null;
        }
        activeProfile = null;
    }

    private static void releaseWhenUnused(long now) {
        if (target == null) {
            return;
        }
        if (unusedSince < 0) {
            unusedSince = now;
            return;
        }
        if (now - unusedSince < RELEASE_AFTER_NANOS) {
            return;
        }
        disposeResources();
        unusedSince = -1;
        LOGGER.info("Camera stream stopped");
    }

    /** Exact framebuffer bindings to put back, whatever a renderer mod had bound (Iris binds its own). */
    private record FramebufferBinding(int read, int draw) {
        static FramebufferBinding save() {
            return new FramebufferBinding(GL11.glGetInteger(GL30.GL_READ_FRAMEBUFFER_BINDING),
                    GL11.glGetInteger(GL30.GL_DRAW_FRAMEBUFFER_BINDING));
        }

        void restore() {
            GlStateManager._glBindFramebuffer(GL30.GL_READ_FRAMEBUFFER, read);
            GlStateManager._glBindFramebuffer(GL30.GL_DRAW_FRAMEBUFFER, draw);
        }
    }
}
