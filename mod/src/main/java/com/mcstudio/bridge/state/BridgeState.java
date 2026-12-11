package com.mcstudio.bridge.state;

/** Bridge statistics shared by the Netty threads (writers of rx) and the render thread (writer of apply). */
public final class BridgeState {
    private final RateCounter rxRate = new RateCounter();
    private final RateCounter applyRate = new RateCounter();
    private volatile long lastAppliedSeq = -1;
    private volatile boolean targetFound;
    private volatile String targetDesc = "";

    /** A pose packet arrived from the dashboard. */
    public void recordReceived() {
        rxRate.increment();
    }

    /** Called once per second by the server scheduler. */
    public void rollRates() {
        rxRate.roll();
        applyRate.roll();
    }

    /**
     * Records that {@code seq} reached the screen. Only seqs newer than the last one count toward applyHz, so
     * several posed entities on screen (each holding an older seq) are not counted again every frame.
     * Called from the render thread only.
     */
    public boolean markApplied(long seq) {
        if (lastAppliedSeq >= 0 && !isNewer(seq, lastAppliedSeq)) {
            return false;
        }
        lastAppliedSeq = seq;
        applyRate.increment();
        return true;
    }

    /** uint32 serial-number comparison (RFC 1982), so the wrap from 2^32-1 to 1 still counts as newer. */
    static boolean isNewer(long seq, long than) {
        long diff = (seq - than) & 0xFFFF_FFFFL;
        return diff != 0 && diff < 0x8000_0000L;
    }

    public void setTarget(boolean found, String description) {
        this.targetFound = found;
        this.targetDesc = description;
    }

    public long lastAppliedSeq() {
        return lastAppliedSeq;
    }

    public int rxHz() {
        return rxRate.perSecond();
    }

    public int applyHz() {
        return applyRate.perSecond();
    }

    public boolean targetFound() {
        return targetFound;
    }

    public String targetDesc() {
        return targetDesc;
    }
}
