package com.mcstudio.bridge.video;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.awt.image.BufferedImage;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import javax.imageio.ImageIO;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.mcstudio.bridge.client.bbmodel.BbModel;
import com.mcstudio.bridge.client.bbmodel.BbModelParser;
import com.mcstudio.bridge.protocol.C2SPacket;

class OfflineVideoExporterTest {

    @Test
    void sanitizesPathsAndBuildsFormatCommands() {
        assertEquals("scene_1", OfflineVideoExporter.sanitizeOutputStem("mcstudio/exports/scene 1.mp4"));
        assertEquals("export", OfflineVideoExporter.sanitizeOutputStem(""));
        assertEquals("mp4", OfflineVideoExporter.extensionForFormat("mp4"));
        assertEquals("webm", OfflineVideoExporter.extensionForFormat("webm"));
        assertEquals("mov", OfflineVideoExporter.extensionForFormat("prores"));

        List<String> prores = OfflineVideoExporter.buildFfmpegCommand(1920, 1080, 60, "prores", Path.of("out.mov"));
        assertTrue(prores.contains("prores_ks"));
        assertTrue(prores.contains("vflip"));
    }

    @Test
    void exportsPngSequenceWithoutFfmpeg(@TempDir Path dir) throws Exception {
        C2SPacket.StartExport req = new C2SPacket.StartExport(4, 2, 30, 0, 2, "mcstudio/exports/test_seq.png", "png_seq");
        assertTrue(OfflineVideoExporter.start(dir, req));
        byte[] rgba = new byte[4 * 2 * 4];
        // Bottom row (OpenGL y=0) -> red; top row (OpenGL y=1) -> blue
        for (int x = 0; x < 4; x++) {
            int i0 = x * 4;
            rgba[i0] = (byte) 255;
            rgba[i0 + 3] = (byte) 255;
            int i1 = (4 + x) * 4;
            rgba[i1 + 2] = (byte) 255;
            rgba[i1 + 3] = (byte) 255;
        }
        assertTrue(OfflineVideoExporter.offerRgbaFrame(rgba));
        assertTrue(OfflineVideoExporter.offerRgbaFrame(rgba));

        long deadline = System.currentTimeMillis() + 5000;
        while (OfflineVideoExporter.isRunning() && System.currentTimeMillis() < deadline) {
            Thread.sleep(20);
        }
        assertTrue(!OfflineVideoExporter.isRunning());

        Path f1 = dir.resolve("test_seq/frame_00001.png");
        Path f2 = dir.resolve("test_seq/frame_00002.png");
        assertTrue(Files.exists(f1));
        assertTrue(Files.exists(f2));

        BufferedImage img = ImageIO.read(f1.toFile());
        assertEquals(4, img.getWidth());
        assertEquals(2, img.getHeight());
        // vflip check: top row in PNG (y=0) must be blue, bottom row (y=1) must be red
        assertEquals(0xFF0000FF, img.getRGB(0, 0));
        assertEquals(0xFFFF0000, img.getRGB(0, 1));
    }

    @Test
    void javaParserLoadsTestSkinPlayerFixture() throws Exception {
        Path fixture = Path.of("..", "docs", "fixtures", "test_skin_player.bbmodel");
        assertTrue(Files.exists(fixture), "fixture should exist: " + fixture.toAbsolutePath());
        BbModel model = BbModelParser.parse(Files.readAllBytes(fixture));
        assertEquals(1, model.textures().size());
        assertEquals(64, model.textures().get(0).uvWidth());
        assertEquals(64, model.textures().get(0).uvHeight());
        assertEquals("root", model.root().children.get(0).name);
    }
}
