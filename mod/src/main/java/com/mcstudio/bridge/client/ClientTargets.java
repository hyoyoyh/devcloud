package com.mcstudio.bridge.client;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

import com.mcstudio.bridge.protocol.Target;

import net.minecraft.client.Minecraft;

/**
 * Maps protocol {@link Target}s (legacy {@code SELECTED}/{@code PLAYER}, compact integer actor slots {@code >= 2},
 * or direct entity UUIDs) to entity UUIDs. Written by client/integrated-server threads, read by Netty threads.
 */
public final class ClientTargets {
    private volatile UUID selected;
    private volatile String selectedName = "";
    private final ConcurrentHashMap<Integer, UUID> slotToUuid = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<UUID, Integer> uuidToSlot = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<UUID, String> uuidToName = new ConcurrentHashMap<>();
    private final AtomicInteger nextSlotId = new AtomicInteger(Target.FIRST_ACTOR_SLOT);

    public void select(UUID uuid, String name) {
        this.selected = uuid;
        this.selectedName = name == null ? "" : name;
    }

    public UUID selected() {
        return selected;
    }

    public String selectedName() {
        return selectedName;
    }

    /**
     * Registers an entity UUID with a monotonic compact integer slot ID ({@code >= 2}).
     * Idempotent: returns the existing slot ID if already registered.
     */
    public int registerActor(UUID uuid, String name) {
        if (name != null) {
            uuidToName.put(uuid, name);
        }
        return uuidToSlot.computeIfAbsent(uuid, id -> {
            int slot = nextSlotId.getAndIncrement();
            slotToUuid.put(slot, id);
            return slot;
        });
    }

    /** Removes an entity's slot mapping (called on despawn). Updates {@code selected} if it pointed here. */
    public void unregisterActor(UUID uuid) {
        if (uuid == null) {
            return;
        }
        Integer slot = uuidToSlot.remove(uuid);
        if (slot != null) {
            slotToUuid.remove(slot);
        }
        uuidToName.remove(uuid);
        if (uuid.equals(selected)) {
            Map.Entry<UUID, Integer> fallback = uuidToSlot.entrySet().stream().findFirst().orElse(null);
            if (fallback != null) {
                selected = fallback.getKey();
                selectedName = uuidToName.getOrDefault(fallback.getKey(), "Studio Actor");
            } else {
                selected = null;
                selectedName = "";
            }
        }
    }

    public Integer slotOf(UUID uuid) {
        return uuid == null ? null : uuidToSlot.get(uuid);
    }

    public UUID uuidOfSlot(int slotId) {
        return slotToUuid.get(slotId);
    }

    /** The local player's UUID is the account profile id, known even before a world is joined. */
    public UUID localPlayer() {
        return Minecraft.getInstance().getUser().getProfileId();
    }

    public UUID resolve(Target target) {
        if (target == null) {
            return null;
        }
        return switch (target) {
            case Target.Special s -> s.id() == 1 ? localPlayer() : (selected != null ? selected : localPlayer());
            case Target.Slot slot -> slotToUuid.get(slot.id());
            case Target.EntityUuid u -> u.uuid();
        };
    }

    public boolean isTarget(UUID uuid) {
        if (uuid == null) {
            return false;
        }
        return uuid.equals(selected) || uuid.equals(localPlayer()) || uuidToSlot.containsKey(uuid);
    }
}
