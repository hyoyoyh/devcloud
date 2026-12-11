package com.mcstudio.bridge.protocol;

public class ProtocolException extends Exception {
    private final int code;

    public ProtocolException(int code, String message) {
        super(message);
        this.code = code;
    }

    public int code() {
        return code;
    }
}
