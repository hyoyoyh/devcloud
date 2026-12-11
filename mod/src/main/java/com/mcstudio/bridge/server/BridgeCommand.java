package com.mcstudio.bridge.server;

import com.mcstudio.bridge.McStudioBridge;
import com.mcstudio.bridge.TargetFinder;
import com.mcstudio.bridge.net.BridgeServer;
import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.Protocol;
import com.mcstudio.bridge.state.BridgeState;
import com.mojang.brigadier.context.CommandContext;

import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.Commands;
import net.minecraft.network.chat.Component;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.decoration.ArmorStand;
import net.minecraft.world.phys.Vec3;
import net.neoforged.neoforge.event.RegisterCommandsEvent;

/** {@code /mcsb spawn} places a test armor stand; {@code /mcsb status} prints bridge stats. */
public final class BridgeCommand {
    private BridgeCommand() {
    }

    public static void register(RegisterCommandsEvent event) {
        event.getDispatcher().register(Commands.literal("mcsb")
                .requires(source -> source.hasPermission(2))
                .then(Commands.literal("spawn").executes(BridgeCommand::spawn))
                .then(Commands.literal("status").executes(BridgeCommand::status)));
    }

    private static int spawn(CommandContext<CommandSourceStack> ctx) {
        CommandSourceStack source = ctx.getSource();
        ServerLevel level = source.getLevel();
        Vec3 look = Vec3.directionFromRotation(0, source.getRotation().y);
        Vec3 pos = source.getPosition().add(look.scale(2.5));
        ArmorStand stand = new ArmorStand(level, pos.x, pos.y, pos.z);
        // Face the player who ran the command.
        stand.setYRot(source.getRotation().y + 180f);
        stand.setCustomName(Component.literal(TargetFinder.TARGET_NAME));
        stand.setCustomNameVisible(true);
        stand.setShowArms(true);
        stand.setNoGravity(true);
        level.addFreshEntity(stand);
        source.sendSuccess(() -> Component.literal("MC-Studio Bridge test armor stand spawned"), true);
        return 1;
    }

    private static int status(CommandContext<CommandSourceStack> ctx) {
        BridgeServer server = McStudioBridge.server();
        BridgeState state = McStudioBridge.STATE;
        C2SPacket.SetHeadRot rot = state.latestRotation();
        String text = server == null || !server.isRunning()
                ? "Bridge: not running (port " + Protocol.DEFAULT_PORT + ")"
                : String.format("Bridge: ws://127.0.0.1:%d | clients %d | rx %d Hz | apply %d Hz | target %s | last %s",
                        Protocol.DEFAULT_PORT, server.clientCount(), state.rxHz(), state.applyHz(),
                        state.targetFound() ? "found" : "missing", rot == null ? "-" : rot);
        ctx.getSource().sendSuccess(() -> Component.literal(text), false);
        return 1;
    }
}
