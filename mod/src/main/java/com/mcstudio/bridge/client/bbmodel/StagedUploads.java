package com.mcstudio.bridge.client.bbmodel;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

/**
 * Turns a list of prepared items (decoded images) into results (registered textures) a few at a time, so a model with
 * many large textures spreads its GPU uploads over several frames instead of stalling one. MC-independent: the caller
 * supplies the uploader and the clock.
 *
 * <p>{@code null} items stand for unusable textures: they produce a {@code null} result and cost no budget. Not
 * thread-safe; the owner (the render thread) drives it.
 */
public final class StagedUploads<I, T> {
    /** Uploads one item; ownership of {@code item} passes to the uploader. May return {@code null} on failure. */
    @FunctionalInterface
    public interface Uploader<I, T> {
        T upload(int index, I item);
    }

    private final List<I> items;
    private final List<T> results;
    private int next;
    private boolean cancelled;

    public StagedUploads(List<I> items) {
        this.items = new ArrayList<>(items);
        this.results = new ArrayList<>(items.size());
    }

    /**
     * Uploads items in order until all are done or {@code clock} reaches {@code deadline}.
     *
     * @param atLeastOne upload one non-null item even if the deadline has already passed, so progress is guaranteed
     * @return how many non-null items were uploaded
     */
    public int uploadSome(Uploader<I, T> uploader, LongSupplier clock, long deadline, boolean atLeastOne) {
        int uploaded = 0;
        while (!cancelled && next < items.size()) {
            I item = items.get(next);
            if (item != null && !(atLeastOne && uploaded == 0) && clock.getAsLong() - deadline >= 0) {
                break;
            }
            items.set(next, null); // owned by the uploader (or nobody) from here on
            results.add(item == null ? null : uploader.upload(next, item));
            next++;
            if (item != null) {
                uploaded++;
            }
        }
        return uploaded;
    }

    public boolean isDone() {
        return cancelled || next == items.size();
    }

    /** @return one result per item, {@code null} for unusable ones; only valid once {@link #isDone()} and not cancelled */
    public List<T> results() {
        if (cancelled || next != items.size()) {
            throw new IllegalStateException("uploads are not complete");
        }
        return Collections.unmodifiableList(new ArrayList<>(results));
    }

    /**
     * Abandons the remaining uploads: {@code discardItem} receives every non-null item not yet uploaded and
     * {@code discardResult} every non-null result already produced, so the caller can free them. Idempotent.
     */
    public void cancel(Consumer<? super I> discardItem, Consumer<? super T> discardResult) {
        if (cancelled) {
            return;
        }
        cancelled = true;
        for (int i = next; i < items.size(); i++) {
            I item = items.set(i, null);
            if (item != null) {
                discardItem.accept(item);
            }
        }
        for (T result : results) {
            if (result != null) {
                discardResult.accept(result);
            }
        }
        results.clear();
    }
}
