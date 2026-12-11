package com.mcstudio.bridge.entity;

import com.mcstudio.bridge.McStudioBridge;

import net.minecraft.core.registries.Registries;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.MobCategory;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.neoforge.event.entity.EntityAttributeCreationEvent;
import net.neoforged.neoforge.registries.DeferredHolder;
import net.neoforged.neoforge.registries.DeferredRegister;

public final class ModEntities {
    private static final DeferredRegister<EntityType<?>> ENTITY_TYPES =
            DeferredRegister.create(Registries.ENTITY_TYPE, McStudioBridge.MODID);

    public static final DeferredHolder<EntityType<?>, EntityType<StudioActorEntity>> STUDIO_ACTOR =
            ENTITY_TYPES.register("studio_actor", () -> EntityType.Builder
                    .<StudioActorEntity>of(StudioActorEntity::new, MobCategory.MISC)
                    .sized(0.6f, 1.8f)
                    .clientTrackingRange(10)
                    .build("studio_actor"));

    private ModEntities() {
    }

    public static void register(IEventBus modEventBus) {
        ENTITY_TYPES.register(modEventBus);
        modEventBus.addListener(EntityAttributeCreationEvent.class,
                event -> event.put(STUDIO_ACTOR.get(), LivingEntity.createLivingAttributes().build()));
    }
}
