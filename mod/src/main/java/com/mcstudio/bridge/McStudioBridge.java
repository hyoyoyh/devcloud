package com.mcstudio.bridge;

import org.slf4j.Logger;

import com.mcstudio.bridge.net.BridgeServer;
import com.mcstudio.bridge.protocol.Protocol;
import com.mcstudio.bridge.server.BridgeCommand;
import com.mcstudio.bridge.server.ServerApplier;
import com.mcstudio.bridge.state.BridgeState;
import com.mojang.logging.LogUtils;

import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.ModContainer;
import net.neoforged.fml.common.Mod;
import net.neoforged.fml.event.lifecycle.FMLCommonSetupEvent;
import net.neoforged.fml.loading.FMLEnvironment;
import net.neoforged.neoforge.common.NeoForge;

@Mod(McStudioBridge.MODID)
public final class McStudioBridge {
    public static final String MODID = "mcstudio_bridge";
    private static final Logger LOGGER = LogUtils.getLogger();

    /** Shared by the Netty threads and the game threads; see {@link BridgeState}. */
    public static final BridgeState STATE = new BridgeState();
    private static BridgeServer server;

    public McStudioBridge(IEventBus modEventBus, ModContainer modContainer) {
        String modVersion = modContainer.getModInfo().getVersion().toString();
        modEventBus.addListener(FMLCommonSetupEvent.class, event -> startBridge(modVersion));

        NeoForge.EVENT_BUS.addListener(BridgeCommand::register);
        if (FMLEnvironment.dist == Dist.DEDICATED_SERVER) {
            // On a physical client, ClientApplier applies every render frame instead (see its javadoc).
            ServerApplier.register(NeoForge.EVENT_BUS);
        }
    }

    /**
     * Starts the WebSocket server once per JVM. In singleplayer the client and the integrated server share a JVM,
     * so the server is tied to the mod's lifetime rather than to a world, and survives switching worlds.
     */
    private static synchronized void startBridge(String modVersion) {
        if (server != null) {
            return;
        }
        String side = FMLEnvironment.dist.isClient() ? "client" : "dedicated";
        server = new BridgeServer("127.0.0.1", Protocol.DEFAULT_PORT, STATE, modVersion, side);
        // start() only schedules the bind on Netty's boss thread; the loading thread is not blocked.
        server.start().exceptionally(e -> {
            LOGGER.error("MC-Studio Bridge is disabled: could not open port {}. Is another instance running?",
                    Protocol.DEFAULT_PORT);
            return null;
        });
        Runtime.getRuntime().addShutdownHook(new Thread(McStudioBridge::stopBridge, "mcsb-shutdown"));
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
