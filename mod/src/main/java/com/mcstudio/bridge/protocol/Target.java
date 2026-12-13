package com.mcstudio.bridge.protocol;

import java.util.Objects;
import java.util.UUID;

/**
 * Entity that a pose, property, transform, or lifecycle packet drives. Resolved to a {@link UUID} on the client.
 * <p>
 * Wire encodings (MessagePack):
 * <ul>
 * <li>{@code 0} ({@link #SELECTED}): entity picked with {@code /mcsb select} (or last spawned actor; fallback local player)</li>
 * <li>{@code 1} ({@link #PLAYER}): local player</li>
 * <li>integer {@code >= 2} ({@link Slot}): compact mod-assigned actor mapping ID (1 byte on wire for {@code 2..127})</li>
 * <li>36-char canonical UUID string ({@link EntityUuid}): direct entity UUID addressing</li>
 * </ul>
 */
public sealed interface Target permits Target.Special, Target.Slot, Target.EntityUuid {
    /** The entity picked with {@code /mcsb select} (or the actor last spawned with {@code /mcsb actor spawn}). */
    Target SELECTED = new Special(0, "SELECTED");
    /** The local player. */
    Target PLAYER = new Special(1, "PLAYER");

    /** First integer ID reserved for dynamically mapped studio actors ({@code 0} and {@code 1} are legacy specials). */
    int FIRST_ACTOR_SLOT = 2;

    record Special(int id, String name) implements Target {
        @Override
        public String toString() {
            return name;
        }
    }

    /** Compact integer actor slot ID ({@code >= 2}), mapped to an entity UUID in {@code ClientTargets}. */
    record Slot(int id) implements Target {
        public Slot {
            if (id < FIRST_ACTOR_SLOT) {
                throw new IllegalArgumentException("actor slot id must be >= " + FIRST_ACTOR_SLOT + ", got " + id);
            }
        }
    }

    /** Direct Minecraft entity UUID target. */
    record EntityUuid(UUID uuid) implements Target {
        public EntityUuid {
            Objects.requireNonNull(uuid, "uuid");
        }
    }

    /**
     * Resolves a non-negative integer wire target: {@code 0 -> SELECTED}, {@code 1 -> PLAYER},
     * {@code >= 2 -> Slot(id)}, negative -> {@code null}.
     */
    static Target byId(int id) {
        if (id == 0) {
            return SELECTED;
        }
        if (id == 1) {
            return PLAYER;
        }
        if (id >= FIRST_ACTOR_SLOT) {
            return new Slot(id);
        }
        return null;
    }

    static Target ofSlot(int slotId) {
        return new Slot(slotId);
    }

    static Target ofUuid(UUID uuid) {
        return new EntityUuid(uuid);
    }

    /**
     * Strictly parses a 36-character canonical UUID string ({@code 8-4-4-4-12} hex).
     * Returns {@code null} if malformed.
     */
    static Target parseUuid(String raw) {
        if (raw == null || raw.length() != 36) {
            return null;
        }
        if (raw.charAt(8) != '-' || raw.charAt(13) != '-' || raw.charAt(18) != '-' || raw.charAt(23) != '-') {
            return null;
        }
        try {
            return new EntityUuid(UUID.fromString(raw));
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
