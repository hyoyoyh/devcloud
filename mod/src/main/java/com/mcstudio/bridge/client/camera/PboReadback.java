package com.mcstudio.bridge.client.camera;

import java.nio.ByteBuffer;

import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL15;
import org.lwjgl.opengl.GL21;
import org.lwjgl.opengl.GL30;
import org.lwjgl.opengl.GL32;

import com.mcstudio.bridge.video.FrameStreamer;
import com.mojang.blaze3d.pipeline.RenderTarget;
import com.mojang.blaze3d.platform.GlStateManager;

/**
 * Asynchronous GPU → CPU readback through a ring of pixel pack buffers. {@link #start} only queues the copy
 * ({@code glReadPixels} into a PBO returns immediately) and drops a fence; {@link #poll} maps a PBO only once its fence
 * has signalled, checked with a zero timeout. The render thread therefore never waits for the GPU.
 * Render thread only. Leaves the pixel pack buffer binding at 0 (Minecraft never uses PBOs).
 */
final class PboReadback implements AutoCloseable {
    private static final int SLOTS = 2;

    private final int width;
    private final int height;
    private final int[] pbo = new int[SLOTS];
    private final long[] fence = new long[SLOTS];
    private final int[] mode = new int[SLOTS];
    /** Slot of the oldest copy in flight; copies complete in submission order. */
    private int oldest;
    private int inFlight;

    PboReadback(int width, int height) {
        this.width = width;
        this.height = height;
        for (int i = 0; i < SLOTS; i++) {
            pbo[i] = GL15.glGenBuffers();
            GL15.glBindBuffer(GL21.GL_PIXEL_PACK_BUFFER, pbo[i]);
            GL15.glBufferData(GL21.GL_PIXEL_PACK_BUFFER, (long) width * height * 4, GL15.GL_STREAM_READ);
        }
        GL15.glBindBuffer(GL21.GL_PIXEL_PACK_BUFFER, 0);
    }

    boolean hasFreeSlot() {
        return inFlight < SLOTS;
    }

    /**
     * Queues a copy of {@code source}'s color attachment. Binds {@code source} as the READ framebuffer; the caller
     * restores the framebuffer binding.
     */
    boolean start(RenderTarget source, int frameMode) {
        if (!hasFreeSlot()) {
            return false;
        }
        int slot = (oldest + inFlight) % SLOTS;
        GlStateManager._glBindFramebuffer(GL30.GL_READ_FRAMEBUFFER, source.frameBufferId);
        GlStateManager._pixelStore(GL11.GL_PACK_ALIGNMENT, 4);
        GL15.glBindBuffer(GL21.GL_PIXEL_PACK_BUFFER, pbo[slot]);
        GL11.glReadPixels(0, 0, width, height, GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, 0L);
        GL15.glBindBuffer(GL21.GL_PIXEL_PACK_BUFFER, 0);
        fence[slot] = GL32.glFenceSync(GL32.GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
        mode[slot] = frameMode;
        inFlight++;
        return true;
    }

    /** Hands every finished copy to the streamer (or drops it if the streamer has no free buffer). Never blocks. */
    void poll(FrameStreamer streamer) {
        while (inFlight > 0) {
            int slot = oldest;
            int status = GL32.glClientWaitSync(fence[slot], 0, 0L);
            if (status == GL32.GL_TIMEOUT_EXPIRED) {
                return; // still copying; later copies cannot be done before this one
            }
            if (status != GL32.GL_WAIT_FAILED) {
                ByteBuffer target = streamer.acquire();
                if (target != null) {
                    if (copyOut(slot, target)) {
                        streamer.submit(target, mode[slot]);
                    } else {
                        streamer.release(target);
                    }
                }
            }
            GL32.glDeleteSync(fence[slot]);
            fence[slot] = 0;
            oldest = (oldest + 1) % SLOTS;
            inFlight--;
        }
    }

    private boolean copyOut(int slot, ByteBuffer target) {
        GL15.glBindBuffer(GL21.GL_PIXEL_PACK_BUFFER, pbo[slot]);
        try {
            ByteBuffer mapped = GL15.glMapBuffer(GL21.GL_PIXEL_PACK_BUFFER, GL15.GL_READ_ONLY, (long) width * height * 4, null);
            if (mapped == null) {
                return false;
            }
            target.put(mapped);
            target.flip();
            GL15.glUnmapBuffer(GL21.GL_PIXEL_PACK_BUFFER);
            return true;
        } finally {
            GL15.glBindBuffer(GL21.GL_PIXEL_PACK_BUFFER, 0);
        }
    }

    @Override
    public void close() {
        for (int i = 0; i < SLOTS; i++) {
            if (fence[i] != 0) {
                GL32.glDeleteSync(fence[i]);
                fence[i] = 0;
            }
            GL15.glDeleteBuffers(pbo[i]);
        }
        inFlight = 0;
    }
}
