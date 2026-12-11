package com.mcstudio.bridge.client.render;

import java.util.UUID;

import com.mcstudio.bridge.McStudioBridge;
import com.mcstudio.bridge.client.ClientBridge;
import com.mcstudio.bridge.pose.PoseState;

import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.player.Player;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.EventPriority;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.common.EventBusSubscriber;
import net.neoforged.neoforge.client.event.RenderLivingEvent;
import net.neoforged.neoforge.client.event.RenderPlayerEvent;

/**
 * Routes every posed entity into {@link StudioHumanoidRenderer}.
 * <p>
 * Players (including {@code Minecraft.getInstance().player} in third person) are caught at
 * {@link RenderPlayerEvent.Pre}, before {@code PlayerRenderer} does anything; every other living entity at
 * {@link RenderLivingEvent.Pre}. The vanilla render is cancelled and the same entity is drawn again by the studio
 * renderer within the same frame, at the pose stack the dispatcher already set up. Entities without a registry
 * entry are left untouched.
 */
@EventBusSubscriber(modid = McStudioBridge.MODID, value = Dist.CLIENT)
public final class StudioRenderHooks {
    private static StudioHumanoidRenderer<LivingEntity> renderer;

    private StudioRenderHooks() {
    }

    public static void setRenderer(StudioHumanoidRenderer<LivingEntity> studioRenderer) {
        renderer = studioRenderer;
    }

    @SubscribeEvent(priority = EventPriority.HIGH)
    public static void onRenderPlayer(RenderPlayerEvent.Pre event) {
        Player player = event.getEntity();
        if (renderer == null || ClientBridge.REGISTRY.get(player.getUUID()) == null) {
            return;
        }
        event.setCanceled(true);
        renderer.render(player, player.getYRot(), event.getPartialTick(), event.getPoseStack(),
                event.getMultiBufferSource(), event.getPackedLight());
    }

    @SubscribeEvent(priority = EventPriority.HIGH)
    public static void onRenderLiving(RenderLivingEvent.Pre<?, ?> event) {
        LivingEntity entity = event.getEntity();
        // Players are handled above; the studio renderer itself also fires this event and must pass through.
        if (renderer == null || entity instanceof Player || event.getRenderer() instanceof StudioHumanoidRenderer) {
            return;
        }
        if (ClientBridge.REGISTRY.get(entity.getUUID()) == null) {
            return;
        }
        event.setCanceled(true);
        renderer.render(entity, entity.getYRot(), event.getPartialTick(), event.getPoseStack(),
                event.getMultiBufferSource(), event.getPackedLight());
    }

    /** Counts a new pose reaching the screen for the dashboard's applyHz (dashboard targets only). */
    static void markRendered(UUID uuid, PoseState pose) {
        if (pose != null && pose.seq() > 0 && ClientBridge.TARGETS.isTarget(uuid)) {
            ClientBridge.STATE.markApplied(pose.seq());
        }
    }
}
