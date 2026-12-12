package com.mcstudio.bridge.video;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.nio.ByteBuffer;

import javax.imageio.ImageIO;

import org.junit.jupiter.api.Test;

class JpegFrameEncoderTest {
    private static final int W = 640;
    private static final int H = 360;

    /** OpenGL order: the first row in memory is the BOTTOM of the image. */
    private static ByteBuffer glFrame(int bottomRgb, int topRgb) {
        ByteBuffer buf = ByteBuffer.allocateDirect(W * H * 4);
        for (int glRow = 0; glRow < H; glRow++) {
            int rgb = glRow < H / 2 ? bottomRgb : topRgb;
            for (int x = 0; x < W; x++) {
                buf.put((byte) (rgb >> 16)).put((byte) (rgb >> 8)).put((byte) rgb).put((byte) 0xFF);
            }
        }
        return buf.flip();
    }

    @Test
    void encodesBottomUpRgbaAsUprightJpeg() throws Exception {
        try (JpegFrameEncoder encoder = new JpegFrameEncoder(W, H, 0.75f)) {
            byte[] jpeg = encoder.encode(glFrame(0x0000FF, 0xFF0000)); // GL bottom blue, top red
            assertEquals(0xFF, jpeg[0] & 0xFF);
            assertEquals(0xD8, jpeg[1] & 0xFF);
            assertTrue(jpeg.length < 40_000, "two flat colours should compress well, got " + jpeg.length);

            BufferedImage image = ImageIO.read(new ByteArrayInputStream(jpeg));
            assertEquals(W, image.getWidth());
            assertEquals(H, image.getHeight());
            assertNear(0xFF0000, image.getRGB(W / 2, 20)); // top of the picture is red
            assertNear(0x0000FF, image.getRGB(W / 2, H - 20)); // bottom is blue
        }
    }

    @Test
    void reusesItsBuffersAcrossFrames() throws Exception {
        try (JpegFrameEncoder encoder = new JpegFrameEncoder(W, H, 0.75f)) {
            ByteBuffer green = glFrame(0x00FF00, 0x00FF00);
            encoder.encode(glFrame(0xFFFFFF, 0xFFFFFF));
            BufferedImage image = ImageIO.read(new ByteArrayInputStream(encoder.encode(green)));
            assertNear(0x00FF00, image.getRGB(10, 10));
            assertEquals(0, green.position(), "absolute reads leave the buffer untouched");
        }
    }

    private static void assertNear(int expected, int argb) {
        for (int shift = 0; shift <= 16; shift += 8) {
            int e = expected >> shift & 0xFF;
            int a = argb >> shift & 0xFF;
            assertTrue(Math.abs(e - a) <= 12, String.format("expected ~%06X, got %06X", expected, argb & 0xFFFFFF));
        }
    }
}
