package com.mcstudio.bridge.client.camera;

import java.util.Map;

import org.lwjgl.glfw.GLFW;

import com.mcstudio.bridge.McStudioBridge;
import com.mcstudio.bridge.client.ClientBridge;
import com.mcstudio.bridge.net.BridgeServer;
import com.mcstudio.bridge.protocol.CameraPose;
import com.mcstudio.bridge.protocol.S2CPacket;
import com.mojang.blaze3d.platform.InputConstants;

import net.minecraft.ChatFormatting;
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
 * In-game capture hotkeys (rebindable under Controls):
 * - F9: sends a single camera snapshot keyframe to the dashboard at the current playhead.
 * - F7: starts/stops Replay Recording — configurable countdown (default 3s), then sends a keyframe every tick (20Hz)
 *       containing the main camera pose, the local player transform and its vanilla limb angles
 *       ({@link ReplayLimbSampler}) until F7 is pressed again.
 */
@EventBusSubscriber(modid = McStudioBridge.MODID, value = Dist.CLIENT)
public final class CameraSnapshotKey {
    public static final KeyMapping SNAPSHOT = new KeyMapping("key.mcstudio_bridge.camera_snapshot",
            InputConstants.Type.KEYSYM, GLFW.GLFW_KEY_F9, "key.categories.mcstudio_bridge");
    public static final KeyMapping REPLAY_RECORD = new KeyMapping("key.mcstudio_bridge.replay_record",
            InputConstants.Type.KEYSYM, GLFW.GLFW_KEY_F7, "key.categories.mcstudio_bridge");

    private enum ReplayPhase {
        IDLE, COUNTDOWN, RECORDING
    }

    private static ReplayPhase replayPhase = ReplayPhase.IDLE;
    private static int countdownTicks = 0;
    private static int recordedTicks = 0;

    private CameraSnapshotKey() {
    }

    @SubscribeEvent
    public static void onRegisterKeys(RegisterKeyMappingsEvent event) {
        event.register(SNAPSHOT);
        event.register(REPLAY_RECORD);
    }

    @SubscribeEvent
    public static void onClientTick(ClientTickEvent.Post event) {
        Minecraft mc = Minecraft.getInstance();
        while (SNAPSHOT.consumeClick()) {
            snapshot(mc);
        }
        while (REPLAY_RECORD.consumeClick()) {
            toggleReplay(mc);
        }
        tickReplay(mc);
    }

    private static CameraPose readCameraPose(Minecraft mc) {
        Camera camera = mc.gameRenderer.getMainCamera();
        Vec3 pos = camera.getPosition();
        float fov = Mth.clamp(VirtualCameraCapture.lastMainFov(), CameraPose.MIN_FOV, CameraPose.MAX_FOV);
        return new CameraPose(pos.x, pos.y, pos.z, Mth.wrapDegrees(camera.getYRot()), camera.getXRot(),
                camera.getRoll(), fov);
    }

    private static S2CPacket.ReplayFrame buildReplayFrame(Minecraft mc, int tickIndex) {
        CameraPose cam = readCameraPose(mc);
        var p = mc.player;
        return new S2CPacket.ReplayFrame(
                tickIndex,
                cam,
                p.getX(),
                p.getY(),
                p.getZ(),
                Mth.wrapDegrees(p.getYRot()),
                p.getXRot(),
                Mth.wrapDegrees(p.yBodyRot),
                p.isCrouching(),
                p.isSprinting(),
                tickIndex >= 0 ? ReplayLimbSampler.sample(p) : Map.of());
    }

    private static void toggleReplay(Minecraft mc) {
        if (mc.player == null || !mc.gameRenderer.getMainCamera().isInitialized()) {
            replayPhase = ReplayPhase.IDLE;
            return;
        }
        BridgeServer server = ClientBridge.server();
        boolean connected = server != null && server.clientCount() > 0;

        switch (replayPhase) {
            case IDLE -> {
                if (!connected) {
                    mc.player.displayClientMessage(Component.translatable("message.mcstudio_bridge.no_dashboard"), true);
                    return;
                }
                int sec = ClientBridge.STATE.replayCountdownSeconds();
                if (sec <= 0) {
                    replayPhase = ReplayPhase.RECORDING;
                    recordedTicks = 0;
                    mc.player.displayClientMessage(
                            Component.literal("● 리플레이 녹화 시작! (F7 종료)").withStyle(ChatFormatting.RED), true);
                } else {
                    replayPhase = ReplayPhase.COUNTDOWN;
                    countdownTicks = sec * 20;
                    mc.player.displayClientMessage(
                            Component.literal("● 리플레이 녹화 " + sec + "초 후 시작... (F7 취소)")
                                    .withStyle(ChatFormatting.YELLOW),
                            true);
                }
            }
            case COUNTDOWN -> {
                replayPhase = ReplayPhase.IDLE;
                countdownTicks = 0;
                mc.player.displayClientMessage(
                        Component.literal("리플레이 녹화 취소됨").withStyle(ChatFormatting.GRAY), true);
            }
            case RECORDING -> stopReplay(mc, server);
        }
    }

    private static void tickReplay(Minecraft mc) {
        if (replayPhase == ReplayPhase.IDLE) {
            return;
        }
        BridgeServer server = ClientBridge.server();
        boolean connected = server != null && server.clientCount() > 0;
        if (mc.player == null || !mc.gameRenderer.getMainCamera().isInitialized() || !connected) {
            replayPhase = ReplayPhase.IDLE;
            countdownTicks = 0;
            recordedTicks = 0;
            return;
        }

        if (replayPhase == ReplayPhase.COUNTDOWN) {
            countdownTicks--;
            if (countdownTicks <= 0) {
                replayPhase = ReplayPhase.RECORDING;
                recordedTicks = 0;
                mc.player.displayClientMessage(
                        Component.literal("● 리플레이 녹화 시작! (F7 종료)").withStyle(ChatFormatting.RED), true);
            } else if (countdownTicks % 20 == 0) {
                int secLeft = countdownTicks / 20;
                mc.player.displayClientMessage(
                        Component.literal("● 리플레이 녹화 " + secLeft + "초 후 시작... (F7 취소)")
                                .withStyle(ChatFormatting.YELLOW),
                        true);
            }
            return;
        }

        // RECORDING: send one keyframe per client tick (20Hz)
        server.broadcast(buildReplayFrame(mc, recordedTicks));
        recordedTicks++;
        if (recordedTicks == 1 || recordedTicks % 5 == 0) {
            double secs = recordedTicks / 20.0;
            mc.player.displayClientMessage(
                    Component.literal(String.format("● REC %dt (%.1fs) — F7 종료", recordedTicks, secs))
                            .withStyle(ChatFormatting.RED),
                    true);
        }
    }

    private static void stopReplay(Minecraft mc, BridgeServer server) {
        int total = recordedTicks;
        replayPhase = ReplayPhase.IDLE;
        recordedTicks = 0;
        if (server != null && server.clientCount() > 0 && mc.player != null
                && mc.gameRenderer.getMainCamera().isInitialized()) {
            server.broadcast(buildReplayFrame(mc, -1));
        }
        if (mc.player != null) {
            mc.player.displayClientMessage(
                    Component.literal("■ 리플레이 녹화 완료 (" + total + "틱 저장됨)").withStyle(ChatFormatting.GREEN),
                    true);
        }
    }

    private static void snapshot(Minecraft mc) {
        Camera camera = mc.gameRenderer.getMainCamera();
        if (mc.player == null || !camera.isInitialized()) {
            return;
        }
        CameraPose pose = readCameraPose(mc);
        BridgeServer server = ClientBridge.server();
        boolean sent = server != null && server.clientCount() > 0;
        if (sent) {
            server.broadcast(new S2CPacket.CameraSnapshot(pose));
        }
        mc.player.displayClientMessage(sent
                ? Component.translatable("message.mcstudio_bridge.camera_snapshot",
                        String.format("%.1f %.1f %.1f", pose.x(), pose.y(), pose.z()),
                        String.format("%.0f", pose.fov()))
                : Component.translatable("message.mcstudio_bridge.no_dashboard"), true);
    }
}
