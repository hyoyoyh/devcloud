package com.mcstudio.bridge.dev;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import com.mcstudio.bridge.client.ClientModelRegistry;
import com.mcstudio.bridge.client.ClientPoseRegistry;
import com.mcstudio.bridge.client.bbmodel.BbModelException;
import com.mcstudio.bridge.client.bbmodel.BbModelParser;
import com.mcstudio.bridge.net.BridgeServer;
import com.mcstudio.bridge.net.PoseSink;
import com.mcstudio.bridge.pose.BoneTransform;
import com.mcstudio.bridge.pose.PoseState;
import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.Protocol;
import com.mcstudio.bridge.protocol.S2CPacket;
import com.mcstudio.bridge.protocol.Target;
import com.mcstudio.bridge.state.BridgeState;

/**
 * Runs the bridge without Minecraft so the web dashboard can be developed and tested headless.
 * Packets go into a real {@link ClientPoseRegistry} with two fake entities (selected actor + player), and a
 * fake 60 fps "render loop" samples it the same way the client renderer does.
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
        ClientPoseRegistry registry = new ClientPoseRegistry();
        ClientModelRegistry models = new ClientModelRegistry();
        BridgeServer server = new BridgeServer("127.0.0.1", port, state, new PoseSink() {
            @Override
            public void accept(C2SPacket packet) {
                long now = System.nanoTime();
                switch (packet) {
                    case C2SPacket.SetHeadRot r -> registry.setBones(uuid(r.target()),
                            Map.of("head", BoneTransform.rotation(r.x(), r.y(), r.z())), r.seq(), now);
                    case C2SPacket.SetBones b -> registry.setBones(uuid(b.target()), b.bones(), b.seq(), now);
                    case C2SPacket.SetModel m -> registry.setModel(uuid(m.target()), m.modelId());
                    case C2SPacket.ResetPose r -> registry.reset(uuid(r.target()));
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
            for (UUID uuid : new UUID[] {ACTOR, PLAYER}) {
                PoseState pose = registry.get(uuid);
                if (pose != null && pose.seq() > 0) {
                    pose.sample(System.nanoTime());
                    state.markApplied(pose.seq());
                }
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

        System.out.println("Standalone bridge running on ws://127.0.0.1:" + port + " (Ctrl+C to stop)");
        Thread.currentThread().join();
    }

    private static UUID uuid(Target target) {
        return target == Target.SELECTED ? ACTOR : PLAYER;
    }

    private static String describe(PoseState pose) {
        return pose == null ? "-" : pose.modelId() + " seq=" + pose.seq() + " " + pose.sample(System.nanoTime());
    }
}
