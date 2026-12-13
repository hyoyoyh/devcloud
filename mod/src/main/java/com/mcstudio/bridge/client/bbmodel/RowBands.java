package com.mcstudio.bridge.client.bbmodel;

/**
 * Splits an image of {@code width x height} into horizontal bands of whole rows holding at most
 * {@code maxPixelsPerBand} pixels each (at least one row), for uploading a large texture over several steps.
 * MC-independent.
 */
public final class RowBands {
    private final int height;
    private final int rowsPerBand;
    private int row;

    public RowBands(int width, int height, int maxPixelsPerBand) {
        if (width <= 0 || height <= 0 || maxPixelsPerBand <= 0) {
            throw new IllegalArgumentException("bad size " + width + "x" + height + " / " + maxPixelsPerBand);
        }
        this.height = height;
        this.rowsPerBand = Math.max(1, Math.min(height, maxPixelsPerBand / width));
    }

    /** First row of the next band. */
    public int row() {
        return row;
    }

    /** @return the number of rows in the next band (starting at {@link #row()}), moving past them; 0 when done */
    public int take() {
        int rows = Math.min(rowsPerBand, height - row);
        row += rows;
        return rows;
    }

    public boolean isDone() {
        return row == height;
    }

    public int rowsPerBand() {
        return rowsPerBand;
    }
}
