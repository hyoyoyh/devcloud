package com.mcstudio.bridge.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.mcstudio.bridge.pose.BoneTransform;

class ClientPoseRegistryTest {
    @Test
    void poseSurvivesEntityReloadBecauseItIsKeyedByUuid() {
        ClientPoseRegistry registry = new ClientPoseRegistry();
        UUID actor = UUID.randomUUID();
        registry.setModel(actor, "bbmodel:dragon");
        registry.setBones(actor, Map.of("head", BoneTransform.rotation(25, 0, 0)), 7, 1_000_000L);

        // A reloaded entity is a new object with the same UUID: the lookup is all the renderer does.
        UUID sameUuidAfterReload = UUID.fromString(actor.toString());
        assertEquals("bbmodel:dragon", registry.get(sameUuidAfterReload).modelId());
        assertEquals(25f, registry.get(sameUuidAfterReload).sample(2_000_000L).get("head").rx());
    }

    @Test
    void newDashboardSessionKeepsPosesButForgetsTheirSeq() {
        ClientPoseRegistry registry = new ClientPoseRegistry();
        UUID actor = UUID.randomUUID();
        registry.setModel(actor, "bbmodel:dragon");
        registry.setBones(actor, Map.of("head", BoneTransform.rotation(25, 0, 0)), 90_000, 1_000_000L);
        registry.clearSeqs();
        assertEquals(0, registry.get(actor).seq());
        assertEquals("bbmodel:dragon", registry.get(actor).modelId());
        assertEquals(25f, registry.get(actor).sample(2_000_000L).get("head").rx());
    }

    @Test
    void unknownEntitiesAreNotPosed() {
        ClientPoseRegistry registry = new ClientPoseRegistry();
        assertNull(registry.get(UUID.randomUUID()));
    }

    @Test
    void bonesWithoutModelDefaultToPlayerAndRemoveRestoresVanilla() {
        ClientPoseRegistry registry = new ClientPoseRegistry();
        UUID player = UUID.randomUUID();
        registry.setBones(player, Map.of("right_arm", BoneTransform.rotation(-90, 0, 0)), 1, 1L);
        assertEquals("player", registry.get(player).modelId());
        registry.remove(player);
        assertNull(registry.get(player));
    }
}
