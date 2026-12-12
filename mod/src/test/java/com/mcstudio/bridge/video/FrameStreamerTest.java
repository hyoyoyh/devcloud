package com.mcstudio.bridge.video;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.ByteBuffer;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;

import com.mcstudio.bridge.protocol.S2CPacket;

class FrameStreamerTest {
    private static final int W = 64;
    private static final int H = 36;

    @Test
    void encodesSubmittedFramesOnItsOwnThread() throws Exception {
        List<S2CPacket.VideoFrame> frames = new CopyOnWriteArrayList<>();
        List<String> threads = new CopyOnWriteArrayList<>();
        CountDownLatch done = new CountDownLatch(1);
        try (FrameStreamer streamer = new FrameStreamer(W, H, 0.75f, f -> {
            frames.add(f);
            threads.add(Thread.currentThread().getName());
            done.countDown();
        })) {
            ByteBuffer buf = streamer.acquire();
            assertNotNull(buf);
            assertEquals(W * H * 4, buf.capacity());
            streamer.submit(buf, 2);
            assertTrue(done.await(5, TimeUnit.SECONDS));
        }
        assertEquals(1, frames.size());
        assertEquals(1, frames.get(0).frameId());
        assertEquals(2, frames.get(0).mode());
        assertEquals(W, frames.get(0).width());
        assertEquals("mcsb-cam-encoder", threads.get(0));
    }

    @Test
    void latestWinsWhileTheEncoderIsBusyAndMemoryStaysBounded() throws Exception {
        List<Integer> modes = new CopyOnWriteArrayList<>();
        CountDownLatch firstInSink = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch two = new CountDownLatch(2);
        try (FrameStreamer streamer = new FrameStreamer(W, H, 0.75f, f -> {
            modes.add(f.mode());
            firstInSink.countDown();
            try {
                release.await(5, TimeUnit.SECONDS); // simulate a slow encoder/socket
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            two.countDown();
        })) {
            streamer.submit(streamer.acquire(), 0); // frame A: being "encoded" (blocked in the sink)
            assertTrue(firstInSink.await(5, TimeUnit.SECONDS));
            streamer.submit(streamer.acquire(), 1); // frame B: waiting
            ByteBuffer third = streamer.acquire(); // the last free buffer
            assertNotNull(third);
            assertNull(streamer.acquire(), "all three buffers are busy: the render thread must drop, not allocate");
            streamer.submit(third, 2); // frame C replaces the waiting B, whose buffer goes back to the pool
            assertNotNull(streamer.acquire());
            release.countDown();
            assertTrue(two.await(5, TimeUnit.SECONDS));
            assertTrue(streamer.droppedFrames() >= 2); // the refused acquire + superseded B
        }
        assertEquals(List.of(0, 2), modes);
    }
}
