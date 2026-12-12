package com.mcstudio.bridge.client.bbmodel;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;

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
import net.neoforged.fml.loading.FMLPaths;

/**
 * Resolves {@code bbmodel:<id>}: a model uploaded by the dashboard ({@link ClientModelRegistry}) if there is one,
 * otherwise {@code <gamedir>/mcstudio/models/<id>.bbmodel}, loaded on demand. Parsing runs on a background thread, texture
 * upload on the render thread; the file is re-checked every 2 s so edits in Blockbench show up after a save.
 * All methods must be called on the render thread.
 */
public final class BbModelLibrary {
    private static final Logger LOGGER = LogUtils.getLogger();
    private static final long RECHECK_MILLIS = 2000;
    private static final Map<String, Entry> ENTRIES = new ConcurrentHashMap<>();

    private BbModelLibrary() {
    }

    private static final class Entry {
        final String id;
        long checkedAt;
        long lastModified = Long.MIN_VALUE;
        long uploadVersion = -1;
        CompletableFuture<BbModel> loading;
        LoadedBbModel loaded;

        Entry(String id) {
            this.id = id;
        }
    }

    public static Path modelsDir() {
        return FMLPaths.GAMEDIR.get().resolve("mcstudio").resolve("models");
    }

    /**
     * @return the model, or {@code null} while it loads or if neither an upload nor a file exists / parses
     *         (caller falls back). A dashboard upload shadows the file of the same id.
     */
    public static LoadedBbModel get(String id) {
        Entry entry = ENTRIES.computeIfAbsent(id, Entry::new);
        ClientModelRegistry.Uploaded uploaded = ClientBridge.MODELS.get(id);
        if (uploaded != null) {
            if (entry.uploadVersion != uploaded.version()) {
                entry.uploadVersion = uploaded.version();
                entry.loading = null; // an older file load must not replace the upload
                install(entry, uploaded.model(), uploaded.mesh());
            }
            return entry.loaded;
        }
        if (entry.uploadVersion != -1) { // upload was removed: fall back to the file
            entry.uploadVersion = -1;
            entry.lastModified = Long.MIN_VALUE;
            entry.checkedAt = 0;
            release(entry);
        }
        long now = System.currentTimeMillis();
        if (entry.loading == null && now - entry.checkedAt >= RECHECK_MILLIS) {
            entry.checkedAt = now;
            refresh(entry);
        }
        if (entry.loading != null && entry.loading.isDone()) {
            finishLoading(entry);
        }
        return entry.loaded;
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
        entry.loading = CompletableFuture.supplyAsync(() -> {
            try {
                return BbModelParser.parse(Files.readString(file));
            } catch (IOException | BbModelException e) {
                throw new IllegalStateException(e);
            }
        }, Util.backgroundExecutor());
    }

    private static void finishLoading(Entry entry) {
        CompletableFuture<BbModel> loading = entry.loading;
        entry.loading = null;
        BbModel model;
        try {
            model = loading.join();
        } catch (RuntimeException e) {
            LOGGER.warn("Failed to load bbmodel '{}'", entry.id, e);
            return; // keep showing the previous version, if any
        }
        install(entry, model, BbMesh.bake(model));
    }

    /** Replaces the entry's model and (re)creates its dynamic textures. Render thread only. */
    private static void install(Entry entry, BbModel model, BbMesh mesh) {
        release(entry);
        List<ResourceLocation> textures = new ArrayList<>();
        for (int i = 0; i < model.textures().size(); i++) {
            textures.add(upload(entry.id, i, model.textures().get(i)));
        }
        entry.loaded = new LoadedBbModel(model, mesh, textures);
        LOGGER.info("Loaded bbmodel '{}' ({} textures)", entry.id, textures.size());
    }

    private static ResourceLocation upload(String id, int index, BbModel.Texture texture) {
        if (texture.png().length == 0) {
            return null;
        }
        try {
            NativeImage image = NativeImage.read(texture.png());
            ResourceLocation location = ResourceLocation.fromNamespaceAndPath(McStudioBridge.MODID,
                    "bbmodel/" + id.toLowerCase(Locale.ROOT) + "/" + index);
            Minecraft.getInstance().getTextureManager().register(location, new DynamicTexture(image));
            return location;
        } catch (IOException e) {
            LOGGER.warn("bbmodel '{}': texture {} is not a readable PNG", id, index, e);
            return null;
        }
    }

    private static void release(Entry entry) {
        if (entry.loaded == null) {
            return;
        }
        for (ResourceLocation location : entry.loaded.textures()) {
            if (location != null) {
                Minecraft.getInstance().getTextureManager().release(location);
            }
        }
        entry.loaded = null;
    }
}
