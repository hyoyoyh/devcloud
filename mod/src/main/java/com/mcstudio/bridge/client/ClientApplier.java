package com.mcstudio.bridge.client;

import com.mcstudio.bridge.McStudioBridge;
import com.mcstudio.bridge.TargetFinder;
import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.Target;
import com.mcstudio.bridge.state.BridgeState;

import net.minecraft.client.Minecraft;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.Rotations;
import net.minecraft.util.Mth;
import net.minecraft.world.entity.decoration.ArmorStand;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.common.EventBusSubscriber;
import net.neoforged.neoforge.client.event.ClientTickEvent;
import net.neoforged.neoforge.client.event.RenderFrameEvent;

/**
 * Applies the latest dashboard rotation on the client, once per rendered frame.
 * <p>
 * The server ticks at 20 Hz and entity data is synced at that rate at best, so driving the pose from the server
 * could never look smoother than 20 fps. Writing the client-side entity right before each frame renders gives
 * per-frame (60 fps+) updates. The pose is therefore visual only in Phase 1: the server copy is not changed.
 */
@EventBusSubscriber(modid = McStudioBridge.MODID, value = Dist.CLIENT)
public final class ClientApplier {
    private static ArmorStand cachedStand;

    private ClientApplier() {
    }

    /** Target lookup is a world query, so it runs at tick rate (20 Hz) rather than every frame. */
    @SubscribeEvent
    public static void onClientTick(ClientTickEvent.Post event) {
        Minecraft mc = Minecraft.getInstance();
        BridgeState state = McStudioBridge.STATE;
        if (mc.level == null || mc.player == null) {
            cachedStand = null;
            state.setTargetFound(false);
            return;
        }
        C2SPacket.SetHeadRot rot = state.latestRotation();
        Target target = rot == null ? Target.ARMOR_STAND : rot.target();
        if (target == Target.PLAYER) {
            state.setTargetFound(true);
            return;
        }
        cachedStand = TargetFinder.nearestArmorStand(mc.level, mc.player);
        state.setTargetFound(cachedStand != null);
    }

    @SubscribeEvent
    public static void onRenderFrame(RenderFrameEvent.Pre event) {
        BridgeState state = McStudioBridge.STATE;
        C2SPacket.SetHeadRot rot = state.latestRotation();
        Minecraft mc = Minecraft.getInstance();
        if (rot == null || mc.level == null || mc.player == null) {
            return;
        }
        switch (rot.target()) {
            case ARMOR_STAND -> {
                ArmorStand stand = cachedStand;
                if (stand == null || stand.isRemoved() || stand.level() != mc.level) {
                    return;
                }
                // Re-applied every frame so a stray server sync cannot leave a stale pose on screen.
                stand.setHeadPose(new Rotations(rot.x(), rot.y(), rot.z()));
                state.markApplied(rot.seq());
            }
            case PLAYER -> {
                // Only on new values, so the mouse still works while the dashboard is idle.
                if (state.markApplied(rot.seq())) {
                    applyToPlayer(mc.player, rot);
                }
            }
        }
    }

    private static void applyToPlayer(LocalPlayer player, C2SPacket.SetHeadRot rot) {
        float pitch = Mth.clamp(rot.x(), -90f, 90f);
        float yaw = rot.y();
        // Setting the previous-tick values too disables partial-tick interpolation, so the change shows this frame.
        player.setXRot(pitch);
        player.xRotO = pitch;
        player.setYRot(yaw);
        player.yRotO = yaw;
        player.setYHeadRot(yaw);
        player.yHeadRotO = yaw;
    }
}
