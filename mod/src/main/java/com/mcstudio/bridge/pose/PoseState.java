package com.mcstudio.bridge.pose;

import java.util.HashMap;
import java.util.Map;

/**
 * Immutable pose of one entity: model id plus bone transforms, with a short blend toward the newest values.
 * <p>
 * Updates arrive at ~60 Hz but frames can render at 144 Hz or more. Each update starts a blend from whatever is
 * on screen now to the new target, lasting one update interval, so {@link #sample(long)} — evaluated with the
 * local clock every frame — moves smoothly instead of stepping. Added latency is at most one interval (~16 ms).
 */
public record PoseState(
        String modelId,
        Map<String, BoneTransform> from,
        Map<String, BoneTransform> to,
        long blendStartNanos,
        long blendNanos,
        long lastUpdateNanos,
        long seq,
        ActorProps props,
        ActorTransform transform) {

    /** Gaps longer than this are treated as a new movement and applied without blending. */
    public static final long MAX_BLEND_NANOS = 50_000_000L;

    public PoseState {
        props = props == null ? ActorProps.DEFAULT : props;
    }

    public PoseState(
            String modelId,
            Map<String, BoneTransform> from,
            Map<String, BoneTransform> to,
            long blendStartNanos,
            long blendNanos,
            long lastUpdateNanos,
            long seq,
            ActorProps props) {
        this(modelId, from, to, blendStartNanos, blendNanos, lastUpdateNanos, seq, props, null);
    }

    public static PoseState initial(String modelId) {
        return new PoseState(modelId, Map.of(), Map.of(), 0, 0, 0, 0, ActorProps.DEFAULT, null);
    }

    /** Merges {@code updates} into the target pose (bones not listed keep their value). */
    public PoseState withBones(Map<String, BoneTransform> updates, long seq, long nowNanos) {
        Map<String, BoneTransform> target = new HashMap<>(to);
        target.putAll(updates);
        long sinceLast = nowNanos - lastUpdateNanos;
        boolean blend = lastUpdateNanos != 0 && sinceLast > 0 && sinceLast <= MAX_BLEND_NANOS;
        Map<String, BoneTransform> start = blend ? sample(nowNanos) : Map.copyOf(target);
        return new PoseState(modelId, start, Map.copyOf(target), nowNanos, blend ? sinceLast : 0, nowNanos, seq,
                props, transform);
    }

    public PoseState withModel(String newModelId) {
        return new PoseState(newModelId, to, to, 0, 0, lastUpdateNanos, seq, props, transform);
    }

    public PoseState withProps(ActorProps newProps) {
        return new PoseState(modelId, from, to, blendStartNanos, blendNanos, lastUpdateNanos, seq,
                newProps == null ? ActorProps.DEFAULT : newProps, transform);
    }

    public PoseState withTransform(ActorTransform newTransform) {
        return new PoseState(modelId, from, to, blendStartNanos, blendNanos, lastUpdateNanos, seq, props,
                newTransform);
    }

    /** Same pose, different seq: {@code 0} means "not from the current dashboard session" (not counted as applied). */
    public PoseState withSeq(long newSeq) {
        return new PoseState(modelId, from, to, blendStartNanos, blendNanos, lastUpdateNanos, newSeq, props, transform);
    }

    public PoseState reset() {
        return new PoseState(modelId, Map.of(), Map.of(), 0, 0, 0, seq, props, transform);
    }

    /** Bone transforms to display at {@code nowNanos}. */
    public Map<String, BoneTransform> sample(long nowNanos) {
        if (blendNanos <= 0 || nowNanos - blendStartNanos >= blendNanos) {
            return to;
        }
        float t = Math.max(0f, (float) (nowNanos - blendStartNanos) / blendNanos);
        Map<String, BoneTransform> out = new HashMap<>(to.size());
        for (Map.Entry<String, BoneTransform> e : to.entrySet()) {
            BoneTransform start = from.getOrDefault(e.getKey(), BoneTransform.IDENTITY);
            out.put(e.getKey(), BoneTransform.lerp(start, e.getValue(), t));
        }
        return out;
    }
}
