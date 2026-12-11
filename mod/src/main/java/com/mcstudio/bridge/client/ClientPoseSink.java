package com.mcstudio.bridge.client;

import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;

import com.mcstudio.bridge.net.PoseSink;
import com.mcstudio.bridge.pose.BoneTransform;
import com.mcstudio.bridge.protocol.C2SPacket;

/** Writes dashboard packets straight into the {@link ClientPoseRegistry} (runs on Netty threads). */
final class ClientPoseSink implements PoseSink {
    private final ClientPoseRegistry registry;
    private final ClientTargets targets;

    ClientPoseSink(ClientPoseRegistry registry, ClientTargets targets) {
        this.registry = registry;
        this.targets = targets;
    }

    @Override
    public void accept(C2SPacket packet) {
        long now = System.nanoTime();
        switch (packet) {
            case C2SPacket.SetHeadRot r -> withTarget(targets.resolve(r.target()), uuid -> registry.setBones(uuid,
                    Map.of("head", BoneTransform.rotation(r.x(), r.y(), r.z())), r.seq(), now));
            case C2SPacket.SetBones b -> withTarget(targets.resolve(b.target()),
                    uuid -> registry.setBones(uuid, b.bones(), b.seq(), now));
            case C2SPacket.SetModel m -> withTarget(targets.resolve(m.target()),
                    uuid -> registry.setModel(uuid, m.modelId()));
            case C2SPacket.ResetPose r -> withTarget(targets.resolve(r.target()), registry::reset);
            default -> {
            }
        }
    }

    private static void withTarget(UUID uuid, Consumer<UUID> action) {
        if (uuid != null) {
            action.accept(uuid);
        }
    }
}
