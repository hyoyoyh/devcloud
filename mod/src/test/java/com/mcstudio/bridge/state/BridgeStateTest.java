package com.mcstudio.bridge.state;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class BridgeStateTest {
    @Test
    void onlyNewerSeqsCountAsApplied() {
        BridgeState state = new BridgeState();
        state.markApplied(3);
        state.rollRates();
        // Two posed entities rendered alternately: one holds a stale seq 3, the other streams 10, 11, ...
        for (long seq = 10; seq < 70; seq++) {
            state.markApplied(3);
            state.markApplied(seq);
            state.markApplied(3);
        }
        state.rollRates();
        assertEquals(60, state.applyHz());
        assertEquals(69, state.lastAppliedSeq());
    }

    @Test
    void seqWrapStillCountsAsNewer() {
        assertTrue(BridgeState.isNewer(1, 0xFFFF_FFFFL));
        assertFalse(BridgeState.isNewer(0xFFFF_FFFFL, 1));
        assertFalse(BridgeState.isNewer(5, 5));
    }
}
