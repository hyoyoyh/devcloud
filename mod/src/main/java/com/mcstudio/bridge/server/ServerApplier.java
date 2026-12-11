package com.mcstudio.bridge.server;

import java.util.ArrayList;
import java.util.List;

import com.mcstudio.bridge.McStudioBridge;
import com.mcstudio.bridge.TargetFinder;
import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.Target;
import com.mcstudio.bridge.state.BridgeState;

import net.minecraft.core.Rotations;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.decoration.ArmorStand;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.neoforge.event.server.ServerStoppedEvent;
import net.neoforged.neoforge.event.tick.ServerTickEvent;

/**
 * Dedicated-server fallback: applies the rotation on the server tick (20 Hz) to every loaded armor stand named
 * {@value TargetFinder#TARGET_NAME}; vanilla entity sync then carries it to players. Not 60 fps by design.
 */
public final class ServerApplier {
    private static final int RESCAN_INTERVAL_TICKS = 20;

    private static final List<ArmorStand> targets = new ArrayList<>();
    private static int ticksUntilRescan;

    private ServerApplier() {
    }

    public static void register(IEventBus gameBus) {
        gameBus.addListener(ServerApplier::onServerTick);
        gameBus.addListener(ServerStoppedEvent.class, event -> McStudioBridge.stopBridge());
    }

    private static void onServerTick(ServerTickEvent.Post event) {
        BridgeState state = McStudioBridge.STATE;
        if (--ticksUntilRescan <= 0) {
            ticksUntilRescan = RESCAN_INTERVAL_TICKS;
            rescan(event.getServer());
            state.setTargetFound(!targets.isEmpty());
        }
        C2SPacket.SetHeadRot rot = state.latestRotation();
        if (rot == null || rot.target() != Target.ARMOR_STAND || !state.markApplied(rot.seq())) {
            return;
        }
        Rotations pose = new Rotations(rot.x(), rot.y(), rot.z());
        for (ArmorStand stand : targets) {
            if (!stand.isRemoved()) {
                stand.setHeadPose(pose);
            }
        }
    }

    private static void rescan(MinecraftServer server) {
        targets.clear();
        for (ServerLevel level : server.getAllLevels()) {
            targets.addAll(level.getEntities(EntityType.ARMOR_STAND, TargetFinder::isNamedTarget));
        }
    }
}
