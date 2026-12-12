package com.mcstudio.bridge.client;

import java.util.UUID;

import com.mcstudio.bridge.McStudioBridge;
import com.mcstudio.bridge.protocol.S2CPacket;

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
     * Reports whether the selected entity is loaded (STATUS.targetFound / targetDesc) and where it is (STATUS.anchor,
     * which the dashboard uses to draw the camera path around the model). Runs at 20 Hz.
     */
    @SubscribeEvent
    public static void onClientTick(ClientTickEvent.Post event) {
        Minecraft mc = Minecraft.getInstance();
        UUID selected = ClientBridge.TARGETS.selected();
        if (selected == null) {
            ClientBridge.STATE.setTarget(false, "선택 없음 (/mcsb actor spawn 또는 /mcsb select)");
            ClientBridge.STATE.setAnchor(null);
            return;
        }
        Entity entity = findLoaded(mc, selected);
        ClientBridge.STATE.setAnchor(entity == null ? null : new S2CPacket.Anchor(entity.getX(), entity.getY(),
                entity.getZ(), entity instanceof LivingEntity living ? living.yBodyRot : entity.getYRot()));
        String name = entity != null ? entity.getName().getString() : ClientBridge.TARGETS.selectedName();
        ClientBridge.STATE.setTarget(entity != null, entity != null ? name : name + " (로드되지 않음)");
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
