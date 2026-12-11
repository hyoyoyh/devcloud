package com.mcstudio.bridge.protocol;

/** Entity that a {@link C2SPacket.SetHeadRot} drives. */
public enum Target {
    /** Nearest armor stand (one named {@code mcsb} wins). Supports full X/Y/Z head pose. */
    ARMOR_STAND(0),
    /** The local player. X = pitch, Y = yaw, Z is ignored. */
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
