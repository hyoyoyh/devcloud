package com.mcstudio.bridge.protocol;

/**
 * A camera in Minecraft world space: position in blocks, angles in degrees with the vanilla {@code Camera} meaning
 * (yaw 0 looks south (+Z), yaw 90 looks west; positive pitch looks down; roll around the view axis), vertical FOV in degrees.
 */
public record CameraPose(double x, double y, double z, float yaw, float pitch, float roll, float fov) {
    public static final float MIN_FOV = 1f;
    public static final float MAX_FOV = 170f;
}
