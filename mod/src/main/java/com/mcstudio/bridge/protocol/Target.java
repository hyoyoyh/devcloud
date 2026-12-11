package com.mcstudio.bridge.protocol;

/** Entity that a pose packet drives. Resolved to a UUID on the client. */
public enum Target {
    /** The entity picked with {@code /mcsb select} (or the actor last spawned with {@code /mcsb actor spawn}). */
    SELECTED(0),
    /** The local player. */
    PLAYER(1);

    private final int id;

    Target(int id) {
        this.id = id;
    }

    public int id() {
        return id;
    }

    public static Target byId(int id) {
        for (Target t : values()) {
            if (t.id == id) {
                return t;
            }
        }
        return null;
    }
}
