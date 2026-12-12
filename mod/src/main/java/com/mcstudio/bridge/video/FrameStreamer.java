package com.mcstudio.bridge.video;

import java.nio.ByteBuffer;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import com.mcstudio.bridge.protocol.S2CPacket;

/**
 * Hands raw frames from the render thread to one encoder thread, latest-wins.
 * <p>
 * The render thread {@link #acquire() borrows} one of three direct buffers, fills it and {@link #submit submits} it.
 * Only one frame waits for the encoder: a newer submit replaces (and recycles) the waiting one. Neither call ever
 * blocks; when all buffers are busy {@code acquire} returns null and the caller skips that frame. Memory is fixed at
 * three frames whatever the encoder speed.
 */
public final class FrameStreamer implements AutoCloseable {
    private static final Logger LOGGER = LoggerFactory.getLogger("MC-Studio Bridge");
    private static final int BUFFERS = 3; // being filled + waiting + being encoded

    private record Pending(ByteBuffer buffer, int mode) {
    }

    private final int width;
    private final int height;
    private final float quality;
    private final Consumer<S2CPacket.VideoFrame> sink;
    private final ArrayBlockingQueue<ByteBuffer> pool = new ArrayBlockingQueue<>(BUFFERS);
    private final AtomicReference<Pending> pending = new AtomicReference<>();
    private final ExecutorService executor;
    private final AtomicLong frameId = new AtomicLong();
    private final AtomicLong dropped = new AtomicLong();
    private volatile long lastEncodeNanos;
    /** Created on the encoder thread and only used there. */
    private JpegFrameEncoder encoder;

    public FrameStreamer(int width, int height, float quality, Consumer<S2CPacket.VideoFrame> sink) {
        this.width = width;
        this.height = height;
        this.quality = quality;
        this.sink = sink;
        for (int i = 0; i < BUFFERS; i++) {
            pool.add(ByteBuffer.allocateDirect(JpegFrameEncoder.frameBytes(width, height)));
        }
        this.executor = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "mcsb-cam-encoder");
            t.setDaemon(true);
            t.setPriority(Thread.NORM_PRIORITY - 1); // the game's render and server threads come first
            return t;
        });
    }

    public int width() {
        return width;
    }

    public int height() {
        return height;
    }

    /** @return a cleared buffer of {@code width * height * 4} bytes to fill, or null if every buffer is busy (drop the frame) */
    public ByteBuffer acquire() {
        ByteBuffer buffer = pool.poll();
        if (buffer == null) {
            dropped.incrementAndGet();
            return null;
        }
        buffer.clear();
        return buffer;
    }

    /** Gives back a buffer from {@link #acquire()} that will not be submitted. */
    public void release(ByteBuffer buffer) {
        pool.offer(buffer);
    }

    /** Queues a filled buffer (RGBA, bottom-up rows) for encoding; replaces a frame that is still waiting. */
    public void submit(ByteBuffer buffer, int mode) {
        Pending previous = pending.getAndSet(new Pending(buffer, mode));
        if (previous != null) {
            release(previous.buffer());
            dropped.incrementAndGet();
            return; // the drain task already scheduled for `previous` will pick this one up
        }
        try {
            executor.execute(this::drain);
        } catch (RejectedExecutionException e) {
            Pending mine = pending.getAndSet(null);
            if (mine != null) {
                release(mine.buffer());
            }
        }
    }

    private void drain() {
        Pending job = pending.getAndSet(null);
        if (job == null) {
            return;
        }
        try {
            if (encoder == null) {
                encoder = new JpegFrameEncoder(width, height, quality);
            }
            long start = System.nanoTime();
            byte[] jpeg = encoder.encode(job.buffer());
            lastEncodeNanos = System.nanoTime() - start;
            long id = frameId.incrementAndGet() & 0xFFFF_FFFFL;
            sink.accept(new S2CPacket.VideoFrame(id, width, height, job.mode(), jpeg));
        } catch (RuntimeException e) {
            LOGGER.warn("Camera frame encoding failed", e);
        } finally {
            release(job.buffer());
        }
    }

    /** Frames skipped because the encoder was busy (render side) or superseded while waiting. */
    public long droppedFrames() {
        return dropped.get();
    }

    public long lastEncodeMicros() {
        return lastEncodeNanos / 1000;
    }

    @Override
    public void close() {
        try {
            executor.execute(() -> {
                if (encoder != null) {
                    encoder.close();
                }
            });
        } catch (RejectedExecutionException e) {
            return; // already closed
        }
        executor.shutdown();
    }
}
