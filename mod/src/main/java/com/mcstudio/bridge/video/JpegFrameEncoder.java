package com.mcstudio.bridge.video;

import java.awt.image.BufferedImage;
import java.awt.image.DataBufferByte;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.ByteBuffer;
import java.util.Iterator;

import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageOutputStream;
import javax.imageio.stream.MemoryCacheImageOutputStream;

/**
 * RGBA8 pixels as read back from OpenGL (bottom row first) to baseline JPEG. Reuses its image and writer, so an
 * instance must stay on one thread (the encoder thread). Works with {@code java.awt.headless=true}.
 */
public final class JpegFrameEncoder implements AutoCloseable {
    private final int width;
    private final int height;
    private final BufferedImage image;
    private final byte[] bgr;
    private final byte[] row;
    private final ImageWriter writer;
    private final ImageWriteParam param;
    private final ByteArrayOutputStream out = new ByteArrayOutputStream(64 * 1024);

    public JpegFrameEncoder(int width, int height, float quality) {
        this.width = width;
        this.height = height;
        this.image = new BufferedImage(width, height, BufferedImage.TYPE_3BYTE_BGR);
        this.bgr = ((DataBufferByte) image.getRaster().getDataBuffer()).getData();
        this.row = new byte[width * 4];
        Iterator<ImageWriter> writers = ImageIO.getImageWritersByFormatName("jpeg");
        if (!writers.hasNext()) {
            throw new IllegalStateException("no JPEG ImageWriter available");
        }
        this.writer = writers.next();
        this.param = writer.getDefaultWriteParam();
        param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
        param.setCompressionQuality(quality);
    }

    public static int frameBytes(int width, int height) {
        return width * height * 4;
    }

    /**
     * @param rgba {@code width * height * 4} bytes, rows bottom-up (OpenGL order); read with absolute gets, so its
     *             position and limit are left untouched
     */
    public byte[] encode(ByteBuffer rgba) {
        if (rgba.capacity() < frameBytes(width, height)) {
            throw new IllegalArgumentException("buffer too small: " + rgba.capacity());
        }
        for (int y = 0; y < height; y++) {
            rgba.get((height - 1 - y) * width * 4, row);
            int d = y * width * 3;
            for (int s = 0; s < row.length; s += 4) {
                bgr[d++] = row[s + 2];
                bgr[d++] = row[s + 1];
                bgr[d++] = row[s];
            }
        }
        out.reset();
        try (ImageOutputStream ios = new MemoryCacheImageOutputStream(out)) {
            writer.setOutput(ios);
            writer.write(null, new IIOImage(image, null, null), param);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        } finally {
            writer.setOutput(null);
        }
        return out.toByteArray();
    }

    @Override
    public void close() {
        writer.dispose();
    }
}
