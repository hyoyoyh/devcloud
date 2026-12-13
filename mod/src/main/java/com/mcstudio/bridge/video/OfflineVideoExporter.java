package com.mcstudio.bridge.video;

import java.awt.image.BufferedImage;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.imageio.ImageIO;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import com.mcstudio.bridge.protocol.C2SPacket;

/**
 * Offline frame capture + FFmpeg stdin rawvideo pipe (or pure-Java PNG sequence) exporter.
 * Frames pushed from {@code VirtualCameraCapture} via {@link #offerRgbaFrame(byte[])} are encoded on a
 * dedicated daemon thread so the render thread never blocks on disk or FFmpeg I/O.
 */
public final class OfflineVideoExporter {
    private static final Logger LOGGER = LoggerFactory.getLogger("MC-Studio Bridge");
    private static final byte[] POISON = new byte[0];

    private static final AtomicBoolean RUNNING = new AtomicBoolean(false);
    private static volatile ExportSession activeSession;

    private OfflineVideoExporter() {
    }

    public static boolean isRunning() {
        return RUNNING.get() && activeSession != null;
    }

    public static int activeWidth() {
        ExportSession s = activeSession;
        return s != null ? s.req.width() : 0;
    }

    public static int activeHeight() {
        ExportSession s = activeSession;
        return s != null ? s.req.height() : 0;
    }

    public static int activeFps() {
        ExportSession s = activeSession;
        return s != null ? s.req.fps() : 30;
    }

    /** Starts an export session (FFmpeg mp4/webm/prores or pure-Java png_seq) in {@code <gameDir>/mcstudio_exports/}. */
    public static boolean start(Path exportDir, C2SPacket.StartExport req) {
        if (!RUNNING.compareAndSet(false, true)) {
            LOGGER.warn("Export already in progress; ignoring START_EXPORT");
            return false;
        }
        try {
            Files.createDirectories(exportDir);
            String safeName = sanitizeOutputStem(req.outputName());
            boolean pngSeq = "png_seq".equalsIgnoreCase(req.format());
            if (pngSeq) {
                Path seqDir = exportDir.resolve(safeName);
                Files.createDirectories(seqDir);
                ExportSession session = new ExportSession(req, seqDir, null, true);
                activeSession = session;
                session.startWriterThread();
                LOGGER.info("Started PNG sequence export: {}x{} @ {}fps ({}f) -> {}", req.width(), req.height(),
                        req.fps(), Math.max(1, req.endFrame() - req.startFrame()), seqDir);
                return true;
            }

            String ext = extensionForFormat(req.format());
            Path outFile = exportDir.resolve(safeName + "." + ext);
            List<String> cmd = buildFfmpegCommand(req.width(), req.height(), req.fps(), req.format(), outFile);
            ProcessBuilder pb = new ProcessBuilder(cmd);
            pb.redirectErrorStream(true);
            Process process = pb.start();
            ExportSession session = new ExportSession(req, outFile, process, false);
            activeSession = session;
            session.startLogDrainer();
            session.startWriterThread();
            LOGGER.info("Started offline FFmpeg export: {}x{} @ {}fps ({}f) -> {}", req.width(), req.height(),
                    req.fps(), Math.max(1, req.endFrame() - req.startFrame()), outFile);
            return true;
        } catch (IOException e) {
            activeSession = null;
            RUNNING.set(false);
            LOGGER.warn("Could not start video export (is ffmpeg installed on PATH?): {}", e.getMessage());
            return false;
        }
    }

    static String sanitizeOutputStem(String outputName) {
        if (outputName == null || outputName.isBlank()) {
            return "export";
        }
        // Strip path prefixes (e.g. "mcstudio/exports/scene.mp4" -> "scene")
        String base = outputName.replace('\\', '/');
        int slash = base.lastIndexOf('/');
        if (slash >= 0) {
            base = base.substring(slash + 1);
        }
        int dot = base.lastIndexOf('.');
        if (dot > 0) {
            base = base.substring(0, dot);
        }
        String safe = base.replaceAll("[^A-Za-z0-9_.-]", "_");
        return safe.isEmpty() ? "export" : safe;
    }

    static String extensionForFormat(String format) {
        if ("webm".equalsIgnoreCase(format)) {
            return "webm";
        }
        if ("prores".equalsIgnoreCase(format)) {
            return "mov";
        }
        return "mp4";
    }

    /** Builds the FFmpeg CLI command for bottom-up OpenGL RGBA stdin piping. */
    public static List<String> buildFfmpegCommand(int width, int height, int fps, String format, Path outFile) {
        if ("prores".equalsIgnoreCase(format)) {
            return List.of(
                    "ffmpeg",
                    "-y",
                    "-f", "rawvideo",
                    "-pixel_format", "rgba",
                    "-video_size", width + "x" + height,
                    "-framerate", String.valueOf(fps),
                    "-i", "pipe:0",
                    "-vf", "vflip",
                    "-c:v", "prores_ks",
                    "-profile:v", "3",
                    "-pix_fmt", "yuv422p10le",
                    outFile.toAbsolutePath().toString());
        }
        String codec = "webm".equalsIgnoreCase(format) ? "libvpx-vp9" : "libx264";
        return List.of(
                "ffmpeg",
                "-y",
                "-f", "rawvideo",
                "-pixel_format", "rgba",
                "-video_size", width + "x" + height,
                "-framerate", String.valueOf(fps),
                "-i", "pipe:0",
                "-vf", "vflip",
                "-c:v", codec,
                "-pix_fmt", "yuv420p",
                outFile.toAbsolutePath().toString());
    }

    /** Queues one bottom-up RGBA frame into the active exporter. Returns false when inactive or queue is full. */
    public static boolean offerRgbaFrame(byte[] rgba) {
        ExportSession s = activeSession;
        if (s == null || !RUNNING.get()) {
            return false;
        }
        return s.queue.offer(rgba);
    }

    /** Signals the exporter to finish flushing queued frames and close. */
    public static void finish() {
        ExportSession s = activeSession;
        if (s != null) {
            s.queue.offer(POISON);
            activeSession = null;
        }
    }

    private static void writeBottomUpRgbaAsPng(byte[] rgba, int width, int height, Path dest) throws IOException {
        BufferedImage img = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
        int[] row = new int[width];
        for (int y = 0; y < height; y++) {
            int srcRow = (height - 1 - y) * width * 4;
            for (int x = 0; x < width; x++) {
                int i = srcRow + x * 4;
                int r = rgba[i] & 0xFF;
                int g = rgba[i + 1] & 0xFF;
                int b = rgba[i + 2] & 0xFF;
                int a = rgba[i + 3] & 0xFF;
                row[x] = (a << 24) | (r << 16) | (g << 8) | b;
            }
            img.setRGB(0, y, width, 1, row, 0, width);
        }
        ImageIO.write(img, "png", dest.toFile());
    }

    private static final class ExportSession {
        final C2SPacket.StartExport req;
        final Path outTarget;
        final Process process;
        final boolean pngSeq;
        final BlockingQueue<byte[]> queue = new LinkedBlockingQueue<>(16);

        ExportSession(C2SPacket.StartExport req, Path outTarget, Process process, boolean pngSeq) {
            this.req = req;
            this.outTarget = outTarget;
            this.process = process;
            this.pngSeq = pngSeq;
        }

        /** Drains FFmpeg stdout/stderr continuously so the OS pipe buffer never fills and deadlocks. */
        void startLogDrainer() {
            if (process == null) {
                return;
            }
            Thread drainer = new Thread(() -> {
                try (BufferedReader br = new BufferedReader(
                        new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = br.readLine()) != null) {
                        LOGGER.debug("[ffmpeg] {}", line);
                    }
                } catch (IOException ignored) {
                    // process closed
                }
            }, "mcstudio-ffmpeg-log");
            drainer.setDaemon(true);
            drainer.start();
        }

        void startWriterThread() {
            Thread t = new Thread(() -> {
                int frames = 0;
                int expected = Math.max(1, req.endFrame() - req.startFrame());
                try {
                    if (pngSeq) {
                        while (frames < expected) {
                            byte[] frame = queue.take();
                            if (frame == POISON) {
                                break;
                            }
                            Path file = outTarget.resolve(String.format("frame_%05d.png", frames + 1));
                            writeBottomUpRgbaAsPng(frame, req.width(), req.height(), file);
                            frames++;
                        }
                        LOGGER.info("PNG sequence export finished ({} frames) -> {}", frames, outTarget);
                    } else if (process != null) {
                        try (OutputStream stdin = process.getOutputStream()) {
                            while (frames < expected) {
                                byte[] frame = queue.take();
                                if (frame == POISON) {
                                    break;
                                }
                                stdin.write(frame);
                                frames++;
                            }
                            stdin.flush();
                        }
                        int code = process.waitFor();
                        LOGGER.info("FFmpeg export finished (code {}, {} frames) -> {}", code, frames, outTarget);
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    if (process != null) {
                        process.destroyForcibly();
                    }
                } catch (IOException e) {
                    LOGGER.warn("Video export write error: {}", e.getMessage());
                } finally {
                    if (activeSession == this) {
                        activeSession = null;
                    }
                    RUNNING.set(false);
                }
            }, "mcstudio-ffmpeg-export");
            t.setDaemon(true);
            t.start();
        }
    }
}
