package com.mcstudio.bridge.video;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class StreamPacerTest {
    /** Frames captured during one second of a game running at {@code gameFps}. */
    private static int capturedPerSecond(int gameFps) {
        StreamPacer pacer = new StreamPacer(24);
        int captured = 0;
        for (int i = 0; i < gameFps * 3; i++) {
            long now = (long) (i * 1e9 / gameFps);
            if (pacer.tryAcquire(now) && now >= 1_000_000_000L && now < 2_000_000_000L) {
                captured++;
            }
        }
        return captured;
    }

    @Test
    void capsAtTheStreamRateWhateverTheGameFps() {
        for (int fps : new int[] {48, 60, 75, 120, 144, 240}) {
            int n = capturedPerSecond(fps);
            assertTrue(n >= 23 && n <= 24, fps + " fps game captured " + n);
        }
    }

    @Test
    void followsAGameSlowerThanTheStream() {
        assertEquals(20, capturedPerSecond(20));
    }

    @Test
    void doesNotBurstAfterAStall() {
        StreamPacer pacer = new StreamPacer(24);
        assertTrue(pacer.tryAcquire(0));
        assertTrue(pacer.tryAcquire(2_000_000_000L)); // two-second hitch
        // the next slot is one interval later, not a backlog of 48 frames
        assertTrue(!pacer.tryAcquire(2_010_000_000L));
        assertTrue(pacer.tryAcquire(2_042_000_000L));
    }
}
