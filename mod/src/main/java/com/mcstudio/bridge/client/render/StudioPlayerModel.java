package com.mcstudio.bridge.client.render;

import com.mcstudio.bridge.client.ClientBridge;
import com.mcstudio.bridge.pose.ActorProps;
import com.mcstudio.bridge.pose.PoseState;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexConsumer;

import net.minecraft.client.model.PlayerModel;
import net.minecraft.client.model.geom.ModelPart;
import net.minecraft.world.entity.LivingEntity;

/** Player-shaped model whose bones are overridden from the pose registry after the vanilla animation runs. */
public class StudioPlayerModel<T extends LivingEntity> extends PlayerModel<T> {
    private int tintColor = ActorProps.DEFAULT_COLOR;

    public StudioPlayerModel(ModelPart root, boolean slim) {
        super(root, slim);
    }

    public void setTintColor(int colorArgb) {
        this.tintColor = colorArgb;
    }

    @Override
    public void renderToBuffer(PoseStack poseStack, VertexConsumer buffer, int packedLight, int packedOverlay,
            int color) {
        super.renderToBuffer(poseStack, buffer, packedLight, packedOverlay, ActorProps.multiplyArgb(color, tintColor));
    }

    @Override
    public void setupAnim(T entity, float limbSwing, float limbSwingAmount, float ageInTicks, float netHeadYaw,
            float headPitch) {
        super.setupAnim(entity, limbSwing, limbSwingAmount, ageInTicks, netHeadYaw, headPitch);
        PoseState pose = ClientBridge.REGISTRY.get(entity.getUUID());
        if (pose == null) {
            return;
        }
        // Sampled with the local clock every frame, independent of the 20 Hz game tick.
        HumanoidPoser.apply(this, pose.sample(System.nanoTime()));
        StudioRenderHooks.markRendered(entity.getUUID(), pose);
    }
}
