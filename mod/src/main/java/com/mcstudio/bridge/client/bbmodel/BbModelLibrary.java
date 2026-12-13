package com.mcstudio.bridge.client.bbmodel;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

import org.slf4j.Logger;

import com.mcstudio.bridge.McStudioBridge;
import com.mcstudio.bridge.client.ClientBridge;
import com.mcstudio.bridge.client.ClientModelRegistry;
import com.mojang.blaze3d.platform.NativeImage;
import com.mojang.logging.LogUtils;

import net.minecraft.Util;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.texture.DynamicTexture;
import net.minecraft.resources.ResourceLocation;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.common.EventBusSubscriber;
import net.neoforged.fml.loading.FMLPaths;
import net.neoforged.neoforge.client.event.RenderFrameEvent;

/**
 * Resolves {@code bbmodel:<id>}: a model uploaded by the dashboard ({@link ClientModelRegistry}) if there is one,
 * otherwise {@code <gamedir>/mcstudio/models/<id>.bbmodel}, loaded on demand; the file is re-checked every 2 s so edits
 * in Blockbench show up after a save.
 *
 * <p>Loading is split so the render thread only does what needs the GL context:
 * <ol>
 * <li>background ({@link Util#backgroundExecutor()}): read + parse + bake the file, and decode every texture PNG into a
 * {@link NativeImage};</li>
 * <li>render thread, end of frame ({@link #onFramePost}): create the {@link DynamicTexture}s (GPU upload) a few per
 * frame within {@link #UPLOAD_BUDGET_NANOS}, at least one per frame;</li>
 * <li>once every texture is up, the new version replaces the old one in one step. Each version registers its textures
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
    /** GPU upload time per frame, shared by all models; a single texture may overrun it. */
    static final long UPLOAD_BUDGET_NANOS = 2_000_000;
    private static final Map<String, Entry> ENTRIES = new ConcurrentHashMap<>();

    private BbModelLibrary() {
    }

    /** A model whose textures are decoded but not yet on the GPU. {@code images.get(i)} is null if unusable. */
    private record Prepared(BbModel model, BbMesh mesh, List<NativeImage> images) {
        void close() {
            images.forEach(BbModelLibrary::closeQuietly);
        }
    }

    private record Staging(int generation, BbModel model, BbMesh mesh,
            StagedUploads<NativeImage, ResourceLocation> uploads) {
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
            entry.staging.uploads().cancel(BbModelLibrary::closeQuietly, BbModelLibrary::releaseTexture);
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
        entry.staging = new Staging(entry.generation, prepared.model(), prepared.mesh(),
                new StagedUploads<>(prepared.images()));
    }

    /** Decodes every texture of {@code model}. Background thread: no GL. */
    private static Prepared prepare(String id, BbModel model, BbMesh mesh) {
        List<NativeImage> images = new ArrayList<>(model.textures().size());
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

    private static NativeImage decode(String id, int index, BbModel.Texture texture) {
        if (texture.png().length == 0) {
            return null;
        }
        try {
            // not read(byte[]): that copies the PNG onto LWJGL's 64 KiB thread stack and throws
            // OutOfMemoryError("Out of stack space") for any larger texture; the stream overload uses memAlloc
            return NativeImage.read(new ByteArrayInputStream(texture.png()));
        } catch (IOException | RuntimeException e) {
            LOGGER.warn("bbmodel '{}': texture {} is not a readable PNG", id, index, e);
            return null;
        }
    }

    /** Uploads staged textures within the frame budget and swaps in models whose textures are all up. */
    @SubscribeEvent
    public static void onFramePost(RenderFrameEvent.Post event) {
        long deadline = System.nanoTime() + UPLOAD_BUDGET_NANOS;
        boolean first = true;
        for (Entry entry : ENTRIES.values()) {
            Staging staging = entry.staging;
            if (staging == null) {
                continue;
            }
            String id = entry.id;
            int generation = staging.generation();
            if (staging.uploads().uploadSome((index, image) -> upload(id, generation, index, image),
                    System::nanoTime, deadline, first) > 0) {
                first = false;
            }
            if (staging.uploads().isDone()) {
                entry.staging = null;
                LoadedBbModel previous = entry.loaded;
                entry.loaded = new LoadedBbModel(staging.model(), staging.mesh(), staging.uploads().results());
                if (previous != null) {
                    releaseTextures(previous);
                }
                LOGGER.info("Loaded bbmodel '{}' ({} textures)", id, entry.loaded.textures().size());
            }
        }
    }

    /** Creates and registers one texture; takes ownership of {@code image}. Render thread only. */
    private static ResourceLocation upload(String id, int generation, int index, NativeImage image) {
        ResourceLocation location = ResourceLocation.fromNamespaceAndPath(McStudioBridge.MODID,
                "bbmodel/" + id.toLowerCase(Locale.ROOT) + "/" + generation + "/" + index);
        try {
            Minecraft.getInstance().getTextureManager().register(location, new DynamicTexture(image));
            return location;
        } catch (RuntimeException e) {
            LOGGER.warn("bbmodel '{}': could not upload texture {}", id, index, e);
            closeQuietly(image);
            return null;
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

    private static void closeQuietly(NativeImage image) {
        if (image != null) {
            image.close();
        }
    }
}
