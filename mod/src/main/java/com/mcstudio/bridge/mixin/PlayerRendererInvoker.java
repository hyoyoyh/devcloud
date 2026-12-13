package com.mcstudio.bridge.mixin;

import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Invoker;

import net.minecraft.client.model.HumanoidModel;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.renderer.entity.player.PlayerRenderer;
import net.minecraft.world.InteractionHand;

/** Vanilla's arm pose choice (bow, crossbow, shield, spyglass, ...) for the F7 replay limb sampler. */
@Mixin(PlayerRenderer.class)
public interface PlayerRendererInvoker {
    @Invoker("getArmPose")
    static HumanoidModel.ArmPose mcsb$getArmPose(AbstractClientPlayer player, InteractionHand hand) {
        throw new AssertionError("mixin not applied");
    }
}
