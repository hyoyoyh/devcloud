package com.mcstudio.bridge.mixin;

import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

import com.mcstudio.bridge.client.camera.CaptureState;
import com.mcstudio.bridge.client.camera.LevelRendererHooks;

import net.minecraft.client.Camera;
import net.minecraft.client.renderer.LevelRenderer;
import net.minecraft.client.renderer.culling.Frustum;

/**
 * Keeps the virtual camera pass away from state the main view depends on. Both injections are optional
 * ({@code require = 0}): a renderer mod that replaces these methods only costs the protection, never a crash.
 */
@Mixin(LevelRenderer.class)
public abstract class LevelRendererMixin implements LevelRendererHooks {
    @Shadow
    private double prevCamRotX;

    @Shadow
    private void applyFrustum(Frustum frustum) {
        throw new AssertionError();
    }

    /**
     * Vanilla rebuilds the section occlusion graph asynchronously whenever the camera crosses an 8-block cell, reading
     * the shared main camera from a worker thread. Alternating two cameras every frame would keep invalidating it and
     * let the main view draw with the virtual camera's graph (chunk flicker). Instead the virtual pass reuses the graph
     * the main camera built and only applies its own frustum to it.
     */
    @Inject(method = "setupRender", at = @At("HEAD"), cancellable = true, require = 0)
    private void mcsb$reuseOcclusionGraph(Camera camera, Frustum frustum, boolean hasCapturedFrustum, boolean isSpectator,
            CallbackInfo ci) {
        if (CaptureState.active() && CaptureState.vanillaTerrain()) {
            applyFrustum(LevelRenderer.offsetFrustum(frustum));
            ci.cancel();
        }
    }

    /** The outline post chain composites into the real main target, not the swapped one: skip it in the virtual pass. */
    @Inject(method = "shouldShowEntityOutlines", at = @At("HEAD"), cancellable = true, require = 0)
    private void mcsb$noOutlinesInVirtualPass(CallbackInfoReturnable<Boolean> cir) {
        if (CaptureState.active()) {
            cir.setReturnValue(false);
        }
    }

    @Override
    public void mcsb$refreshVisibleSections() {
        // NaN never equals the next frame's rotation bucket, so setupRender re-applies the main camera's frustum.
        prevCamRotX = Double.NaN;
    }
}
