package com.mcstudio.bridge.state;

import java.util.concurrent.atomic.AtomicInteger;

import com.mcstudio.bridge.protocol.CameraPose;
import com.mcstudio.bridge.protocol.S2CPacket;

/**
 * State shared by the Netty threads and the game threads: statistics (Netty writes rx, the render thread writes apply),
 * the selected entity (client tick writes), and the virtual camera (Netty writes, the render thread reads).
 * Every field is a volatile reference to an immutable value or an atomic counter.
 */
public final class BridgeState {
    private final RateCounter rxRate = new RateCounter();
    private final RateCounter applyRate = new RateCounter();
    private volatile long lastAppliedSeq = -1;
    private volatile boolean targetFound;
    private volatile String targetDesc = "";
    private volatile S2CPacket.Anchor anchor;
    private volatile CameraPose virtualCamera;
    private final AtomicInteger streamSubscribers = new AtomicInteger();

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

    /** A new dashboard session starts its seq at 1 again; the next applied seq is accepted whatever its value. */
    public void resetAppliedSeq() {
        lastAppliedSeq = -1;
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

    /** World position and body yaw of the selected entity; null when it is not loaded. */
    public void setAnchor(S2CPacket.Anchor anchor) {
        this.anchor = anchor;
    }

    public S2CPacket.Anchor anchor() {
        return anchor;
    }

    /** Pose sampled by the dashboard; null = virtual camera off (the stream mirrors the main view). */
    public void setVirtualCamera(CameraPose pose) {
        this.virtualCamera = pose;
    }

    public CameraPose virtualCamera() {
        return virtualCamera;
    }

    /** Connections that asked for VIDEO_FRAME packets; the game captures nothing while this is 0. */
    public void addStreamSubscriber(int delta) {
        streamSubscribers.addAndGet(delta);
    }

    public int streamSubscribers() {
        return streamSubscribers.get();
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
