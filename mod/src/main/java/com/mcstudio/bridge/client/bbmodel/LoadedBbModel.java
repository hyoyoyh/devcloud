package com.mcstudio.bridge.client.bbmodel;

import java.util.List;

import net.minecraft.resources.ResourceLocation;

/** A baked model whose textures are uploaded; {@code textures.get(i)} is {@code null} if texture i is unusable. */
public record LoadedBbModel(BbModel model, BbMesh mesh, List<ResourceLocation> textures) {
}
