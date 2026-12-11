package com.mcstudio.bridge;

import com.mcstudio.bridge.entity.ModEntities;

import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.common.Mod;

/**
 * Singleplayer machinima studio. Everything that matters runs on the physical client (see
 * {@code client.ClientBridge}); the only common code is the {@code studio_actor} entity type, which has to be
 * registered on both sides because the integrated server saves the actor itself (not its pose) with the world.
 */
@Mod(McStudioBridge.MODID)
public final class McStudioBridge {
    public static final String MODID = "mcstudio_bridge";

    public McStudioBridge(IEventBus modEventBus) {
        ModEntities.register(modEventBus);
    }
}
