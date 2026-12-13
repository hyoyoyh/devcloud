package com.mcstudio.bridge.client.bbmodel;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

import org.lwjgl.opengl.GL11;
import org.slf4j.Logger;

import com.mcstudio.bridge.McStudioBridge;
import com.mcstudio.bridge.client.ClientBridge;
import com.mcstudio.bridge.client.ClientModelRegistry;
import com.mojang.blaze3d.platform.GlStateManager;
import com.mojang.blaze3d.platform.TextureUtil;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.logging.LogUtils;

import net.minecraft.Util;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.renderer.texture.AbstractTexture;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.packs.resources.ResourceManager;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.common.EventBusSubscriber;
import net.neoforged.fml.loading.FMLPaths;
import net.neoforged.neoforge.client.event.RenderFrameEvent;
import net.neoforged.neoforge.event.GameShuttingDownEvent;

/**
 * Resolves {@code bbmodel:<id>}: a model uploaded by the dashboard ({@link ClientModelRegistry}) if there is one,
 * otherwise {@code <gamedir>/mcstudio/models/<id>.bbmodel}, loaded on demand; the file is re-checked every 2 s so edits
 * in Blockbench show up after a save.
 *
 * <p>Loading keeps work off the render thread:
 * <ol>
 * <li>background ({@link Util#backgroundExecutor()}): read + parse + bake the file, and decode every texture PNG into a
 * {@link DecodedImage};</li>
 * <li>GPU upload, preferably on {@link GlTextureWorker} ({@code mcsb-texture-upload}, a hidden GL context shared with
 * the game's, created ahead of time on the title screen): storage allocation and pixel copy both happen there; the render thread only polls each texture's fence
 * at the end of a frame ({@link #onFramePost}) and registers it with the {@code TextureManager}.</li>
 * <li>Fallback when no shared context can be made (or {@code -Dmcsb.sharedGlUpload=false}): the render thread
 * uploads within {@link #UPLOAD_BUDGET_NANOS} per frame (at least one step), allocating each texture's storage once
 * and filling it in bands of at most {@link #BAND_PIXELS} pixels.</li>
 * <li>Once every texture is up, the new version replaces the old one in one step. Each version registers its textures
 * under its own locations ({@code bbmodel/<id>/<generation>/<index>}), so the previous version keeps rendering intact
 * until then.</li>
 * </ol>
 * A newer upload or file edit supersedes a load still in flight; its images and textures are freed. All methods must be
 * called on the render thread.
 */
@EventBusSubscriber(modid = McStudioBridge.MODID, value = Dist.CLIENT)
public final class BbModelLibrary {
    private static final Logger LOGGER = LogUtils.getLogger();
    private static final long RECHECK_MILLIS = 2000;
    /** Fallback path: GPU upload time per frame, shared by all models (overrun by at most one band). */
    static final long UPLOAD_BUDGET_NANOS = 2_000_000;
    /** Fallback path: pixels per upload step, 1 MiB of RGBA (64 rows of a 4096-wide texture, all of a 512x512). */
    static final int BAND_PIXELS = 256 * 1024;
    private static final Map<String, Entry> ENTRIES = new ConcurrentHashMap<>();

    private static boolean workerTried;
    private static volatile GlTextureWorker worker;

    private BbModelLibrary() {
    }

    /** A model whose textures are decoded but not yet on the GPU. {@code images.get(i)} is null if unusable. */
    private record Prepared(BbModel model, BbMesh mesh, List<DecodedImage> images) {
        void close() {
            images.forEach(BbModelLibrary::closeQuietly);
        }
    }

    /** A version whose textures are being uploaded. */
    private static final class Staging {
        final int generation;
        final BbModel model;
        final BbMesh mesh;
        /** Decoded images until a {@link #batch} takes them over. */
        List<DecodedImage> images;
        TextureBatch batch;

        Staging(int generation, Prepared prepared) {
            this.generation = generation;
            this.model = prepared.model();
            this.mesh = prepared.mesh();
            this.images = prepared.images();
        }

        void cancel() {
            if (batch != null) {
                batch.cancel();
            } else {
                images.forEach(BbModelLibrary::closeQuietly);
            }
        }
    }

    private static final class Entry {
        final String id;
        long checkedAt;
        long lastModified = Long.MIN_VALUE;
        long uploadVersion = -1;
        /** Bumped for every load started; names its texture locations and tells stale loads apart. */
        int generation;
        CompletableFuture<Prepared> preparing;
        Staging staging;
        LoadedBbModel loaded;

        Entry(String id) {
            this.id = id;
        }
    }

    public static Path modelsDir() {
        return FMLPaths.GAMEDIR.get().resolve("mcstudio").resolve("models");
    }

    /**
     * @return the model, or {@code null} while its first version loads or if neither an upload nor a file exists /
     *         parses (caller falls back; see {@link #isLoading}). A dashboard upload shadows the file of the same id.
     *         While a newer version loads, the previous one is returned.
     */
    public static LoadedBbModel get(String id) {
        Entry entry = ENTRIES.computeIfAbsent(id, Entry::new);
        ClientModelRegistry.Uploaded uploaded = ClientBridge.MODELS.get(id);
        if (uploaded != null) {
            if (entry.uploadVersion != uploaded.version()) {
                entry.uploadVersion = uploaded.version();
                // supersedes an older file load or upload still in flight
                startLoading(entry, () -> prepare(id, uploaded.model(), uploaded.mesh()));
            }
        } else {
            if (entry.uploadVersion != -1) { // upload was removed: fall back to the file
                entry.uploadVersion = -1;
                entry.lastModified = Long.MIN_VALUE;
                entry.checkedAt = 0;
                cancelLoading(entry);
                release(entry);
            }
            long now = System.currentTimeMillis();
            if (!isLoading(entry) && now - entry.checkedAt >= RECHECK_MILLIS) {
                entry.checkedAt = now;
                refresh(entry);
            }
        }
        if (entry.preparing != null && entry.preparing.isDone()) {
            finishPreparing(entry);
        }
        return entry.loaded;
    }

    /** @return true while a version of {@code id} is being decoded or uploaded (e.g. the first one, before {@link #get} has it) */
    public static boolean isLoading(String id) {
        Entry entry = ENTRIES.get(id);
        return entry != null && isLoading(entry);
    }

    private static boolean isLoading(Entry entry) {
        return entry.preparing != null || entry.staging != null;
    }

    private static void refresh(Entry entry) {
        Path file = modelsDir().resolve(entry.id + ".bbmodel");
        long modified;
        try {
            modified = Files.getLastModifiedTime(file).toMillis();
        } catch (IOException e) {
            modified = -1;
        }
        if (modified == entry.lastModified) {
            return;
        }
        entry.lastModified = modified;
        if (modified < 0) {
            LOGGER.warn("bbmodel '{}' not found at {}", entry.id, file);
            release(entry);
            return;
        }
        String id = entry.id;
        startLoading(entry, () -> {
            BbModel model;
            try {
                model = BbModelParser.parse(Files.readString(file));
            } catch (IOException | BbModelException e) {
                throw new IllegalStateException(e);
            }
            return prepare(id, model, BbMesh.bake(model));
        });
    }

    private static void startLoading(Entry entry, Supplier<Prepared> work) {
        cancelLoading(entry);
        entry.generation++;
        entry.preparing = CompletableFuture.supplyAsync(work, Util.backgroundExecutor());
    }

    /** Drops the load in flight, if any, freeing whatever it already decoded or uploaded. */
    private static void cancelLoading(Entry entry) {
        if (entry.preparing != null) {
            // not cancel(): a task already running would still decode, and its images would leak
            entry.preparing.thenAccept(Prepared::close);
            entry.preparing = null;
        }
        if (entry.staging != null) {
            entry.staging.cancel();
            entry.staging = null;
        }
    }

    private static void finishPreparing(Entry entry) {
        CompletableFuture<Prepared> preparing = entry.preparing;
        entry.preparing = null;
        Prepared prepared;
        try {
            prepared = preparing.join();
        } catch (RuntimeException e) {
            LOGGER.warn("Failed to load bbmodel '{}'", entry.id, e);
            return; // keep showing the previous version, if any
        }
        entry.staging = new Staging(entry.generation, prepared);
    }

    /** Decodes every texture of {@code model}. Background thread: no GL. */
    private static Prepared prepare(String id, BbModel model, BbMesh mesh) {
        List<DecodedImage> images = new ArrayList<>(model.textures().size());
        try {
            for (int i = 0; i < model.textures().size(); i++) {
                images.add(decode(id, i, model.textures().get(i)));
            }
        } catch (RuntimeException | Error e) {
            images.forEach(BbModelLibrary::closeQuietly);
            throw e;
        }
        return new Prepared(model, mesh, images);
    }

    private static DecodedImage decode(String id, int index, BbModel.Texture texture) {
        if (texture.png().length == 0) {
            return null;
        }
        try {
            return DecodedImage.decodePng(texture.png());
        } catch (IOException | RuntimeException e) {
            LOGGER.warn("bbmodel '{}': texture {} is not a readable PNG", id, index, e);
            return null;
        }
    }

    /**
     * Advances texture uploads and swaps in models whose textures are all up. Also starts the upload thread on the
     * title screen, so creating its hidden window (a one-off main-thread cost) doesn't hitch the first model load.
     */
    @SubscribeEvent
    public static void onFramePost(RenderFrameEvent.Post event) {
        if (!workerTried) {
            Minecraft mc = Minecraft.getInstance();
            if (mc.screen instanceof TitleScreen && mc.getOverlay() == null) {
                startWorker("title screen");
            }
        }
        long deadline = System.nanoTime() + UPLOAD_BUDGET_NANOS;
        boolean first = true;
        for (Entry entry : ENTRIES.values()) {
            Staging staging = entry.staging;
            if (staging == null) {
                continue;
            }
            if (staging.batch == null) {
                staging.batch = startBatch(entry.id, staging);
                if (staging.batch == null) {
                    continue; // upload thread still starting
                }
                staging.images = null;
            }
            if (staging.batch.advance(deadline, first)) {
                first = false;
            }
            if (staging.batch.isDone()) {
                entry.staging = null;
                LoadedBbModel previous = entry.loaded;
                entry.loaded = new LoadedBbModel(staging.model, staging.mesh, staging.batch.results());
                if (previous != null) {
                    releaseTextures(previous);
                }
                LOGGER.info("Loaded bbmodel '{}' ({} textures)", entry.id, entry.loaded.textures().size());
            }
        }
    }

    /** @return the batch for {@code staging}, or {@code null} to wait a frame while the upload thread starts */
    private static TextureBatch startBatch(String id, Staging staging) {
        if (!workerTried) { // title screen skipped (quick play, menu mods): start it now
            startWorker("first model load");
        }
        GlTextureWorker w = worker;
        if (w != null) {
            switch (w.state()) {
                case STARTING:
                    return null;
                case RUNNING:
                    return new WorkerBatch(w, id, staging.generation, staging.images);
                default:
                    LOGGER.warn("Texture upload thread unavailable ({}); uploading on the render thread",
                            w.failure());
                    worker = null;
                    w.stop(1000);
                    w.destroyWindow();
            }
        }
        return new BandedBatch(id, staging.generation, staging.images);
    }

    /** Creates the upload thread's hidden window and starts it, once. Render (main) thread only. */
    private static void startWorker(String when) {
        workerTried = true;
        if (Boolean.parseBoolean(System.getProperty("mcsb.sharedGlUpload", "true"))) {
            long started = System.nanoTime();
            worker = GlTextureWorker.start(Minecraft.getInstance().getWindow().getWindow());
            LOGGER.debug("Texture upload context created on {} in {} ms", when,
                    (System.nanoTime() - started) / 1_000_000.0);
        }
        if (worker == null) {
            LOGGER.info("bbmodel textures upload on the render thread (in bands, {} ms per frame)",
                    UPLOAD_BUDGET_NANOS / 1_000_000.0);
        }
    }

    @SubscribeEvent
    public static void onShutdown(GameShuttingDownEvent event) {
        GlTextureWorker w = worker;
        if (w != null) {
            w.stop(1000); // before the game's window (and with it the shared context) is destroyed
        }
    }

    private static ResourceLocation location(String id, int generation, int index) {
        return ResourceLocation.fromNamespaceAndPath(McStudioBridge.MODID,
                "bbmodel/" + id.toLowerCase(Locale.ROOT) + "/" + generation + "/" + index);
    }

    /** One version's textures on their way to the GPU. Render thread only. */
    private interface TextureBatch {
        /** @return true if it used part of this frame's budget (render-thread uploads) */
        boolean advance(long deadline, boolean atLeastOne);

        boolean isDone();

        /** One location per texture, {@code null} for unusable ones; only once {@link #isDone()}. */
        List<ResourceLocation> results();

        /** Frees everything uploaded or queued so far. */
        void cancel();
    }

    /** Textures made by {@link GlTextureWorker}; the render thread only polls fences and registers. */
    private static final class WorkerBatch implements TextureBatch {
        private final String id;
        private final int generation;
        private final GlTextureWorker.Pending[] pending;
        private final ResourceLocation[] results;
        private final boolean[] resolved;
        private int remaining;

        WorkerBatch(GlTextureWorker worker, String id, int generation, List<DecodedImage> images) {
            this.id = id;
            this.generation = generation;
            this.pending = new GlTextureWorker.Pending[images.size()];
            this.results = new ResourceLocation[images.size()];
            this.resolved = new boolean[images.size()];
            for (int i = 0; i < images.size(); i++) {
                DecodedImage image = images.get(i);
                if (image == null) {
                    resolved[i] = true;
                } else {
                    pending[i] = worker.submit(image);
                    remaining++;
                }
            }
        }

        @Override
        public boolean advance(long deadline, boolean atLeastOne) {
            for (int i = 0; i < pending.length && remaining > 0; i++) {
                if (resolved[i]) {
                    continue;
                }
                int texture = pending[i].poll();
                if (texture == GlTextureWorker.Pending.NOT_READY) {
                    continue;
                }
                resolved[i] = true;
                remaining--;
                if (texture != GlTextureWorker.Pending.FAILED) {
                    results[i] = location(id, generation, i);
                    Minecraft.getInstance().getTextureManager().register(results[i], new ExternalTexture(texture));
                } else {
                    LOGGER.warn("bbmodel '{}': texture {} could not be uploaded", id, i);
                }
            }
            return false;
        }

        @Override
        public boolean isDone() {
            return remaining == 0;
        }

        @Override
        public List<ResourceLocation> results() {
            return Collections.unmodifiableList(Arrays.asList(results.clone()));
        }

        @Override
        public void cancel() {
            for (int i = 0; i < pending.length; i++) {
                if (!resolved[i]) {
                    pending[i].cancel(TextureUtil::releaseTextureId);
                } else if (results[i] != null) {
                    releaseTexture(results[i]);
                }
            }
            remaining = 0;
            Arrays.fill(results, null);
        }
    }

    /** Fallback: uploads on the render thread in bands of rows, within the frame budget. */
    private static final class BandedBatch implements TextureBatch {
        private final StagedUploads<DecodedImage, ResourceLocation> uploads;
        private final String id;
        private final int generation;

        BandedBatch(String id, int generation, List<DecodedImage> images) {
            this.uploads = new StagedUploads<>(images);
            this.id = id;
            this.generation = generation;
        }

        @Override
        public boolean advance(long deadline, boolean atLeastOne) {
            return uploads.uploadSome((index, image) -> new BandedUpload(location(id, generation, index), image),
                    System::nanoTime, deadline, atLeastOne) > 0;
        }

        @Override
        public boolean isDone() {
            return uploads.isDone();
        }

        @Override
        public List<ResourceLocation> results() {
            return uploads.results();
        }

        @Override
        public void cancel() {
            uploads.cancel(BbModelLibrary::closeQuietly, BbModelLibrary::releaseTexture);
        }
    }

    /**
     * Fallback upload of one image, band by band; registers the finished texture under {@code location}. Owns
     * {@code image}. Render thread only.
     */
    private static final class BandedUpload implements StagedUploads.Job<ResourceLocation> {
        private final ResourceLocation location;
        private final RowBands bands;
        private BandedTexture texture;
        private DecodedImage image;
        private boolean failed;

        BandedUpload(ResourceLocation location, DecodedImage image) {
            this.location = location;
            this.image = image;
            this.bands = new RowBands(image.width(), image.height(), BAND_PIXELS);
        }

        @Override
        public boolean step() {
            try {
                if (texture == null) {
                    int max = RenderSystem.maxSupportedTextureSize();
                    if (image.width() > max || image.height() > max) {
                        throw new IllegalStateException(
                                image.width() + "x" + image.height() + " exceeds the maximum texture size " + max);
                    }
                    texture = new BandedTexture(image.width(), image.height());
                }
                int y = bands.row();
                texture.uploadRows(image, y, bands.take());
            } catch (RuntimeException e) {
                LOGGER.warn("Could not upload texture {}", location, e);
                failed = true;
                abort();
                return true;
            }
            return bands.isDone();
        }

        @Override
        public ResourceLocation finish() {
            if (failed) {
                return null;
            }
            closeQuietly(image); // fully on the GPU: the CPU copy is not needed
            image = null;
            Minecraft.getInstance().getTextureManager().register(location, texture);
            texture = null;
            return location;
        }

        @Override
        public void abort() {
            closeQuietly(image);
            image = null;
            if (texture != null) {
                texture.close();
                texture = null;
            }
        }
    }

    /**
     * A texture whose storage is allocated up front ({@code glTexImage2D} without data) and filled later in bands of
     * rows. Nearest filtering, repeat wrapping and no mipmaps, like {@code DynamicTexture}.
     */
    private static final class BandedTexture extends AbstractTexture {
        BandedTexture(int width, int height) {
            TextureUtil.prepareImage(getId(), width, height);
            setFilter(false, false);
        }

        /** Copies rows {@code [y, y + rows)} of {@code image} (same size as the texture) to the same rows on the GPU. */
        void uploadRows(DecodedImage image, int y, int rows) {
            bind();
            GlStateManager._pixelStore(GL11.GL_UNPACK_ROW_LENGTH, 0);
            GlStateManager._pixelStore(GL11.GL_UNPACK_SKIP_PIXELS, 0);
            GlStateManager._pixelStore(GL11.GL_UNPACK_SKIP_ROWS, 0);
            GlStateManager._pixelStore(GL11.GL_UNPACK_ALIGNMENT, 4);
            GlStateManager._texSubImage2D(GL11.GL_TEXTURE_2D, 0, 0, y, image.width(), rows, GL11.GL_RGBA,
                    GL11.GL_UNSIGNED_BYTE, image.address() + (long) y * image.width() * 4);
        }

        @Override
        public void load(ResourceManager resourceManager) {
        }

        @Override
        public void close() {
            releaseId();
        }
    }

    /** A texture created elsewhere (the upload thread's shared context); deleted when the manager releases it. */
    private static final class ExternalTexture extends AbstractTexture {
        ExternalTexture(int id) {
            this.id = id;
        }

        @Override
        public void load(ResourceManager resourceManager) {
        }

        @Override
        public void close() {
            releaseId();
        }
    }

    private static void release(Entry entry) {
        if (entry.loaded != null) {
            releaseTextures(entry.loaded);
            entry.loaded = null;
        }
    }

    private static void releaseTextures(LoadedBbModel model) {
        for (ResourceLocation location : model.textures()) {
            if (location != null) {
                releaseTexture(location);
            }
        }
    }

    private static void releaseTexture(ResourceLocation location) {
        Minecraft.getInstance().getTextureManager().release(location);
    }

    private static void closeQuietly(DecodedImage image) {
        if (image != null) {
            image.close();
        }
    }
}
