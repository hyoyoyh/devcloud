package com.mcstudio.bridge.client.render;

import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;

import com.mcstudio.bridge.pose.ModelIds;

import net.minecraft.client.Minecraft;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.resources.DefaultPlayerSkin;
import net.minecraft.client.resources.PlayerSkin;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.level.block.entity.SkullBlockEntity;

/** Resolves the skin for a {@code player} / {@code player:<name>} model id without blocking the render thread. */
public final class SkinResolver {
    private static final Map<String, CompletableFuture<PlayerSkin>> BY_NAME = new ConcurrentHashMap<>();

    private SkinResolver() {
    }

    public static PlayerSkin skinFor(LivingEntity entity, String modelId) {
        String name = ModelIds.skinName(modelId);
        if (name != null) {
            PlayerSkin named = lookup(name);
            if (named != null) {
                return named;
            }
        }
        if (entity instanceof AbstractClientPlayer player) {
            return player.getSkin();
        }
        return DefaultPlayerSkin.get(entity.getUUID());
    }

    /** @return the skin once downloaded, or {@code null} while loading / if the account does not exist. */
    private static PlayerSkin lookup(String name) {
        CompletableFuture<PlayerSkin> future = BY_NAME.computeIfAbsent(name.toLowerCase(Locale.ROOT),
                n -> SkullBlockEntity.fetchGameProfile(n).thenCompose(profile -> profile
                        .map(p -> Minecraft.getInstance().getSkinManager().getOrLoad(p))
                        .orElseGet(() -> CompletableFuture.completedFuture(null))));
        return future.isDone() && !future.isCompletedExceptionally() ? future.join() : null;
    }
}
