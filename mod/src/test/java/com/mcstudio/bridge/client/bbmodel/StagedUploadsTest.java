package com.mcstudio.bridge.client.bbmodel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;

import org.junit.jupiter.api.Test;

class StagedUploadsTest {
    private static final long MS = 1_000_000;

    /** Each step advances the fake clock by 1 ms. */
    private final AtomicLong clock = new AtomicLong();
    private final List<String> log = new ArrayList<>();

    /** Item "a3" uploads in 3 steps; a plain "a" in one. "x..." fails on its first step. */
    private StagedUploads.Job<String> start(int index, String item) {
        int total = item.length() > 1 && Character.isDigit(item.charAt(1)) ? item.charAt(1) - '0' : 1;
        String name = item.substring(0, 1);
        log.add("start " + name);
        return new StagedUploads.Job<>() {
            int done;

            @Override
            public boolean step() {
                clock.addAndGet(MS);
                log.add(name + ++done);
                return done == total || name.equals("x");
            }

            @Override
            public String finish() {
                log.add("finish " + name);
                return name.equals("x") ? null : name.toUpperCase() + index;
            }

            @Override
            public void abort() {
                log.add("abort " + name);
            }
        };
    }

    private int frame(StagedUploads<String, String> staged, long budget) {
        return staged.uploadSome(this::start, clock::get, clock.get() + budget, true);
    }

    @Test
    void wholeItemsStopAtTheDeadlineAndResumeNextFrame() {
        StagedUploads<String, String> staged = new StagedUploads<>(List.of("a", "b", "c", "d", "e"));

        assertEquals(2, frame(staged, 2 * MS));
        assertFalse(staged.isDone());
        assertEquals(2, frame(staged, 2 * MS));
        assertEquals(1, frame(staged, 2 * MS));
        assertTrue(staged.isDone());
        assertEquals(List.of("A0", "B1", "C2", "D3", "E4"), staged.results());
        assertEquals(0, frame(staged, 2 * MS));
    }

    @Test
    void aLargeItemIsSpreadOverSeveralFramesStepByStep() {
        StagedUploads<String, String> staged = new StagedUploads<>(List.of("a5", "b"));

        assertEquals(2, frame(staged, 2 * MS));
        assertEquals(List.of("start a", "a1", "a2"), log);
        assertEquals(2, frame(staged, 2 * MS));
        assertEquals(2, frame(staged, 2 * MS)); // a5 finishes, b starts and finishes
        assertTrue(staged.isDone());
        assertEquals(List.of("start a", "a1", "a2", "a3", "a4", "a5", "finish a", "start b", "b1", "finish b"), log);
        assertEquals(List.of("A0", "B1"), staged.results());
    }

    @Test
    void atLeastOneStepHappensEvenWithNoBudgetLeft() {
        StagedUploads<String, String> staged = new StagedUploads<>(List.of("a3"));
        long past = clock.get() - 1;

        assertEquals(0, staged.uploadSome(this::start, clock::get, past, false));
        assertEquals(1, staged.uploadSome(this::start, clock::get, past, true));
        assertEquals(List.of("start a", "a1"), log);
    }

    @Test
    void unusableItemsCostNoBudgetAndYieldNullResults() {
        StagedUploads<String, String> staged = new StagedUploads<>(Arrays.asList(null, "a", null, null));

        // out of budget, but the nulls around the single forced step are free
        assertEquals(1, staged.uploadSome(this::start, clock::get, clock.get() - 1, true));
        assertTrue(staged.isDone());
        assertEquals(Arrays.asList(null, "A1", null, null), staged.results());

        StagedUploads<String, String> allNull = new StagedUploads<>(Arrays.asList(null, null));
        assertEquals(0, allNull.uploadSome(this::start, clock::get, clock.get() - 1, false));
        assertTrue(allNull.isDone());
        assertEquals(Arrays.asList(null, null), allNull.results());
        assertTrue(new StagedUploads<String, String>(List.of()).isDone());
    }

    @Test
    void failedOrRefusedItemsGiveNullResultsAndTheRestContinues() {
        StagedUploads<String, String> staged = new StagedUploads<>(List.of("x3", "skip", "b"));
        StagedUploads.Uploader<String, String> uploader = (i, item) -> item.equals("skip") ? null : start(i, item);

        staged.uploadSome(uploader, clock::get, Long.MAX_VALUE, true);
        assertTrue(staged.isDone());
        assertEquals(Arrays.asList(null, null, "B2"), staged.results());
    }

    @Test
    void cancelAbortsTheJobInProgressAndHandsBackEverythingElse() {
        StagedUploads<String, String> staged = new StagedUploads<>(Arrays.asList("a", null, "b3", "c", null));
        frame(staged, 2 * MS); // a (1 step), b3 step 1

        List<String> freedItems = new ArrayList<>();
        List<String> freedResults = new ArrayList<>();
        staged.cancel(freedItems::add, freedResults::add);
        staged.cancel(freedItems::add, freedResults::add); // idempotent

        assertEquals(List.of("c"), freedItems);
        assertEquals(List.of("A0"), freedResults);
        assertEquals(List.of("start a", "a1", "finish a", "start b", "b1", "abort b"), log);
        assertTrue(staged.isDone());
        assertEquals(0, staged.uploadSome(this::start, clock::get, Long.MAX_VALUE, true));
        assertThrows(IllegalStateException.class, staged::results);
    }

    @Test
    void resultsAreUnavailableUntilEveryItemIsUp() {
        StagedUploads<String, String> staged = new StagedUploads<>(List.of("a2"));
        frame(staged, 0);
        assertThrows(IllegalStateException.class, staged::results);
    }

    @Test
    void rowBandsCoverEveryRowOnceWithinThePixelLimit() {
        RowBands big = new RowBands(4096, 4096, 256 * 1024);
        assertEquals(64, big.rowsPerBand());
        int bands = 0;
        int expectedRow = 0;
        while (!big.isDone()) {
            assertEquals(expectedRow, big.row());
            expectedRow += big.take();
            bands++;
        }
        assertEquals(4096, expectedRow);
        assertEquals(64, bands);
        assertEquals(0, big.take());

        RowBands uneven = new RowBands(1000, 10, 3000); // 3 rows per band: 3, 3, 3, 1
        assertEquals(List.of(3, 3, 3, 1), List.of(uneven.take(), uneven.take(), uneven.take(), uneven.take()));
        assertTrue(uneven.isDone());

        RowBands small = new RowBands(64, 64, 256 * 1024); // whole image in one band
        assertEquals(64, small.take());
        assertTrue(small.isDone());

        RowBands wide = new RowBands(1_000_000, 3, 256 * 1024); // wider than the limit: still one row per band
        assertEquals(1, wide.rowsPerBand());

        assertThrows(IllegalArgumentException.class, () -> new RowBands(0, 4, 1024));
    }
}
