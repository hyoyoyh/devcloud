package com.mcstudio.bridge.video;

/**
 * Fixed-step frame pacing (e.g. 24 fps) for a loop that runs at the game's frame rate. Never bursts to catch up:
 * after a stall the schedule restarts from "now". Not thread-safe (render thread only).
 */
public final class StreamPacer {
    /** A frame up to this early still counts, so 48/72/144 fps games do not skip every other slot through jitter. */
    private static final long TOLERANCE_NANOS = 2_000_000L;

    private final long intervalNanos;
    private boolean started;
    private long nextDue;

    public StreamPacer(int fps) {
        if (fps <= 0) {
            throw new IllegalArgumentException("fps must be positive: " + fps);
        }
        this.intervalNanos = 1_000_000_000L / fps;
    }

    /** @return true if a frame should be captured at {@code nowNanos}; consumes the slot */
    public boolean tryAcquire(long nowNanos) {
        if (started && nowNanos - nextDue < -TOLERANCE_NANOS) {
            return false;
        }
        boolean onSchedule = started && nowNanos - nextDue < intervalNanos;
        nextDue = onSchedule ? nextDue + intervalNanos : nowNanos + intervalNanos;
        started = true;
        return true;
    }

    /** Next frame is due immediately (e.g. after the stream was switched off and on). */
    public void reset() {
        started = false;
    }
}
