package com.mcstudio.bridge.client.bbmodel;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.IntBuffer;
import java.util.concurrent.atomic.AtomicBoolean;

import org.lwjgl.stb.STBImage;
import org.lwjgl.system.MemoryStack;
import org.lwjgl.system.MemoryUtil;

/**
 * An RGBA8 image decoded from a PNG with stb_image into native memory, top row first. Uses LWJGL only (no MC, no GL),
 * so it can be decoded on any thread; whoever holds it must {@link #close()} it.
 *
 * <p>Unlike {@code NativeImage.read(byte[])} the PNG is copied to {@code memAlloc} memory, not LWJGL's 64 KiB thread
 * stack, so large textures decode.
 */
public final class DecodedImage implements AutoCloseable {
    private static final byte[] PNG_MAGIC = { (byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n' };

    private final int width;
    private final int height;
    private final ByteBuffer pixels;
    private final AtomicBoolean closed = new AtomicBoolean();

    private DecodedImage(int width, int height, ByteBuffer pixels) {
        this.width = width;
        this.height = height;
        this.pixels = pixels;
    }

    /** @throws IOException if {@code png} is not a readable PNG */
    public static DecodedImage decodePng(byte[] png) throws IOException {
        if (png.length < PNG_MAGIC.length) {
            throw new IOException("not a PNG (" + png.length + " bytes)");
        }
        for (int i = 0; i < PNG_MAGIC.length; i++) {
            if (png[i] != PNG_MAGIC[i]) {
                throw new IOException("not a PNG (bad signature)");
            }
        }
        ByteBuffer source = MemoryUtil.memAlloc(png.length);
        try {
            source.put(png).flip();
            try (MemoryStack stack = MemoryStack.stackPush()) {
                IntBuffer w = stack.mallocInt(1);
                IntBuffer h = stack.mallocInt(1);
                IntBuffer channels = stack.mallocInt(1);
                ByteBuffer pixels = STBImage.stbi_load_from_memory(source, w, h, channels, 4);
                if (pixels == null) {
                    throw new IOException("could not decode PNG: " + STBImage.stbi_failure_reason());
                }
                if (w.get(0) <= 0 || h.get(0) <= 0) {
                    STBImage.stbi_image_free(pixels);
                    throw new IOException("empty PNG");
                }
                return new DecodedImage(w.get(0), h.get(0), pixels);
            }
        } finally {
            MemoryUtil.memFree(source);
        }
    }

    public int width() {
        return width;
    }

    public int height() {
        return height;
    }

    /** Address of the first pixel; rows are {@code width * 4} bytes, no padding. Only valid until {@link #close()}. */
    public long address() {
        if (closed.get()) {
            throw new IllegalStateException("image is closed");
        }
        return MemoryUtil.memAddress(pixels);
    }

    /** Frees the pixels. Idempotent and thread-safe. */
    @Override
    public void close() {
        if (closed.compareAndSet(false, true)) {
            STBImage.stbi_image_free(pixels);
        }
    }
}
