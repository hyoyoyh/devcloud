package com.mcstudio.bridge.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.mcstudio.bridge.pose.ActorProps;
import com.mcstudio.bridge.pose.ActorTransform;
import com.mcstudio.bridge.pose.BoneTransform;
import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.Target;
import com.mcstudio.bridge.state.BridgeState;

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

    @Test
    void actorPropsPersistAcrossBoneAndModelUpdatesAndResolveLightAndColor() {
        ClientPoseRegistry registry = new ClientPoseRegistry();
        UUID actor = UUID.randomUUID();
        ActorProps props = new ActorProps("custom/hero.png", false, 0x80FF00AA, 15, "swing");
        registry.setProps(actor, props);
        registry.setBones(actor, Map.of("head", BoneTransform.rotation(10, 0, 0)), 2, 1_000L);
        registry.setModel(actor, "bbmodel:hero");

        ActorProps stored = registry.get(actor).props();
        assertEquals(props, stored);
        assertFalse(stored.visible());
        assertTrue(stored.isTranslucent());
        assertEquals(0x80, stored.alpha());
        assertEquals(0x00F000F0, stored.resolvePackedLight(0x00200020));
        assertEquals(0x00200020, ActorProps.DEFAULT.resolvePackedLight(0x00200020));
        assertEquals(0x80FF00AA, ActorProps.multiplyArgb(0xFFFFFFFF, 0x80FF00AA));
    }

    @Test
    void multiActorPoseSinkRoutesSimultaneousSlotAndUuidTargetsIndependently() {
        ClientPoseRegistry registry = new ClientPoseRegistry();
        ClientModelRegistry models = new ClientModelRegistry();
        ClientTargets targets = new ClientTargets();
        BridgeState state = new BridgeState();
        ClientPoseSink sink = new ClientPoseSink(registry, models, targets, state);

        UUID actorA = UUID.randomUUID();
        UUID actorB = UUID.randomUUID();
        int slotA = targets.registerActor(actorA, "Hero A");
        int slotB = targets.registerActor(actorB, "Hero B");
        assertEquals(Target.FIRST_ACTOR_SLOT, slotA);
        assertEquals(Target.FIRST_ACTOR_SLOT + 1, slotB);

        // Drive both actors simultaneously using slot ID and direct UUID
        sink.accept(new C2SPacket.SetBones(1, Target.ofSlot(slotA), Map.of("head", BoneTransform.rotation(20, 0, 0))));
        sink.accept(new C2SPacket.SetBones(2, Target.ofUuid(actorB), Map.of("head", BoneTransform.rotation(-35, 0, 0))));
        sink.accept(new C2SPacket.SetActorTransform(
                Target.ofSlot(slotA), 5.0, 64.0, -2.0, 90f, 0f, 90f, 1.5f, 2.0f, 1.5f));

        assertEquals(20f, registry.get(actorA).sample(System.nanoTime()).get("head").rx());
        assertEquals(-35f, registry.get(actorB).sample(System.nanoTime()).get("head").rx());
        ActorTransform storedTf = registry.get(actorA).transform();
        assertEquals(2.0f, storedTf.scaleY());
        assertTrue(storedTf.hasCustomScale());
        assertEquals(storedTf, state.drainPendingTransforms().get(actorA));
        assertNull(registry.get(actorB).transform());
    }
}
