package com.mcstudio.bridge.protocol;

/**
 * Wire protocol constants. The canonical byte-level spec lives in {@code docs/protocol.md}.
 * Every WebSocket binary frame carries exactly one MessagePack array: {@code [type, ...fields]}.
 */
public final class Protocol {
    public static final int VERSION = 1;
    public static final int DEFAULT_PORT = 25580;

    // C2S (web -> mod)
    public static final int C2S_HELLO = 0x01;
    public static final int C2S_PING = 0x02;
    public static final int C2S_SET_HEAD_ROT = 0x10;

    // S2C (mod -> web)
    public static final int S2C_WELCOME = 0x81;
    public static final int S2C_PONG = 0x82;
    public static final int S2C_STATUS = 0x90;
    public static final int S2C_ERROR = 0xFF;

    // ERROR codes
    public static final int ERR_PROTOCOL_MISMATCH = 1;
    public static final int ERR_MALFORMED = 2;
    public static final int ERR_UNKNOWN_PACKET = 3;
    public static final int ERR_UNSUPPORTED_FRAME = 4;

    private Protocol() {
    }
}
