package com.mcstudio.bridge.protocol;

/**
 * Wire protocol constants. The canonical byte-level spec lives in {@code docs/protocol.md}.
 * Every WebSocket binary frame carries exactly one MessagePack array: {@code [type, ...fields]}.
 */
public final class Protocol {
    public static final int VERSION = 4;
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
    /** Turns the virtual camera video stream on/off for this connection. */
    public static final int C2S_CAMERA_STREAM = 0x15;
    /** Current virtual camera pose, sampled by the web timeline (up to 60 Hz). */
    public static final int C2S_SET_VIRTUAL_CAMERA = 0x16;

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
    /** One JPEG frame of the virtual camera stream. */
    public static final int S2C_VIDEO_FRAME = 0x92;
    /** Main camera at the moment F9 was pressed in game. */
    public static final int S2C_CAMERA_SNAPSHOT = 0x93;

    // VIDEO_FRAME modes: what the frame shows
    /** Rendered from the virtual camera pose. */
    public static final int VIDEO_MODE_WORLD = 0;
    /** Copy of the main view: the dashboard has not activated the virtual camera. */
    public static final int VIDEO_MODE_MIRROR = 1;
    /** Copy of the main view: an Iris shader pack is active, a second world render is not safe. */
    public static final int VIDEO_MODE_MIRROR_SHADER = 2;
    /** Copy of the main view: "Fabulous" graphics composites translucency into the real main target. */
    public static final int VIDEO_MODE_MIRROR_FABULOUS = 3;
    /** Copy of the main view: the virtual render failed once this session (incompatible mod), see the log. */
    public static final int VIDEO_MODE_MIRROR_FALLBACK = 4;

    public static final int VIDEO_WIDTH = 640;
    public static final int VIDEO_HEIGHT = 360;
    public static final int VIDEO_FPS = 24;
    public static final float VIDEO_JPEG_QUALITY = 0.75f;
    public static final int S2C_ERROR = 0xFF;

    // ERROR codes
    public static final int ERR_PROTOCOL_MISMATCH = 1;
    public static final int ERR_MALFORMED = 2;
    public static final int ERR_UNKNOWN_PACKET = 3;
    public static final int ERR_UNSUPPORTED_FRAME = 4;

    private Protocol() {
    }
}
