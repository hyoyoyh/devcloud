package com.mcstudio.bridge.client.camera;

import org.joml.Matrix4fStack;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL30;
import org.slf4j.Logger;

import com.mcstudio.bridge.McStudioBridge;
import com.mcstudio.bridge.client.ClientBridge;
import com.mcstudio.bridge.mixin.MinecraftAccessor;
import com.mcstudio.bridge.net.BridgeServer;
import com.mcstudio.bridge.protocol.CameraPose;
import com.mcstudio.bridge.protocol.Protocol;
import com.mcstudio.bridge.video.FrameStreamer;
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

    private static final StreamPacer PACER = new StreamPacer(Protocol.VIDEO_FPS);
    private static TextureTarget target;
    private static PboReadback readback;
    private static FrameStreamer streamer;
    private static long unusedSince = -1;
    /** Mode chosen at the start of the current frame. */
    private static int frameMode = Protocol.VIDEO_MODE_MIRROR;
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
        ensureResources();
        CameraPose pose = ClientBridge.STATE.virtualCamera();
        frameMode = chooseMode(pose);
        if (frameMode != Protocol.VIDEO_MODE_WORLD || !readback.hasFreeSlot() || !PACER.tryAcquire(now)) {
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
        if (event.getStage() != RenderLevelStageEvent.Stage.AFTER_LEVEL || CaptureState.active() || target == null
                || frameMode == Protocol.VIDEO_MODE_WORLD || !streamWanted()) {
            return;
        }
        if (!readback.hasFreeSlot() || !PACER.tryAcquire(System.nanoTime())) {
            return;
        }
        FramebufferBinding saved = FramebufferBinding.save();
        try {
            mirrorMainView(Minecraft.getInstance().getMainRenderTarget());
            readback.start(target, frameMode);
        } finally {
            saved.restore();
        }
    }

    @SubscribeEvent
    public static void onFramePost(RenderFrameEvent.Post event) {
        if (readback != null) {
            readback.poll(streamer);
        }
    }

    /** Main view: remember the FOV for F9. Virtual pass: use the dashboard's FOV instead of the player's. */
    @SubscribeEvent(priority = EventPriority.LOWEST)
    public static void onComputeFov(ViewportEvent.ComputeFov event) {
        if (!event.usedConfiguredFov()) {
            return; // the hand pass uses a fixed 70°
        }
        CameraPose pose = CaptureState.pose();
        if (pose != null) {
            event.setFOV(pose.fov());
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

    /** Centre 16:9 crop of the main view, scaled into the stream target with linear filtering. */
    private static void mirrorMainView(RenderTarget main) {
        int cropWidth = main.width;
        int cropHeight = main.width * 9 / 16;
        if (cropHeight > main.height) {
            cropHeight = main.height;
            cropWidth = main.height * 16 / 9;
        }
        int x = (main.width - cropWidth) / 2;
        int y = (main.height - cropHeight) / 2;
        GlStateManager._glBindFramebuffer(GL30.GL_READ_FRAMEBUFFER, main.frameBufferId);
        GlStateManager._glBindFramebuffer(GL30.GL_DRAW_FRAMEBUFFER, target.frameBufferId);
        GlStateManager._glBlitFrameBuffer(x, y, x + cropWidth, y + cropHeight, 0, 0, target.width, target.height,
                GL11.GL_COLOR_BUFFER_BIT, GL11.GL_LINEAR);
    }

    // ---------------------------------------------------------------- resources

    private static boolean streamWanted() {
        return ClientBridge.STATE.streamSubscribers() > 0 && ClientBridge.server() != null;
    }

    private static void ensureResources() {
        if (target != null) {
            return;
        }
        target = new TextureTarget(Protocol.VIDEO_WIDTH, Protocol.VIDEO_HEIGHT, true, Minecraft.ON_OSX);
        readback = new PboReadback(Protocol.VIDEO_WIDTH, Protocol.VIDEO_HEIGHT);
        streamer = new FrameStreamer(Protocol.VIDEO_WIDTH, Protocol.VIDEO_HEIGHT, Protocol.VIDEO_JPEG_QUALITY, frame -> {
            BridgeServer server = ClientBridge.server();
            if (server != null) {
                server.broadcastVideo(frame);
            }
        });
        PACER.reset();
        LOGGER.info("Camera stream started ({}x{} @ {} fps)", Protocol.VIDEO_WIDTH, Protocol.VIDEO_HEIGHT, Protocol.VIDEO_FPS);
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
        readback.close();
        target.destroyBuffers();
        streamer.close();
        readback = null;
        target = null;
        streamer = null;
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
