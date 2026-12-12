package com.mcstudio.bridge.client.camera;

import org.lwjgl.glfw.GLFW;

import com.mcstudio.bridge.McStudioBridge;
import com.mcstudio.bridge.client.ClientBridge;
import com.mcstudio.bridge.net.BridgeServer;
import com.mcstudio.bridge.protocol.CameraPose;
import com.mcstudio.bridge.protocol.S2CPacket;
import com.mojang.blaze3d.platform.InputConstants;

import net.minecraft.client.Camera;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.network.chat.Component;
import net.minecraft.util.Mth;
import net.minecraft.world.phys.Vec3;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.common.EventBusSubscriber;
import net.neoforged.neoforge.client.event.ClientTickEvent;
import net.neoforged.neoforge.client.event.RegisterKeyMappingsEvent;

/**
 * F9 (rebindable under Controls): sends the current view (position, rotation, FOV) to the dashboard, which keys it on
 * the camera track at its playhead. Only captures values; the keyframing happens on the web side.
 */
@EventBusSubscriber(modid = McStudioBridge.MODID, value = Dist.CLIENT)
public final class CameraSnapshotKey {
    public static final KeyMapping SNAPSHOT = new KeyMapping("key.mcstudio_bridge.camera_snapshot",
            InputConstants.Type.KEYSYM, GLFW.GLFW_KEY_F9, "key.categories.mcstudio_bridge");

    private CameraSnapshotKey() {
    }

    @SubscribeEvent
    public static void onRegisterKeys(RegisterKeyMappingsEvent event) {
        event.register(SNAPSHOT);
    }

    @SubscribeEvent
    public static void onClientTick(ClientTickEvent.Post event) {
        while (SNAPSHOT.consumeClick()) {
            snapshot(Minecraft.getInstance());
        }
    }

    private static void snapshot(Minecraft mc) {
        Camera camera = mc.gameRenderer.getMainCamera();
        if (mc.player == null || !camera.isInitialized()) {
            return;
        }
        Vec3 pos = camera.getPosition();
        float fov = Mth.clamp(VirtualCameraCapture.lastMainFov(), CameraPose.MIN_FOV, CameraPose.MAX_FOV);
        CameraPose pose = new CameraPose(pos.x, pos.y, pos.z, Mth.wrapDegrees(camera.getYRot()), camera.getXRot(),
                camera.getRoll(), fov);
        BridgeServer server = ClientBridge.server();
        boolean sent = server != null && server.clientCount() > 0;
        if (sent) {
            server.broadcast(new S2CPacket.CameraSnapshot(pose));
        }
        mc.player.displayClientMessage(sent
                ? Component.translatable("message.mcstudio_bridge.camera_snapshot",
                        String.format("%.1f %.1f %.1f", pos.x, pos.y, pos.z), String.format("%.0f", fov))
                : Component.translatable("message.mcstudio_bridge.no_dashboard"), true);
    }
}
