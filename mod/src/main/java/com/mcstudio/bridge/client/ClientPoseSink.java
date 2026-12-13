package com.mcstudio.bridge.client;

import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;

import com.mcstudio.bridge.client.bbmodel.BbModel;
import com.mcstudio.bridge.client.bbmodel.BbModelException;
import com.mcstudio.bridge.client.bbmodel.BbModelParser;
import com.mcstudio.bridge.net.PoseSink;
import com.mcstudio.bridge.pose.ActorProps;
import com.mcstudio.bridge.pose.ActorTransform;
import com.mcstudio.bridge.pose.BoneTransform;
import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.S2CPacket;
import com.mcstudio.bridge.state.BridgeState;

/** Writes dashboard packets straight into the {@link ClientPoseRegistry} (runs on Netty threads). */
final class ClientPoseSink implements PoseSink {
    private final ClientPoseRegistry registry;
    private final ClientModelRegistry models;
    private final ClientTargets targets;
    private final BridgeState state;

    ClientPoseSink(ClientPoseRegistry registry, ClientModelRegistry models, ClientTargets targets) {
        this(registry, models, targets, null);
    }

    ClientPoseSink(ClientPoseRegistry registry, ClientModelRegistry models, ClientTargets targets, BridgeState state) {
        this.registry = registry;
        this.models = models;
        this.targets = targets;
        this.state = state;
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
            case C2SPacket.SetActorProps p -> withTarget(targets.resolve(p.target()),
                    uuid -> registry.setProps(uuid, new ActorProps(
                            p.textureId(), p.visible(), p.colorArgb(), p.lighting(), p.actionClip())));
            case C2SPacket.SetActorTransform tf -> withTarget(targets.resolve(tf.target()), uuid -> {
                ActorTransform transform = new ActorTransform(
                        tf.x(), tf.y(), tf.z(),
                        tf.yaw(), tf.pitch(), tf.bodyYaw(),
                        tf.scaleX(), tf.scaleY(), tf.scaleZ());
                registry.setTransform(uuid, transform);
                if (state != null) {
                    state.putPendingTransform(uuid, transform);
                }
            });
            default -> {
            }
        }
    }

    @Override
    public void onDashboardHello() {
        registry.clearSeqs();
    }

    /** Parses on the bridge's model parser thread (no GL here); textures are uploaded later by the render thread. */
    @Override
    public S2CPacket.ModelStatus uploadModel(C2SPacket.UploadModel upload) {
        String id = upload.modelId();
        try {
            BbModel model = BbModelParser.parse(upload.data());
            if (!models.put(id, model)) {
                return new S2CPacket.ModelStatus(id, false, "too many uploaded models (max "
                        + ClientModelRegistry.MAX_MODELS + ")");
            }
            return new S2CPacket.ModelStatus(id, true, "");
        } catch (BbModelException e) {
            return new S2CPacket.ModelStatus(id, false, e.getMessage());
        } catch (RuntimeException e) {
            // e.g. baking an unexpected cube; reported to the dashboard like a parse error instead of failing the packet
            return new S2CPacket.ModelStatus(id, false, "invalid .bbmodel: " + e);
        }
    }

    private static void withTarget(UUID uuid, Consumer<UUID> action) {
        if (uuid != null) {
            action.accept(uuid);
        }
    }
}
