package com.mcstudio.bridge.client;

import java.util.UUID;

import com.mcstudio.bridge.entity.ModEntities;
import com.mcstudio.bridge.entity.StudioActorEntity;
import com.mcstudio.bridge.net.BridgeServer;
import com.mcstudio.bridge.pose.ActorTransform;
import com.mcstudio.bridge.pose.ModelIds;
import com.mcstudio.bridge.pose.PoseState;
import com.mcstudio.bridge.protocol.S2CPacket;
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
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.ResourceKey;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.level.ClipContext;
import net.minecraft.world.level.Level;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.HitResult;
import net.minecraft.world.phys.Vec3;

/**
 * Client-side {@code /mcsb} commands and singleplayer actor lifecycle helpers. Nothing here needs operator rights:
 * spawning/despawning/transforming talks to the integrated server directly, everything else only touches client memory.
 */
final class StudioCommands {
    private static final double RAYCAST_MAX_DIST = 32.0;
    private static final double FALLBACK_FORWARD_DIST = 3.5;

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

    /**
     * Spawns a StudioActorEntity on the integrated server (used by both `/mcsb actor spawn` and C2S SPAWN_ACTOR).
     * <ul>
     * <li>When {@code hasPos} is true: spawns at exact world coordinates {@code (x, y, z, yaw)}.</li>
     * <li>When {@code hasPos} is false: raycasts the local player's gaze up to 32 blocks and snaps onto the hit floor
     * surface (falling back to floor-snapped 3.5 blocks ahead if looking at the sky).</li>
     * </ul>
     */
    static boolean spawnActorAt(String modelId, boolean hasPos, double x, double y, double z, float yaw,
            String clientActorId) {
        return spawnActorAt(modelId, hasPos, x, y, z, yaw, clientActorId, false, 0.0, 0.0, 0.0);
    }

    static boolean spawnActorAt(String modelId, boolean hasPos, double x, double y, double z, float yaw,
            String clientActorId, boolean hasRay, double rayDirX, double rayDirY, double rayDirZ) {
        if (!ModelIds.isValid(modelId)) {
            return false;
        }
        Minecraft mc = Minecraft.getInstance();
        IntegratedServer server = mc.getSingleplayerServer();
        LocalPlayer player = mc.player;
        if (server == null || player == null || mc.level == null) {
            return false;
        }
        double sx;
        double sy;
        double sz;
        float syaw;
        if (hasRay && hasPos) {
            Vec3 origin = new Vec3(x, y, z);
            Vec3 dir = new Vec3(rayDirX, rayDirY, rayDirZ);
            double len = dir.length();
            if (len > 1e-6) {
                dir = dir.scale(1.0 / len);
            } else {
                dir = player.getLookAngle();
            }
            Vec3 end = origin.add(dir.scale(64.0));
            BlockHitResult hit = mc.level.clip(
                    new ClipContext(origin, end, ClipContext.Block.OUTLINE, ClipContext.Fluid.NONE, player));
            if (hit.getType() == HitResult.Type.BLOCK) {
                Vec3 loc = hit.getLocation();
                Direction face = hit.getDirection();
                if (face == Direction.UP) {
                    sx = loc.x;
                    sy = loc.y;
                    sz = loc.z;
                } else if (face == Direction.DOWN) {
                    sx = loc.x;
                    sy = loc.y - 1.8;
                    sz = loc.z;
                } else {
                    // Clicked a side wall: step 0.45 blocks out from the face and snap onto the floor below (or block top)
                    double ox = loc.x + face.getStepX() * 0.45;
                    double oz = loc.z + face.getStepZ() * 0.45;
                    BlockHitResult downHit = mc.level.clip(new ClipContext(
                            new Vec3(ox, loc.y + 0.5, oz),
                            new Vec3(ox, loc.y - 8.0, oz),
                            ClipContext.Block.OUTLINE, ClipContext.Fluid.NONE, player));
                    sx = ox;
                    sz = oz;
                    sy = downHit.getType() == HitResult.Type.BLOCK ? downHit.getLocation().y : hit.getBlockPos().getY() + 1.0;
                }
            } else {
                Vec3 fallback = origin.add(dir.scale(6.0));
                sx = fallback.x;
                sy = fallback.y;
                sz = fallback.z;
            }
            double dx = origin.x - sx;
            double dz = origin.z - sz;
            syaw = (Math.hypot(dx, dz) > 1e-4)
                    ? (float) Math.toDegrees(Math.atan2(-dx, dz))
                    : yaw;
        } else if (hasPos) {
            sx = x;
            sy = y;
            sz = z;
            syaw = yaw;
        } else {
            Vec3 snapped = raycastFloorPosition(player, mc.level);
            sx = snapped.x;
            sy = snapped.y;
            sz = snapped.z;
            double dx = player.getX() - sx;
            double dz = player.getZ() - sz;
            syaw = (Math.hypot(dx, dz) > 1e-4)
                    ? (float) Math.toDegrees(Math.atan2(-dx, dz))
                    : (player.getYRot() + 180f);
        }
        String tagId = clientActorId == null ? "" : clientActorId;
        ResourceKey<Level> dimension = player.level().dimension();

        server.execute(() -> {
            ServerLevel level = server.getLevel(dimension);
            StudioActorEntity actor = level == null ? null : ModEntities.STUDIO_ACTOR.get().create(level);
            if (actor == null) {
                return;
            }
            actor.moveTo(sx, sy, sz, syaw, 0);
            actor.setYHeadRot(syaw);
            actor.setYBodyRot(syaw);
            level.addFreshEntity(actor);
            UUID uuid = actor.getUUID();
            String actorName = actor.getName().getString();
            int slotId = ClientBridge.TARGETS.registerActor(uuid, actorName);
            ClientBridge.REGISTRY.setModel(uuid, modelId);
            ClientBridge.TARGETS.select(uuid, actorName);
            BridgeServer bridge = ClientBridge.server();
            if (bridge != null) {
                bridge.broadcast(new S2CPacket.ActorSpawned(
                        tagId, uuid.toString(), slotId, sx, sy, sz, syaw, actorName));
            }
        });
        return true;
    }

    /**
     * Despawns a {@code StudioActorEntity} on the integrated server and clears its pose/slot mapping.
     * Never discards the local player or non-studio entities.
     */
    static boolean despawnActor(UUID uuid) {
        if (uuid == null || uuid.equals(ClientBridge.TARGETS.localPlayer())) {
            return false;
        }
        ClientBridge.REGISTRY.remove(uuid);
        ClientBridge.TARGETS.unregisterActor(uuid);

        Minecraft mc = Minecraft.getInstance();
        IntegratedServer server = mc.getSingleplayerServer();
        if (server == null) {
            return false;
        }
        server.execute(() -> {
            for (ServerLevel level : server.getAllLevels()) {
                Entity entity = level.getEntity(uuid);
                if (entity instanceof StudioActorEntity actor) {
                    actor.discard();
                    return;
                }
            }
        });
        return true;
    }

    /**
     * Synchronizes world position and rotation of a {@code StudioActorEntity} on both the client and integrated server.
     * Non-studio entities (e.g. local player) are not teleported; their render scale still applies via {@link PoseState}.
     */
    static void applyActorTransform(UUID uuid, ActorTransform tf) {
        if (uuid == null || tf == null || uuid.equals(ClientBridge.TARGETS.localPlayer())) {
            return;
        }
        Minecraft mc = Minecraft.getInstance();
        Entity clientEntity = ClientEvents.findLoaded(mc, uuid);
        if (clientEntity instanceof StudioActorEntity clientActor) {
            clientActor.setPos(tf.x(), tf.y(), tf.z());
            clientActor.setYRot(tf.yaw());
            clientActor.setXRot(tf.pitch());
            clientActor.setYBodyRot(tf.bodyYaw());
            clientActor.setYHeadRot(tf.yaw());
        }
        IntegratedServer server = mc.getSingleplayerServer();
        if (server != null) {
            server.execute(() -> {
                for (ServerLevel level : server.getAllLevels()) {
                    Entity entity = level.getEntity(uuid);
                    if (entity instanceof StudioActorEntity serverActor) {
                        serverActor.moveTo(tf.x(), tf.y(), tf.z(), tf.yaw(), tf.pitch());
                        serverActor.setYBodyRot(tf.bodyYaw());
                        serverActor.setYHeadRot(tf.yaw());
                        return;
                    }
                }
            });
        }
    }

    /**
     * Casts a ray along the player's gaze (up to {@link #RAYCAST_MAX_DIST} blocks) and snaps the result to a floor
     * surface so newly spawned actors stand cleanly on blocks/slabs instead of floating or clipping into walls.
     */
    private static Vec3 raycastFloorPosition(LocalPlayer player, Level level) {
        Vec3 eye = player.getEyePosition(1.0f);
        Vec3 look = player.getViewVector(1.0f);
        Vec3 end = eye.add(look.scale(RAYCAST_MAX_DIST));
        BlockHitResult hit = level.clip(new ClipContext(
                eye, end, ClipContext.Block.COLLIDER, ClipContext.Fluid.NONE, player));

        if (hit.getType() == HitResult.Type.BLOCK) {
            Vec3 loc = hit.getLocation();
            Direction face = hit.getDirection();
            if (face == Direction.UP) {
                return loc;
            }
            BlockPos adj = hit.getBlockPos().relative(face);
            double ax = adj.getX() + 0.5;
            double az = adj.getZ() + 0.5;
            double floorY = snapDownToFloor(level, player, ax, adj.getY() + 0.9, az, adj.getY());
            return new Vec3(ax, floorY, az);
        }

        Vec3 horizLook = Vec3.directionFromRotation(0, player.getYRot());
        double fx = player.getX() + horizLook.x * FALLBACK_FORWARD_DIST;
        double fz = player.getZ() + horizLook.z * FALLBACK_FORWARD_DIST;
        double floorY = snapDownToFloor(level, player, fx, player.getY() + 4.0, fz, player.getY());
        return new Vec3(fx, floorY, fz);
    }

    private static double snapDownToFloor(Level level, Entity context, double x, double startY, double z,
            double fallbackY) {
        Vec3 top = new Vec3(x, startY, z);
        Vec3 bottom = new Vec3(x, startY - 16.0, z);
        BlockHitResult down = level.clip(new ClipContext(
                top, bottom, ClipContext.Block.COLLIDER, ClipContext.Fluid.NONE, context));
        if (down.getType() == HitResult.Type.BLOCK) {
            return down.getLocation().y;
        }
        return fallbackY;
    }

    private static int spawnActor(CommandContext<CommandSourceStack> ctx, String modelId) throws CommandSyntaxException {
        if (!ModelIds.isValid(modelId)) {
            throw BAD_MODEL.create();
        }
        if (!spawnActorAt(modelId, false, 0, 0, 0, 0, "")) {
            throw NOT_SINGLEPLAYER.create();
        }
        ctx.getSource().sendSuccess(() -> Component.literal("스튜디오 액터를 시선 위치에 생성하고 선택했습니다 (" + modelId + ")"), false);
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
        ClientBridge.TARGETS.registerActor(picked.getUUID(), name);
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
                : String.format("Bridge: ws://127.0.0.1:25580 | 클라이언트 %d | 수신 %d Hz | 렌더 반영 %d Hz | 대상 %s | 모델 %s | 등록된 포즈 %d | 활성 액터 %d",
                        server.clientCount(), state.rxHz(), state.applyHz(), state.targetDesc(),
                        pose == null ? "-" : pose.modelId(), ClientBridge.REGISTRY.size(), state.actors().size());
        ctx.getSource().sendSuccess(() -> Component.literal(text), false);
        return 1;
    }
}
