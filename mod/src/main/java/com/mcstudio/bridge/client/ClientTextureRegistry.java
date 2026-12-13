package com.mcstudio.bridge.client;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import org.slf4j.Logger;

import com.mcstudio.bridge.McStudioBridge;
import com.mojang.blaze3d.platform.NativeImage;
import com.mojang.logging.LogUtils;

import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.texture.DynamicTexture;
import net.minecraft.resources.ResourceLocation;

/**
 * Registers edited PNG textures received via {@code UPDATE_TEXTURE} into Minecraft's TextureManager on the render
 * thread so models and actors immediately reflect pixel paint edits.
 */
public final class ClientTextureRegistry {
    private static final Logger LOGGER = LogUtils.getLogger();
    private static final Map<String, ResourceLocation> REGISTERED = new ConcurrentHashMap<>();

    private ClientTextureRegistry() {
    }

    public static ResourceLocation get(String textureId) {
        return REGISTERED.get(textureId);
    }

    /** Decodes PNG bytes and registers/replaces a DynamicTexture on the client render thread. */
    public static void apply(String textureId, byte[] pngBytes) {
        Minecraft mc = Minecraft.getInstance();
        mc.execute(() -> {
            try (NativeImage image = NativeImage.read(new ByteArrayInputStream(pngBytes))) {
                String safePath = sanitizePath(textureId);
                ResourceLocation loc = ResourceLocation.fromNamespaceAndPath(McStudioBridge.MODID, "custom/" + safePath);
                DynamicTexture dyn = new DynamicTexture(image);
                mc.getTextureManager().register(loc, dyn);
                REGISTERED.put(textureId, loc);
                LOGGER.info("Applied custom texture '{}' -> {}", textureId, loc);
            } catch (IOException | RuntimeException e) {
                LOGGER.warn("Failed to decode UPDATE_TEXTURE '{}': {}", textureId, e.getMessage());
            }
        });
    }

    private static String sanitizePath(String raw) {
        String lower = raw.toLowerCase().replace('\\', '/').replaceAll("[^a-z0-9/_.-]", "_");
        while (lower.startsWith("/")) {
            lower = lower.substring(1);
        }
        return lower.isEmpty() ? "tex" : lower;
    }
}
