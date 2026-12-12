package com.mcstudio.bridge.mixin;

import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

import com.mcstudio.bridge.client.camera.CaptureState;
import com.mcstudio.bridge.protocol.CameraPose;

import net.minecraft.client.Camera;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.level.BlockGetter;

/**
 * During the virtual camera pass, {@code Camera.setup} still runs for the real camera entity (fog, fluid and light
 * checks need one), then this replaces its result with the dashboard's pose. {@code detached} makes the level renderer
 * draw the player as well, as it would in third person.
 */
@Mixin(Camera.class)
public abstract class CameraMixin {
    @Shadow
    private boolean detached;

    @Shadow
    protected abstract void setPosition(double x, double y, double z);

    @Shadow
    protected abstract void setRotation(float yRot, float xRot, float roll);

    @Inject(method = "setup", at = @At("TAIL"))
    private void mcsb$applyVirtualCamera(BlockGetter level, Entity entity, boolean detached, boolean thirdPersonReverse,
            float partialTick, CallbackInfo ci) {
        CameraPose pose = CaptureState.pose();
        if (pose == null) {
            return;
        }
        this.detached = true;
        setRotation(pose.yaw(), pose.pitch(), pose.roll());
        setPosition(pose.x(), pose.y(), pose.z());
    }
}
