package com.mcstudio.bridge.client;

import org.slf4j.Logger;

import com.mcstudio.bridge.McStudioBridge;
import com.mcstudio.bridge.client.render.StudioHumanoidRenderer;
import com.mcstudio.bridge.client.render.StudioRenderHooks;
import com.mcstudio.bridge.entity.ModEntities;
import com.mcstudio.bridge.net.BridgeServer;
import com.mcstudio.bridge.protocol.Protocol;
import com.mcstudio.bridge.state.BridgeState;
import com.mojang.logging.LogUtils;

import net.minecraft.world.entity.LivingEntity;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.ModList;
import net.neoforged.fml.common.EventBusSubscriber;
import net.neoforged.fml.event.lifecycle.FMLClientSetupEvent;
import net.neoforged.neoforge.client.event.EntityRenderersEvent;

/**
 * Client-only bootstrap. The WebSocket server exists only on the physical client and writes into
 * {@link #REGISTRY}; there is no server-side pose logic and no client/server pose packets.
 */
@EventBusSubscriber(modid = McStudioBridge.MODID, value = Dist.CLIENT)
public final class ClientBridge {
    private static final Logger LOGGER = LogUtils.getLogger();

    public static final ClientPoseRegistry REGISTRY = new ClientPoseRegistry();
    public static final ClientModelRegistry MODELS = new ClientModelRegistry();
    public static final ClientTargets TARGETS = new ClientTargets();
    public static final BridgeState STATE = new BridgeState();
    private static BridgeServer server;

    private ClientBridge() {
    }

    @SubscribeEvent
    public static void onClientSetup(FMLClientSetupEvent event) {
        startBridge();
    }

    @SubscribeEvent
    public static void onRegisterRenderers(EntityRenderersEvent.RegisterRenderers event) {
        event.registerEntityRenderer(ModEntities.STUDIO_ACTOR.get(), StudioHumanoidRenderer::new);
    }

    /** Fires on every resource reload with a fresh context; rebuilds the renderer used for posed players/mobs. */
    @SubscribeEvent
    public static void onAddLayers(EntityRenderersEvent.AddLayers event) {
        StudioRenderHooks.setRenderer(new StudioHumanoidRenderer<LivingEntity>(event.getContext()));
    }

    private static synchronized void startBridge() {
        if (server != null) {
            return;
        }
        String modVersion = ModList.get().getModContainerById(McStudioBridge.MODID)
                .map(c -> c.getModInfo().getVersion().toString()).orElse("dev");
        server = new BridgeServer("127.0.0.1", Protocol.DEFAULT_PORT, STATE,
                new ClientPoseSink(REGISTRY, MODELS, TARGETS, STATE), modVersion, "client");
        // start() only schedules the bind on Netty's boss thread; the setup thread is not blocked.
        server.start().exceptionally(e -> {
            LOGGER.error("MC-Studio Bridge is disabled: could not open port {}. Is another instance running?",
                    Protocol.DEFAULT_PORT);
            return null;
        });
        Runtime.getRuntime().addShutdownHook(new Thread(ClientBridge::stopBridge, "mcsb-shutdown"));
    }

    public static synchronized void stopBridge() {
        if (server != null) {
            server.stop();
        }
    }

    public static synchronized BridgeServer server() {
        return server;
    }
}
