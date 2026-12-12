package com.mcstudio.bridge.pose;

import java.util.regex.Pattern;

/**
 * Model ids understood by the client renderer:
 * <ul>
 * <li>{@code player}: the entity's own skin (players) or the default skin for its UUID</li>
 * <li>{@code player:<name>}: the skin of the Minecraft account {@code name}</li>
 * <li>{@code bbmodel:<id>}: {@code <gamedir>/mcstudio/models/<id>.bbmodel}</li>
 * </ul>
 */
public final class ModelIds {
    public static final String PLAYER = "player";
    public static final String PLAYER_PREFIX = "player:";
    public static final String BBMODEL_PREFIX = "bbmodel:";

    private static final Pattern PLAYER_NAME = Pattern.compile("[A-Za-z0-9_]{1,16}");
    // No dots or slashes: the id becomes a file name and must not escape the models folder.
    private static final Pattern BBMODEL_ID = Pattern.compile("[A-Za-z0-9_-]{1,64}");
    private static final Pattern BONE_NAME = Pattern.compile("[A-Za-z0-9_.-]{1,64}");

    private ModelIds() {
    }

    public static boolean isValid(String modelId) {
        if (PLAYER.equals(modelId)) {
            return true;
        }
        if (modelId.startsWith(PLAYER_PREFIX)) {
            return PLAYER_NAME.matcher(modelId.substring(PLAYER_PREFIX.length())).matches();
        }
        if (modelId.startsWith(BBMODEL_PREFIX)) {
            return isValidBbmodelId(modelId.substring(BBMODEL_PREFIX.length()));
        }
        return false;
    }

    /** @param id the part after {@code bbmodel:}; also the file name stem and the UPLOAD_MODEL key */
    public static boolean isValidBbmodelId(String id) {
        return BBMODEL_ID.matcher(id).matches();
    }

    public static boolean isValidBoneName(String name) {
        return BONE_NAME.matcher(name).matches();
    }

    /** @return the skin owner name for {@code player:<name>}, else {@code null}. */
    public static String skinName(String modelId) {
        return modelId.startsWith(PLAYER_PREFIX) ? modelId.substring(PLAYER_PREFIX.length()) : null;
    }

    /** @return the bbmodel id for {@code bbmodel:<id>}, else {@code null}. */
    public static String bbmodelId(String modelId) {
        return modelId.startsWith(BBMODEL_PREFIX) ? modelId.substring(BBMODEL_PREFIX.length()) : null;
    }
}
