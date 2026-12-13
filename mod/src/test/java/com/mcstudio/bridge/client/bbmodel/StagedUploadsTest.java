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
    /** Each upload advances the fake clock by 1 ms. */
    private final AtomicLong clock = new AtomicLong();
    private final List<String> uploaded = new ArrayList<>();

    private String upload(int index, String item) {
        clock.addAndGet(1_000_000);
        uploaded.add(item);
        return item.toUpperCase() + index;
    }

    @Test
    void uploadsStopAtTheDeadlineAndResumeNextFrame() {
        StagedUploads<String, String> staged = new StagedUploads<>(List.of("a", "b", "c", "d", "e"));

        assertEquals(2, staged.uploadSome(this::upload, clock::get, clock.get() + 2_000_000, true));
        assertFalse(staged.isDone());
        assertEquals(List.of("a", "b"), uploaded);

        assertEquals(2, staged.uploadSome(this::upload, clock::get, clock.get() + 2_000_000, true));
        assertEquals(1, staged.uploadSome(this::upload, clock::get, clock.get() + 2_000_000, true));
        assertTrue(staged.isDone());
        assertEquals(List.of("A0", "B1", "C2", "D3", "E4"), staged.results());
        assertEquals(0, staged.uploadSome(this::upload, clock::get, clock.get() + 2_000_000, true));
    }

    @Test
    void atLeastOneUploadHappensEvenWithNoBudgetLeft() {
        StagedUploads<String, String> staged = new StagedUploads<>(List.of("a", "b"));
        long past = clock.get() - 1;

        assertEquals(0, staged.uploadSome(this::upload, clock::get, past, false));
        assertEquals(1, staged.uploadSome(this::upload, clock::get, past, true));
        assertEquals(List.of("a"), uploaded);
    }

    @Test
    void unusableItemsCostNoBudgetAndYieldNullResults() {
        StagedUploads<String, String> staged = new StagedUploads<>(Arrays.asList(null, "a", null, null));

        // out of budget, but the nulls around the single forced upload are free
        assertEquals(1, staged.uploadSome(this::upload, clock::get, clock.get() - 1, true));
        assertTrue(staged.isDone());
        assertEquals(Arrays.asList(null, "A1", null, null), staged.results());

        StagedUploads<String, String> allNull = new StagedUploads<>(Arrays.asList(null, null));
        assertEquals(0, allNull.uploadSome(this::upload, clock::get, clock.get() - 1, false));
        assertTrue(allNull.isDone());
        assertEquals(Arrays.asList(null, null), allNull.results());
        assertTrue(new StagedUploads<String, String>(List.of()).isDone());
    }

    @Test
    void cancelHandsBackEverythingThatNeedsFreeing() {
        StagedUploads<String, String> staged = new StagedUploads<>(Arrays.asList("a", null, "b", "c", null));
        staged.uploadSome(this::upload, clock::get, clock.get() + 2_000_000, true); // a, (null), b

        List<String> freedItems = new ArrayList<>();
        List<String> freedResults = new ArrayList<>();
        staged.cancel(freedItems::add, freedResults::add);
        staged.cancel(freedItems::add, freedResults::add); // idempotent

        assertEquals(List.of("c"), freedItems);
        assertEquals(List.of("A0", "B2"), freedResults);
        assertTrue(staged.isDone());
        assertEquals(0, staged.uploadSome(this::upload, clock::get, Long.MAX_VALUE, true));
        assertEquals(List.of("a", "b"), uploaded);
        assertThrows(IllegalStateException.class, staged::results);
    }

    @Test
    void resultsAreUnavailableUntilEveryItemIsUp() {
        StagedUploads<String, String> staged = new StagedUploads<>(List.of("a", "b"));
        staged.uploadSome(this::upload, clock::get, clock.get() - 1, true);
        assertThrows(IllegalStateException.class, staged::results);
    }
}
