package com.mcstudio.bridge.client.bbmodel;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

/**
 * Turns a list of prepared items (decoded images) into results (registered textures) in small steps, so a model with
 * many or very large textures spreads its GPU uploads over several frames instead of stalling one. Each item becomes a
 * {@link Job} that is advanced one bounded step (e.g. one band of rows) at a time. MC-independent: the caller supplies
 * the uploader and the clock.
 *
 * <p>{@code null} items stand for unusable textures: they produce a {@code null} result and cost no budget. Not
 * thread-safe; the owner (the render thread) drives it.
 */
public final class StagedUploads<I, T> {
    /** Starts uploading one item; ownership of {@code item} passes to the uploader. */
    @FunctionalInterface
    public interface Uploader<I, T> {
        /** @return the job, or {@code null} if the item cannot be uploaded (its result is then {@code null}) */
        Job<T> start(int index, I item);
    }

    /** One item's upload, done in bounded steps. */
    public interface Job<T> {
        /** Does one bounded piece of the upload. @return true once nothing is left */
        boolean step();

        /** Called once after the last step. @return the result, or {@code null} if the upload failed */
        T finish();

        /** Frees whatever the job holds; called instead of {@link #finish()} when the uploads are cancelled. */
        void abort();
    }

    private final List<I> items;
    private final List<T> results;
    private int next;
    private Job<T> current;
    private boolean cancelled;

    public StagedUploads(List<I> items) {
        this.items = new ArrayList<>(items);
        this.results = new ArrayList<>(items.size());
    }

    /**
     * Advances the uploads in order until all are done or {@code clock} reaches {@code deadline}; the clock is checked
     * before every step, so the budget is overrun by at most one step.
     *
     * @param atLeastOne take one step even if the deadline has already passed, so progress is guaranteed
     * @return how many steps were taken
     */
    public int uploadSome(Uploader<I, T> uploader, LongSupplier clock, long deadline, boolean atLeastOne) {
        int steps = 0;
        while (!cancelled && next < items.size()) {
            if (current == null && items.get(next) == null) {
                results.add(null); // unusable: free
                next++;
                continue;
            }
            if (!(atLeastOne && steps == 0) && clock.getAsLong() - deadline >= 0) {
                break;
            }
            steps++;
            if (current == null) {
                I item = items.set(next, null); // owned by the uploader from here on
                current = uploader.start(next, item);
                if (current == null) {
                    results.add(null);
                    next++;
                    continue;
                }
            }
            if (current.step()) {
                Job<T> done = current;
                current = null;
                results.add(done.finish());
                next++;
            }
        }
        return steps;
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
     * Abandons the remaining uploads: the job in progress is {@linkplain Job#abort() aborted}, {@code discardItem}
     * receives every non-null item not yet started and {@code discardResult} every non-null result already produced,
     * so the caller can free them. Idempotent.
     */
    public void cancel(Consumer<? super I> discardItem, Consumer<? super T> discardResult) {
        if (cancelled) {
            return;
        }
        cancelled = true;
        if (current != null) {
            Job<T> job = current;
            current = null;
            job.abort();
        }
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
