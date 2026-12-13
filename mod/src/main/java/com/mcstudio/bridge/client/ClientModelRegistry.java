package com.mcstudio.bridge.client;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

import com.mcstudio.bridge.client.bbmodel.BbMesh;
import com.mcstudio.bridge.client.bbmodel.BbModel;

/**
 * Models uploaded by the dashboard (UPLOAD_MODEL), keyed by id; entities refer to them as {@code bbmodel:<id>}.
 * <p>
 * The bridge's model parser thread parses and stores (no Minecraft or GL objects here), the render thread uploads
 * textures lazily and re-uploads when {@link Uploaded#version()} changes. An uploaded model shadows a file of the same id in
 * {@code mcstudio/models}. Nothing is persisted.
 */
public final class ClientModelRegistry {
    /** Keeps a runaway dashboard from filling the heap with models. */
    public static final int MAX_MODELS = 32;

    /** @param version increases with every upload, so the renderer can tell a replaced model from the same one */
    public record Uploaded(BbModel model, BbMesh mesh, long version) {
    }

    private final Map<String, Uploaded> models = new ConcurrentHashMap<>();
    private final AtomicLong versions = new AtomicLong();

    /** @return false if the registry is full and {@code id} is new */
    public boolean put(String id, BbModel model) {
        if (!models.containsKey(id) && models.size() >= MAX_MODELS) {
            return false;
        }
        models.put(id, new Uploaded(model, BbMesh.bake(model), versions.incrementAndGet()));
        return true;
    }

    public Uploaded get(String id) {
        return models.get(id);
    }

    public boolean remove(String id) {
        return models.remove(id) != null;
    }

    public int size() {
        return models.size();
    }
}
