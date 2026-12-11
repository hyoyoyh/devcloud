package com.mcstudio.bridge.state;

import java.util.concurrent.atomic.AtomicInteger;

/** Counts events per second. {@link #roll()} must be called once per second. */
public final class RateCounter {
    private final AtomicInteger current = new AtomicInteger();
    private volatile int lastSecond;

    public void increment() {
        current.incrementAndGet();
    }

    public void roll() {
        lastSecond = current.getAndSet(0);
    }

    public int perSecond() {
        return lastSecond;
    }
}
