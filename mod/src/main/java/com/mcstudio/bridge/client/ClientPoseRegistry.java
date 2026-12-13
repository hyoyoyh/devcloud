package com.mcstudio.bridge.client;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import com.mcstudio.bridge.pose.ActorProps;
import com.mcstudio.bridge.pose.ActorTransform;
import com.mcstudio.bridge.pose.BoneTransform;
import com.mcstudio.bridge.pose.ModelIds;
import com.mcstudio.bridge.pose.PoseState;

/**
 * Client-side source of truth for poses, keyed by entity UUID (together with the web app's timeline).
 * <p>
 * Written by Netty threads, read by the render thread. Keying by UUID rather than by entity object or network id
 * means an entity that unloads and reloads (chunk reload, dimension change, rejoining the world) picks up its pose
 * on the very first frame it renders again. Nothing is written to the world save.
 */
public final class ClientPoseRegistry {
    private final Map<UUID, PoseState> poses = new ConcurrentHashMap<>();

    public void setBones(UUID uuid, Map<String, BoneTransform> bones, long seq, long nowNanos) {
        poses.compute(uuid, (id, cur) -> (cur == null ? PoseState.initial(ModelIds.PLAYER) : cur)
                .withBones(bones, seq, nowNanos));
    }

    public void setModel(UUID uuid, String modelId) {
        poses.compute(uuid, (id, cur) -> cur == null ? PoseState.initial(modelId) : cur.withModel(modelId));
    }

    public void setProps(UUID uuid, ActorProps props) {
        poses.compute(uuid, (id, cur) -> (cur == null ? PoseState.initial(ModelIds.PLAYER) : cur).withProps(props));
    }

    public void setTransform(UUID uuid, ActorTransform transform) {
        poses.compute(uuid,
                (id, cur) -> (cur == null ? PoseState.initial(ModelIds.PLAYER) : cur).withTransform(transform));
    }

    public void reset(UUID uuid) {
        poses.computeIfPresent(uuid, (id, cur) -> cur.reset());
    }

    /** Keeps every pose but marks its seq as belonging to an earlier dashboard session (see PoseState#withSeq). */
    public void clearSeqs() {
        poses.replaceAll((id, pose) -> pose.withSeq(0));
    }

    public void remove(UUID uuid) {
        poses.remove(uuid);
    }

    /** @return the pose for {@code uuid}, or {@code null} if the entity is not driven by the studio. */
    public PoseState get(UUID uuid) {
        return poses.get(uuid);
    }

    public int size() {
        return poses.size();
    }
}
