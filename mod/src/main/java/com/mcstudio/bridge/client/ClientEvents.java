package com.mcstudio.bridge.client;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.mcstudio.bridge.McStudioBridge;
import com.mcstudio.bridge.client.camera.RenderCompat;
import com.mcstudio.bridge.entity.StudioActorEntity;
import com.mcstudio.bridge.pose.ActorTransform;
import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.S2CPacket;
import com.mcstudio.bridge.state.BridgeState;
import com.mcstudio.bridge.video.OfflineVideoExporter;

import net.minecraft.client.Minecraft;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.common.EventBusSubscriber;
import net.neoforged.neoforge.client.event.ClientTickEvent;
import net.neoforged.neoforge.client.event.RegisterClientCommandsEvent;

@EventBusSubscriber(modid = McStudioBridge.MODID, value = Dist.CLIENT)
public final class ClientEvents {
    private ClientEvents() {
    }

    @SubscribeEvent
    public static void onRegisterClientCommands(RegisterClientCommandsEvent event) {
        StudioCommands.register(event.getDispatcher());
    }

    /**
     * Reports whether the selected entity is loaded (STATUS.targetFound / targetDesc), reports all loaded studio
     * actors' world transforms (STATUS.actors), applies client-side world time/weather locks, and drains command
     * queues (UPDATE_TEXTURE, TOGGLE_SHADER, START_EXPORT, SPAWN_ACTOR, DESPAWN_ACTOR, SET_ACTOR_TRANSFORM).
     * Runs at 20 Hz.
     */
    @SubscribeEvent
    public static void onClientTick(ClientTickEvent.Post event) {
        Minecraft mc = Minecraft.getInstance();

        // 1. Apply client-side World Time & Weather lock (SET_WORLD_ENV)
        BridgeState.WorldEnv env = ClientBridge.STATE.worldEnv();
        if (env != null && mc.level != null) {
            if (env.lockTime()) {
                mc.level.setDayTime(env.timeOfDay());
            }
            float rain = env.weather() >= 1 ? 1.0f : 0.0f;
            float thunder = env.weather() >= 2 ? 1.0f : 0.0f;
            mc.level.setRainLevel(rain);
            mc.level.setThunderLevel(thunder);
        }

        // 2. Apply pending Iris shader toggle (TOGGLE_SHADER)
        Boolean shaderReq = ClientBridge.STATE.pollShaderToggle();
        if (shaderReq != null) {
            RenderCompat.setIrisShadersEnabled(shaderReq);
        }

        // 3. Apply pending edited PNG textures (UPDATE_TEXTURE)
        C2SPacket.UpdateTexture tex;
        while ((tex = ClientBridge.STATE.pollTextureUpdate()) != null) {
            ClientTextureRegistry.apply(tex.textureId(), tex.pngData());
        }

        // 4. Start pending offline video export (START_EXPORT)
        C2SPacket.StartExport exportReq = ClientBridge.STATE.pollExport();
        if (exportReq != null) {
            OfflineVideoExporter.start(mc.gameDirectory.toPath().resolve("mcstudio_exports"), exportReq);
        }

        // 4b. Spawn StudioActorEntity requests from the web dashboard (SPAWN_ACTOR)
        C2SPacket.SpawnActor spawnReq;
        while ((spawnReq = ClientBridge.STATE.pollSpawnActor()) != null) {
            StudioCommands.spawnActorAt(spawnReq.modelId(), spawnReq.hasPosition(),
                    spawnReq.x(), spawnReq.y(), spawnReq.z(), spawnReq.yaw(), spawnReq.clientActorId(),
                    spawnReq.hasRay(), spawnReq.rayDirX(), spawnReq.rayDirY(), spawnReq.rayDirZ());
        }

        // 4c. Despawn StudioActorEntity requests from the web dashboard (DESPAWN_ACTOR)
        C2SPacket.DespawnActor despawnReq;
        while ((despawnReq = ClientBridge.STATE.pollDespawnActor()) != null) {
            UUID uuid = ClientBridge.TARGETS.resolve(despawnReq.target());
            StudioCommands.despawnActor(uuid);
        }

        // 4d. Apply pending actor world transform updates (SET_ACTOR_TRANSFORM)
        Map<UUID, ActorTransform> transforms = ClientBridge.STATE.drainPendingTransforms();
        for (Map.Entry<UUID, ActorTransform> entry : transforms.entrySet()) {
            StudioCommands.applyActorTransform(entry.getKey(), entry.getValue());
        }

        // 5. Collect live world transforms of all loaded StudioActorEntities (+ tracked entities) for STATUS.actors
        List<S2CPacket.ActorInfo> loadedActors = new ArrayList<>();
        if (mc.level != null) {
            for (Entity entity : mc.level.entitiesForRendering()) {
                if (entity instanceof StudioActorEntity studioActor) {
                    String actorName = studioActor.getName().getString();
                    int slotId = ClientBridge.TARGETS.registerActor(studioActor.getUUID(), actorName);
                    loadedActors.add(new S2CPacket.ActorInfo(
                            studioActor.getUUID().toString(),
                            slotId,
                            studioActor.getX(),
                            studioActor.getY(),
                            studioActor.getZ(),
                            studioActor.getYRot(),
                            studioActor.getXRot(),
                            studioActor.yBodyRot,
                            actorName));
                } else {
                    Integer slotId = ClientBridge.TARGETS.slotOf(entity.getUUID());
                    if (slotId != null) {
                        float bodyYaw = entity instanceof LivingEntity living ? living.yBodyRot : entity.getYRot();
                        loadedActors.add(new S2CPacket.ActorInfo(
                                entity.getUUID().toString(),
                                slotId,
                                entity.getX(),
                                entity.getY(),
                                entity.getZ(),
                                entity.getYRot(),
                                entity.getXRot(),
                                bodyYaw,
                                entity.getName().getString()));
                    }
                }
            }
        }
        ClientBridge.STATE.setActors(loadedActors);

        // 6. Anchor & target status reporting
        // Fallback anchor to the local player when no custom actor is selected/loaded so the in-game camera
        // viewport spawns in front of the player instead of underground at world origin (0, 1.9, -3.5).
        UUID selected = ClientBridge.TARGETS.selected();
        if (selected == null) {
            ClientBridge.STATE.setTarget(false, "선택 없음 (/mcsb actor spawn 또는 /mcsb select)");
            ClientBridge.STATE.setAnchor(anchorOf(mc.player));
            return;
        }
        Entity entity = findLoaded(mc, selected);
        Entity anchorEntity = entity != null ? entity : mc.player;
        ClientBridge.STATE.setAnchor(anchorOf(anchorEntity));
        String name = entity != null ? entity.getName().getString() : ClientBridge.TARGETS.selectedName();
        ClientBridge.STATE.setTarget(entity != null, entity != null ? name : name + " (로드되지 않음)");
    }

    private static S2CPacket.Anchor anchorOf(Entity entity) {
        if (entity == null) {
            return null;
        }
        return new S2CPacket.Anchor(entity.getX(), entity.getY(), entity.getZ(),
                entity instanceof LivingEntity living ? living.yBodyRot : entity.getYRot());
    }

    static Entity findLoaded(Minecraft mc, UUID uuid) {
        if (mc.level == null) {
            return null;
        }
        for (Entity entity : mc.level.entitiesForRendering()) {
            if (entity.getUUID().equals(uuid)) {
                return entity;
            }
        }
        return null;
    }
}
