package com.mcstudio.bridge;

import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.decoration.ArmorStand;
import net.minecraft.world.level.Level;

/** Locates the armor stand that the dashboard drives. Shared by the client and dedicated-server appliers. */
public final class TargetFinder {
    /** Custom name that marks the preferred target; {@code /mcsb spawn} creates one. */
    public static final String TARGET_NAME = "mcsb";
    public static final double SEARCH_RADIUS = 64;

    private TargetFinder() {
    }

    public static boolean isNamedTarget(Entity entity) {
        return entity.hasCustomName() && TARGET_NAME.equals(entity.getCustomName().getString());
    }

    /** Nearest armor stand named {@value #TARGET_NAME} around {@code center}, else the nearest armor stand at all. */
    public static ArmorStand nearestArmorStand(Level level, Entity center) {
        ArmorStand best = null;
        boolean bestNamed = false;
        double bestDist = Double.MAX_VALUE;
        for (ArmorStand stand : level.getEntitiesOfClass(ArmorStand.class, center.getBoundingBox().inflate(SEARCH_RADIUS))) {
            boolean named = isNamedTarget(stand);
            double dist = stand.distanceToSqr(center);
            if ((named && !bestNamed) || (named == bestNamed && dist < bestDist)) {
                best = stand;
                bestNamed = named;
                bestDist = dist;
            }
        }
        return best;
    }
}
