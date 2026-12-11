package com.mcstudio.bridge.client;

import java.util.UUID;

import com.mcstudio.bridge.entity.ModEntities;
import com.mcstudio.bridge.entity.StudioActorEntity;
import com.mcstudio.bridge.pose.ModelIds;
import com.mcstudio.bridge.pose.PoseState;
import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.arguments.StringArgumentType;
import com.mojang.brigadier.context.CommandContext;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import com.mojang.brigadier.exceptions.SimpleCommandExceptionType;

import net.minecraft.client.Minecraft;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.client.server.IntegratedServer;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.Commands;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.ResourceKey;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.level.Level;
import net.minecraft.world.phys.Vec3;

/**
 * Client-side {@code /mcsb} commands. Nothing here needs operator rights: spawning talks to the integrated
 * server directly, everything else only touches client memory.
 */
final class StudioCommands {
    private static final SimpleCommandExceptionType NOT_SINGLEPLAYER =
            new SimpleCommandExceptionType(Component.literal("싱글플레이 월드에서만 사용할 수 있습니다."));
    private static final SimpleCommandExceptionType BAD_MODEL = new SimpleCommandExceptionType(
            Component.literal("모델 ID 형식: player | player:<이름> | bbmodel:<id>"));
    private static final SimpleCommandExceptionType NOTHING_TO_SELECT = new SimpleCommandExceptionType(
            Component.literal("조준한 생물이나 32블록 안의 스튜디오 액터가 없습니다."));
    private static final SimpleCommandExceptionType NO_SELECTION =
            new SimpleCommandExceptionType(Component.literal("선택된 엔티티가 없습니다."));

    private StudioCommands() {
    }

    static void register(CommandDispatcher<CommandSourceStack> dispatcher) {
        dispatcher.register(Commands.literal("mcsb")
                .then(Commands.literal("actor").then(Commands.literal("spawn")
                        .executes(ctx -> spawnActor(ctx, ModelIds.PLAYER))
                        .then(Commands.argument("model", StringArgumentType.greedyString())
                                .executes(ctx -> spawnActor(ctx, StringArgumentType.getString(ctx, "model"))))))
                .then(Commands.literal("select").executes(StudioCommands::select))
                .then(Commands.literal("model").then(Commands.argument("model", StringArgumentType.greedyString())
                        .executes(StudioCommands::setModel)))
                .then(Commands.literal("clear")
                        .executes(ctx -> clear(ctx, false))
                        .then(Commands.literal("player").executes(ctx -> clear(ctx, true))))
                .then(Commands.literal("status").executes(StudioCommands::status)));
    }

    private static int spawnActor(CommandContext<CommandSourceStack> ctx, String modelId) throws CommandSyntaxException {
        if (!ModelIds.isValid(modelId)) {
            throw BAD_MODEL.create();
        }
        Minecraft mc = Minecraft.getInstance();
        IntegratedServer server = mc.getSingleplayerServer();
        LocalPlayer player = mc.player;
        if (server == null || player == null) {
            throw NOT_SINGLEPLAYER.create();
        }
        Vec3 look = Vec3.directionFromRotation(0, player.getYRot());
        Vec3 pos = player.position().add(look.scale(2.5));
        float yaw = player.getYRot() + 180f;
        ResourceKey<Level> dimension = player.level().dimension();

        // Entities live on the integrated server; hop onto its thread to create one.
        server.execute(() -> {
            ServerLevel level = server.getLevel(dimension);
            StudioActorEntity actor = level == null ? null : ModEntities.STUDIO_ACTOR.get().create(level);
            if (actor == null) {
                return;
            }
            actor.moveTo(pos.x, pos.y, pos.z, yaw, 0);
            actor.setYHeadRot(yaw);
            actor.setYBodyRot(yaw);
            level.addFreshEntity(actor);
            UUID uuid = actor.getUUID();
            ClientBridge.REGISTRY.setModel(uuid, modelId);
            ClientBridge.TARGETS.select(uuid, actor.getName().getString());
        });
        ctx.getSource().sendSuccess(() -> Component.literal("스튜디오 액터를 생성하고 선택했습니다 (" + modelId + ")"), false);
        return 1;
    }

    private static int select(CommandContext<CommandSourceStack> ctx) throws CommandSyntaxException {
        Minecraft mc = Minecraft.getInstance();
        Entity picked = mc.crosshairPickEntity;
        if (!(picked instanceof LivingEntity)) {
            picked = nearestActor(mc);
        }
        if (picked == null) {
            throw NOTHING_TO_SELECT.create();
        }
        String name = picked.getName().getString();
        ClientBridge.TARGETS.select(picked.getUUID(), name);
        ctx.getSource().sendSuccess(() -> Component.literal("선택: " + name), false);
        return 1;
    }

    private static Entity nearestActor(Minecraft mc) {
        if (mc.level == null || mc.player == null) {
            return null;
        }
        Entity best = null;
        double bestDist = 32 * 32;
        for (Entity e : mc.level.entitiesForRendering()) {
            if (e instanceof StudioActorEntity && e.distanceToSqr(mc.player) < bestDist) {
                best = e;
                bestDist = e.distanceToSqr(mc.player);
            }
        }
        return best;
    }

    private static int setModel(CommandContext<CommandSourceStack> ctx) throws CommandSyntaxException {
        String modelId = StringArgumentType.getString(ctx, "model");
        if (!ModelIds.isValid(modelId)) {
            throw BAD_MODEL.create();
        }
        UUID selected = ClientBridge.TARGETS.selected();
        if (selected == null) {
            throw NO_SELECTION.create();
        }
        ClientBridge.REGISTRY.setModel(selected, modelId);
        ctx.getSource().sendSuccess(() -> Component.literal("모델 변경: " + modelId), false);
        return 1;
    }

    private static int clear(CommandContext<CommandSourceStack> ctx, boolean player) throws CommandSyntaxException {
        UUID uuid = player ? ClientBridge.TARGETS.localPlayer() : ClientBridge.TARGETS.selected();
        if (uuid == null) {
            throw NO_SELECTION.create();
        }
        ClientBridge.REGISTRY.remove(uuid);
        ctx.getSource().sendSuccess(() -> Component.literal("포즈를 지웠습니다 (바닐라 렌더링으로 복귀)"), false);
        return 1;
    }

    private static int status(CommandContext<CommandSourceStack> ctx) {
        var server = ClientBridge.server();
        var state = ClientBridge.STATE;
        UUID selected = ClientBridge.TARGETS.selected();
        PoseState pose = selected == null ? null : ClientBridge.REGISTRY.get(selected);
        String text = server == null || !server.isRunning()
                ? "Bridge: 실행 중 아님"
                : String.format("Bridge: ws://127.0.0.1:25580 | 클라이언트 %d | 수신 %d Hz | 렌더 반영 %d Hz | 대상 %s | 모델 %s | 등록된 포즈 %d",
                        server.clientCount(), state.rxHz(), state.applyHz(), state.targetDesc(),
                        pose == null ? "-" : pose.modelId(), ClientBridge.REGISTRY.size());
        ctx.getSource().sendSuccess(() -> Component.literal(text), false);
        return 1;
    }
}
