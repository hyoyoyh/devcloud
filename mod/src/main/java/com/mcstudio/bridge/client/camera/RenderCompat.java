package com.mcstudio.bridge.client.camera;

import java.lang.reflect.Method;

import org.slf4j.Logger;

import com.mojang.logging.LogUtils;

import net.neoforged.fml.ModList;

/** Detects renderer mods that change what the virtual camera pass may safely do. Everything is optional (reflection). */
public final class RenderCompat {
    private static final Logger LOGGER = LogUtils.getLogger();
    private static final String[] IRIS_IDS = {"iris", "oculus"};
    private static final String[] SODIUM_IDS = {"sodium", "embeddium"};

    private static Boolean irisLoaded;
    private static Method irisGetInstance;
    private static Method irisShaderPackInUse;

    private RenderCompat() {
    }

    static boolean sodiumLike() {
        return anyLoaded(SODIUM_IDS);
    }

    /**
     * Whether an Iris shader pack is active. If Iris is installed but its API cannot be reached, assume it is: the
     * fallback (mirror) is always safe, a second world render under a shader pipeline is not.
     */
    static boolean irisShadersActive() {
        if (irisLoaded == null) {
            irisLoaded = anyLoaded(IRIS_IDS);
            if (irisLoaded) {
                try {
                    Class<?> api = Class.forName("net.irisshaders.iris.api.v0.IrisApi");
                    irisGetInstance = api.getMethod("getInstance");
                    irisShaderPackInUse = api.getMethod("isShaderPackInUse");
                } catch (ReflectiveOperationException | LinkageError e) {
                    LOGGER.warn("Iris is installed but its API was not found; the camera stream will mirror the main view", e);
                }
            }
        }
        if (!irisLoaded) {
            return false;
        }
        if (irisGetInstance == null) {
            return true;
        }
        try {
            return (boolean) irisShaderPackInUse.invoke(irisGetInstance.invoke(null));
        } catch (ReflectiveOperationException | RuntimeException e) {
            return true;
        }
    }

    /**
     * Toggles Iris shaders on/off via reflection when Iris is installed; safely ignored otherwise.
     *
     * @return true if Iris was present and the toggle was invoked
     */
    public static boolean setIrisShadersEnabled(boolean enabled) {
        if (!anyLoaded(IRIS_IDS)) {
            return false;
        }
        try {
            Class<?> iris = Class.forName("net.irisshaders.iris.Iris");
            Object config = iris.getMethod("getIrisConfig").invoke(null);
            if (config == null) {
                return false;
            }
            config.getClass().getMethod("setShadersEnabled", boolean.class).invoke(config, enabled);
            config.getClass().getMethod("save").invoke(config);
            iris.getMethod("reload").invoke(null);
            LOGGER.info("Toggled Iris shaders -> {}", enabled);
            return true;
        } catch (Throwable t) {
            LOGGER.warn("Iris shader toggle skipped (API mismatch or unavailable): {}", t.getMessage());
            return false;
        }
    }

    private static boolean anyLoaded(String[] ids) {
        ModList mods = ModList.get();
        for (String id : ids) {
            if (mods != null && mods.isLoaded(id)) {
                return true;
            }
        }
        return false;
    }
}
