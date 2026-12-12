package com.mcstudio.bridge.mixin;

import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Mutable;
import org.spongepowered.asm.mixin.gen.Accessor;

import com.mojang.blaze3d.pipeline.RenderTarget;

import net.minecraft.client.Minecraft;

/**
 * Lets the virtual camera pass swap the (final) main render target for its own FBO, so every
 * {@code getMainRenderTarget().bindWrite()} inside the world render, ours or another mod's, lands in that FBO.
 */
@Mixin(Minecraft.class)
public interface MinecraftAccessor {
    @Mutable
    @Accessor("mainRenderTarget")
    void mcsb$setMainRenderTarget(RenderTarget target);
}
