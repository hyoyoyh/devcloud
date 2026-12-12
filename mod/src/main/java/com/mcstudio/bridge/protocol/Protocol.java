package com.mcstudio.bridge.protocol;

/**
 * Wire protocol constants. The canonical byte-level spec lives in {@code docs/protocol.md}.
 * Every WebSocket binary frame carries exactly one MessagePack array: {@code [type, ...fields]}.
 */
public final class Protocol {
    public static final int VERSION = 3;
    public static final int DEFAULT_PORT = 25580;

    // C2S (web -> mod)
    public static final int C2S_HELLO = 0x01;
    public static final int C2S_PING = 0x02;
    /** v1 compatibility: same as SET_BONES with a single {@code head} rotation. */
    public static final int C2S_SET_HEAD_ROT = 0x10;
    public static final int C2S_SET_BONES = 0x11;
    public static final int C2S_SET_MODEL = 0x12;
    public static final int C2S_RESET_POSE = 0x13;
    /** One-off upload of a whole {@code .bbmodel} file; may exceed {@link #MAX_POSE_FRAME_BYTES}. */
    public static final int C2S_UPLOAD_MODEL = 0x14;

    public static final int MAX_BONES_PER_PACKET = 64;
    /** Every packet except UPLOAD_MODEL must fit in this many bytes. */
    public static final int MAX_POSE_FRAME_BYTES = 64 * 1024;
    /** Largest accepted {@code .bbmodel} payload of UPLOAD_MODEL. */
    public static final int MAX_UPLOAD_BYTES = 16 * 1024 * 1024;

    // S2C (mod -> web)
    public static final int S2C_WELCOME = 0x81;
    public static final int S2C_PONG = 0x82;
    public static final int S2C_STATUS = 0x90;
    public static final int S2C_MODEL_STATUS = 0x91;
    public static final int S2C_ERROR = 0xFF;

    // ERROR codes
    public static final int ERR_PROTOCOL_MISMATCH = 1;
    public static final int ERR_MALFORMED = 2;
    public static final int ERR_UNKNOWN_PACKET = 3;
    public static final int ERR_UNSUPPORTED_FRAME = 4;

    private Protocol() {
    }
}
