package com.mcstudio.bridge.dev;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import com.mcstudio.bridge.client.ClientModelRegistry;
import com.mcstudio.bridge.client.ClientPoseRegistry;
import com.mcstudio.bridge.client.bbmodel.BbModelException;
import com.mcstudio.bridge.client.bbmodel.BbModelParser;
import com.mcstudio.bridge.net.BridgeServer;
import com.mcstudio.bridge.net.PoseSink;
import com.mcstudio.bridge.pose.ActorProps;
import com.mcstudio.bridge.pose.ActorTransform;
import com.mcstudio.bridge.pose.BoneTransform;
import com.mcstudio.bridge.pose.PoseState;
import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.CameraPose;
import com.mcstudio.bridge.protocol.Protocol;
import com.mcstudio.bridge.protocol.S2CPacket;
import com.mcstudio.bridge.protocol.Target;
import com.mcstudio.bridge.state.BridgeState;
import com.mcstudio.bridge.video.FrameStreamer;
import com.mcstudio.bridge.video.StreamPacer;

/**
 * Runs the bridge without Minecraft so the web dashboard can be developed and tested headless.
 * Packets go into a real {@link ClientPoseRegistry} with two fake entities (selected actor + player), and a
 * fake 60 fps "render loop" samples it the same way the client renderer does.
 * <p>
 * Camera stream: while a dashboard subscribes, synthetic 640x360 frames go through the real {@link FrameStreamer}
 * (encoder thread, latest-wins, JPEG 75%) at 24 fps. The background hue follows the virtual camera's yaw (grey when the
 * camera is off, like the game's mirror mode) and a white bar sweeps across once per second.
 * <p>
 * stdin commands: {@code snap} sends a CAMERA_SNAPSHOT (what F9 does in game) of a camera orbiting the actor;
 * {@code snap x y z yaw pitch roll fov} sends exactly that pose.
 * <p>
 * {@code ./gradlew runStandaloneBridge}
 */
public final class StandaloneBridge {
    private static final UUID ACTOR = UUID.fromString("00000000-0000-0000-0000-0000000000a1");
    private static final UUID PLAYER = UUID.fromString("00000000-0000-0000-0000-0000000000b1");

    public static void main(String[] args) throws Exception {
        int port = args.length > 0 ? Integer.parseInt(args[0]) : Protocol.DEFAULT_PORT;
        BridgeState state = new BridgeState();
        state.setTarget(true, "Standalone Actor");
        state.setAnchor(new S2CPacket.Anchor(0.5, 64, 0.5, 180));
        ClientPoseRegistry registry = new ClientPoseRegistry();
        ClientModelRegistry models = new ClientModelRegistry();
        ConcurrentHashMap<Integer, UUID> slotToUuid = new ConcurrentHashMap<>();
        ConcurrentHashMap<UUID, ActorTransform> actorTransforms = new ConcurrentHashMap<>();
        AtomicInteger nextSlot = new AtomicInteger(Target.FIRST_ACTOR_SLOT);
        slotToUuid.put(nextSlot.getAndIncrement(), ACTOR);
        actorTransforms.put(ACTOR, new ActorTransform(0.5, 64, 0.5, 180, 0, 180, 1, 1, 1));

        BridgeServer server = new BridgeServer("127.0.0.1", port, state, new PoseSink() {
            private UUID resolve(Target target) {
                return switch (target) {
                    case Target.Special s -> s.id() == 1 ? PLAYER : ACTOR;
                    case Target.Slot slot -> slotToUuid.get(slot.id());
                    case Target.EntityUuid u -> u.uuid();
                };
            }

            @Override
            public void accept(C2SPacket packet) {
                long now = System.nanoTime();
                switch (packet) {
                    case C2SPacket.SetHeadRot r -> {
                        UUID u = resolve(r.target());
                        if (u != null) {
                            registry.setBones(u, Map.of("head", BoneTransform.rotation(r.x(), r.y(), r.z())),
                                    r.seq(), now);
                        }
                    }
                    case C2SPacket.SetBones b -> {
                        UUID u = resolve(b.target());
                        if (u != null) {
                            registry.setBones(u, b.bones(), b.seq(), now);
                        }
                    }
                    case C2SPacket.SetModel m -> {
                        UUID u = resolve(m.target());
                        if (u != null) {
                            registry.setModel(u, m.modelId());
                        }
                    }
                    case C2SPacket.ResetPose r -> {
                        UUID u = resolve(r.target());
                        if (u != null) {
                            registry.reset(u);
                        }
                    }
                    case C2SPacket.SetActorProps p -> {
                        UUID u = resolve(p.target());
                        if (u != null) {
                            registry.setProps(u, new ActorProps(
                                    p.textureId(), p.visible(), p.colorArgb(), p.lighting(), p.actionClip()));
                        }
                    }
                    case C2SPacket.SetActorTransform tf -> {
                        UUID u = resolve(tf.target());
                        if (u != null) {
                            ActorTransform t = new ActorTransform(tf.x(), tf.y(), tf.z(), tf.yaw(), tf.pitch(),
                                    tf.bodyYaw(), tf.scaleX(), tf.scaleY(), tf.scaleZ());
                            registry.setTransform(u, t);
                            actorTransforms.put(u, t);
                        }
                    }
                    default -> {
                    }
                }
            }

            @Override
            public S2CPacket.ModelStatus uploadModel(C2SPacket.UploadModel upload) {
                try {
                    boolean ok = models.put(upload.modelId(), BbModelParser.parse(upload.data()));
                    System.out.println("uploaded model '" + upload.modelId() + "' (" + upload.data().length + " bytes)");
                    return new S2CPacket.ModelStatus(upload.modelId(), ok, ok ? "" : "too many models");
                } catch (BbModelException e) {
                    return new S2CPacket.ModelStatus(upload.modelId(), false, e.getMessage());
                }
            }
        }, "standalone", "standalone");
        server.start().get(5, TimeUnit.SECONDS);
        Runtime.getRuntime().addShutdownHook(new Thread(server::stop));

        ScheduledExecutorService loop = Executors.newSingleThreadScheduledExecutor();
        loop.scheduleAtFixedRate(() -> {
            C2SPacket.SpawnActor sp;
            while ((sp = state.pollSpawnActor()) != null) {
                UUID id = UUID.randomUUID();
                int slot = nextSlot.getAndIncrement();
                slotToUuid.put(slot, id);
                double x = sp.hasPosition() ? sp.x() : 0.5 + (slot - 2) * 2.0;
                double y = sp.hasPosition() ? sp.y() : 64.0;
                double z = sp.hasPosition() ? sp.z() : 0.5;
                float yaw = sp.hasPosition() ? sp.yaw() : 180f;
                actorTransforms.put(id, new ActorTransform(x, y, z, yaw, 0, yaw, 1, 1, 1));
                registry.setModel(id, sp.modelId());
                server.broadcast(new S2CPacket.ActorSpawned(
                        sp.clientActorId(), id.toString(), slot, x, y, z, yaw, "Actor #" + slot));
            }
            C2SPacket.DespawnActor da;
            while ((da = state.pollDespawnActor()) != null) {
                UUID id = switch (da.target()) {
                    case Target.Special s -> s.id() == 1 ? null : ACTOR;
                    case Target.Slot slot -> slotToUuid.remove(slot.id());
                    case Target.EntityUuid u -> u.uuid();
                };
                if (id != null) {
                    slotToUuid.values().removeIf(id::equals);
                    actorTransforms.remove(id);
                    registry.remove(id);
                }
            }
            List<S2CPacket.ActorInfo> infos = new ArrayList<>();
            for (Map.Entry<Integer, UUID> entry : slotToUuid.entrySet()) {
                UUID u = entry.getValue();
                ActorTransform t = actorTransforms.getOrDefault(u, new ActorTransform(0.5, 64, 0.5, 180, 0, 180, 1, 1, 1));
                infos.add(new S2CPacket.ActorInfo(u.toString(), entry.getKey(),
                        t.x(), t.y(), t.z(), t.yaw(), t.pitch(), t.bodyYaw(), "Actor #" + entry.getKey()));
            }
            state.setActors(infos);
            for (UUID uuid : slotToUuid.values()) {
                PoseState pose = registry.get(uuid);
                if (pose != null && pose.seq() > 0) {
                    pose.sample(System.nanoTime());
                    state.markApplied(pose.seq());
                }
            }
            PoseState playerPose = registry.get(PLAYER);
            if (playerPose != null && playerPose.seq() > 0) {
                playerPose.sample(System.nanoTime());
                state.markApplied(playerPose.seq());
            }
        }, 0, 1_000_000 / 60, TimeUnit.MICROSECONDS);
        loop.scheduleAtFixedRate(() -> {
            if (server.clientCount() > 0) {
                PoseState actor = registry.get(ACTOR);
                PoseState player = registry.get(PLAYER);
                System.out.printf("clients=%d rx=%dHz apply=%dHz actor=%s player=%s%n", server.clientCount(),
                        state.rxHz(), state.applyHz(), describe(actor), describe(player));
            }
        }, 1, 1, TimeUnit.SECONDS);

        FrameStreamer streamer = new FrameStreamer(Protocol.VIDEO_WIDTH, Protocol.VIDEO_HEIGHT,
                Protocol.VIDEO_JPEG_QUALITY, server::broadcastVideo);
        StreamPacer pacer = new StreamPacer(Protocol.VIDEO_FPS);
        loop.scheduleAtFixedRate(() -> {
            long now = System.nanoTime();
            if (state.streamSubscribers() == 0 || !pacer.tryAcquire(now)) {
                return;
            }
            ByteBuffer frame = streamer.acquire();
            if (frame != null) {
                CameraPose camera = state.virtualCamera();
                drawSyntheticFrame(frame, camera, now);
                streamer.submit(frame, camera == null ? Protocol.VIDEO_MODE_MIRROR : Protocol.VIDEO_MODE_WORLD);
            }
        }, 0, 1_000_000 / 120, TimeUnit.MICROSECONDS);

        Thread stdin = new Thread(() -> readCommands(server), "stdin-commands");
        stdin.setDaemon(true);
        stdin.start();

        System.out.println("Standalone bridge running on ws://127.0.0.1:" + port + " (Ctrl+C to stop)");
        Thread.currentThread().join();
    }

    private static void readCommands(BridgeServer server) {
        try (BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = in.readLine()) != null) {
                String[] parts = line.trim().split("\\s+");
                if (!parts[0].equals("snap")) {
                    continue;
                }
                CameraPose pose;
                if (parts.length == 8) {
                    pose = new CameraPose(Double.parseDouble(parts[1]), Double.parseDouble(parts[2]),
                            Double.parseDouble(parts[3]), Float.parseFloat(parts[4]), Float.parseFloat(parts[5]),
                            Float.parseFloat(parts[6]), Float.parseFloat(parts[7]));
                } else {
                    // orbit the actor at (0.5, 64, 0.5), radius 4, eye height, looking at it
                    double angle = (System.currentTimeMillis() % 8000) / 8000.0 * Math.PI * 2;
                    double x = 0.5 + 4 * Math.sin(angle);
                    double z = 0.5 + 4 * Math.cos(angle);
                    float yaw = (float) Math.toDegrees(Math.atan2(x - 0.5, -(z - 0.5)));
                    pose = new CameraPose(x, 65.6, z, yaw, 10, 0, 70);
                }
                server.broadcast(new S2CPacket.CameraSnapshot(pose));
                System.out.println("sent CAMERA_SNAPSHOT " + pose);
            }
        } catch (Exception e) {
            System.err.println("stdin commands stopped: " + e);
        }
    }

    /** RGBA rows bottom-up, like glReadPixels. Hue from the camera yaw (grey if off), plus a sweeping white bar. */
    private static void drawSyntheticFrame(ByteBuffer frame, CameraPose camera, long nanos) {
        int w = Protocol.VIDEO_WIDTH;
        int h = Protocol.VIDEO_HEIGHT;
        int rgb = camera == null ? 0x808080 : java.awt.Color.HSBtoRGB(((camera.yaw() % 360) + 360) % 360 / 360f, 0.7f, 0.9f);
        byte r = (byte) (rgb >> 16);
        byte g = (byte) (rgb >> 8);
        byte b = (byte) rgb;
        int bar = (int) ((nanos / 1_000_000L) % 1000 * w / 1000);
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                boolean white = Math.abs(x - bar) < 6 && y >= h * 2 / 3; // GL row order: top third of the picture
                frame.put(white ? (byte) 255 : r).put(white ? (byte) 255 : g).put(white ? (byte) 255 : b).put((byte) 255);
            }
        }
        frame.flip();
    }

    private static String describe(PoseState pose) {
        return pose == null ? "-" : pose.modelId() + " seq=" + pose.seq() + " " + pose.sample(System.nanoTime());
    }
}
