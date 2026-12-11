package com.mcstudio.bridge.client;

import java.util.UUID;

import com.mcstudio.bridge.protocol.Target;

import net.minecraft.client.Minecraft;

/**
 * Maps protocol {@link Target}s to entity UUIDs. Written by the client/integrated-server threads (commands),
 * read by Netty threads, hence volatile.
 */
public final class ClientTargets {
    private volatile UUID selected;
    private volatile String selectedName = "";

    public void select(UUID uuid, String name) {
        this.selected = uuid;
        this.selectedName = name;
    }

    public UUID selected() {
        return selected;
    }

    public String selectedName() {
        return selectedName;
    }

    /** The local player's UUID is the account profile id, known even before a world is joined. */
    public UUID localPlayer() {
        return Minecraft.getInstance().getUser().getProfileId();
    }

    public UUID resolve(Target target) {
        return switch (target) {
            case SELECTED -> selected;
            case PLAYER -> localPlayer();
        };
    }

    public boolean isTarget(UUID uuid) {
        return uuid.equals(selected) || uuid.equals(localPlayer());
    }
}
