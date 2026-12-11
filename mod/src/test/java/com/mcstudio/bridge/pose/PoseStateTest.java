package com.mcstudio.bridge.pose;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.Map;

import org.junit.jupiter.api.Test;

class PoseStateTest {
    private static final long MS = 1_000_000L;

    private static float headX(PoseState state, long now) {
        return state.sample(now).get("head").rx();
    }

    @Test
    void firstUpdateAppliesImmediately() {
        PoseState s = PoseState.initial("player").withBones(Map.of("head", BoneTransform.rotation(30, 0, 0)), 1, 1000 * MS);
        assertEquals(30f, headX(s, 1000 * MS));
    }

    @Test
    void blendsOverOneUpdateIntervalUsingLocalTime() {
        long t0 = 1000 * MS;
        PoseState s = PoseState.initial("player").withBones(Map.of("head", BoneTransform.rotation(0, 0, 0)), 1, t0);
        // next sample 16 ms later -> blend from 0 to 60 over 16 ms
        s = s.withBones(Map.of("head", BoneTransform.rotation(60, 0, 0)), 2, t0 + 16 * MS);
        assertEquals(0f, headX(s, t0 + 16 * MS), 1e-4);
        assertEquals(30f, headX(s, t0 + 24 * MS), 1e-4); // halfway, e.g. a 120+ fps frame in between
        assertEquals(60f, headX(s, t0 + 32 * MS), 1e-4);
        assertEquals(60f, headX(s, t0 + 500 * MS), 1e-4);
    }

    @Test
    void longGapSnapsInsteadOfBlending() {
        long t0 = 1000 * MS;
        PoseState s = PoseState.initial("player").withBones(Map.of("head", BoneTransform.rotation(0, 0, 0)), 1, t0);
        s = s.withBones(Map.of("head", BoneTransform.rotation(90, 0, 0)), 2, t0 + 2000 * MS);
        assertEquals(90f, headX(s, t0 + 2000 * MS));
    }

    @Test
    void partialUpdatesKeepOtherBones() {
        long t0 = 1000 * MS;
        PoseState s = PoseState.initial("player")
                .withBones(Map.of("head", BoneTransform.rotation(10, 0, 0), "left_arm", BoneTransform.rotation(-45, 0, 0)), 1, t0)
                .withBones(Map.of("head", BoneTransform.rotation(20, 0, 0)), 2, t0 + 1000 * MS);
        assertEquals(-45f, s.sample(t0 + 1000 * MS).get("left_arm").rx());
        assertEquals(20f, headX(s, t0 + 1000 * MS));
    }

    @Test
    void rotationTakesShortestPath() {
        assertEquals(180f, BoneTransform.lerpAngle(170, -170, 0.5f), 1e-4);
    }

    @Test
    void modelChangeKeepsPoseAndResetClearsBones() {
        PoseState s = PoseState.initial("player").withBones(Map.of("head", BoneTransform.rotation(10, 0, 0)), 1, MS);
        s = s.withModel("bbmodel:dragon");
        assertEquals("bbmodel:dragon", s.modelId());
        assertEquals(10f, headX(s, 2 * MS));
        s = s.reset();
        assertEquals("bbmodel:dragon", s.modelId());
        assertEquals(Map.of(), s.sample(3 * MS));
    }

    @Test
    void modelIdValidation() {
        for (String ok : new String[] {"player", "player:Notch", "bbmodel:dragon_01", "bbmodel:a-b"}) {
            assertEquals(true, ModelIds.isValid(ok), ok);
        }
        for (String bad : new String[] {"", "zombie", "player:", "player:has space", "bbmodel:../x", "bbmodel:a/b", "bbmodel:a.b"}) {
            assertEquals(false, ModelIds.isValid(bad), bad);
        }
    }
}
