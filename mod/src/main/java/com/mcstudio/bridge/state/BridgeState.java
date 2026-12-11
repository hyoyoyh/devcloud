package com.mcstudio.bridge.state;

import java.util.concurrent.atomic.AtomicReference;

import com.mcstudio.bridge.protocol.C2SPacket;

/**
 * Hand-off point between the Netty I/O threads and the game threads.
 * <p>
 * Only the most recent rotation is kept (latest-wins): if the game renders slower than packets arrive,
 * stale values are simply overwritten instead of queueing up and adding latency.
 */
public final class BridgeState {
    private final AtomicReference<C2SPacket.SetHeadRot> latestRotation = new AtomicReference<>();
    private final RateCounter rxRate = new RateCounter();
    private final RateCounter applyRate = new RateCounter();
    private volatile long lastAppliedSeq = -1;
    private volatile boolean targetFound;

    // ---------------------------------------------------------------- Netty side

    public void submitRotation(C2SPacket.SetHeadRot rotation) {
        latestRotation.set(rotation);
        rxRate.increment();
    }

    /** Called once per second by the server scheduler. */
    public void rollRates() {
        rxRate.roll();
        applyRate.roll();
    }

    // ---------------------------------------------------------------- game side

    /** @return the newest rotation received, or {@code null} if none has arrived yet. */
    public C2SPacket.SetHeadRot latestRotation() {
        return latestRotation.get();
    }

    /** Records that {@code seq} reached the game. Counts toward applyHz only the first time a seq is seen. */
    public boolean markApplied(long seq) {
        if (seq == lastAppliedSeq) {
            return false;
        }
        lastAppliedSeq = seq;
        applyRate.increment();
        return true;
    }

    public void setTargetFound(boolean targetFound) {
        this.targetFound = targetFound;
    }

    // ---------------------------------------------------------------- stats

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
}
