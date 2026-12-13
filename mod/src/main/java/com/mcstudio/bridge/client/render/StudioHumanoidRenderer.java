package com.mcstudio.bridge.client.render;

import com.mcstudio.bridge.client.ClientBridge;
import com.mcstudio.bridge.client.ClientTextureRegistry;
import com.mcstudio.bridge.client.bbmodel.LoadedBbModel;
import com.mcstudio.bridge.client.bbmodel.BbModelLibrary;
import com.mcstudio.bridge.client.bbmodel.BbModelRenderer;
import com.mcstudio.bridge.pose.ActorProps;
import com.mcstudio.bridge.pose.ActorTransform;
import com.mcstudio.bridge.pose.ModelIds;
import com.mcstudio.bridge.pose.PoseState;
import com.mojang.blaze3d.vertex.PoseStack;

import net.minecraft.client.model.HumanoidArmorModel;
import net.minecraft.client.model.geom.ModelLayers;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.RenderType;
import net.minecraft.client.renderer.entity.EntityRendererProvider;
import net.minecraft.client.renderer.entity.LivingEntityRenderer;
import net.minecraft.client.renderer.entity.layers.CustomHeadLayer;
import net.minecraft.client.renderer.entity.layers.HumanoidArmorLayer;
import net.minecraft.client.renderer.entity.layers.ItemInHandLayer;
import net.minecraft.client.resources.PlayerSkin;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.entity.LivingEntity;

/**
 * The one renderer of the studio pipeline. Used directly for {@code StudioActorEntity}, and substituted for the
 * vanilla renderer of any player or mob that has an entry in the pose registry (see {@link StudioRenderHooks}),
 * so actors and the local player go through exactly the same model + bone path.
 * <ul>
 * <li>{@code bbmodel:<id>}: drawn by {@link BbModelRenderer} (falls back to the humanoid while loading)</li>
 * <li>{@code player} / {@code player:<name>}: player model with that skin; armor, held items and heads render
 * on top and follow the posed bones</li>
 * </ul>
 */
public class StudioHumanoidRenderer<T extends LivingEntity> extends LivingEntityRenderer<T, StudioPlayerModel<T>> {
    private final StudioPlayerModel<T> wideModel;
    private final StudioPlayerModel<T> slimModel;
    private PlayerSkin currentSkin;
    private ActorProps currentProps = ActorProps.DEFAULT;

    public StudioHumanoidRenderer(EntityRendererProvider.Context context) {
        super(context, new StudioPlayerModel<>(context.bakeLayer(ModelLayers.PLAYER), false), 0.5f);
        this.wideModel = this.model;
        this.slimModel = new StudioPlayerModel<>(context.bakeLayer(ModelLayers.PLAYER_SLIM), true);
        addLayer(new HumanoidArmorLayer<>(this,
                new HumanoidArmorModel<>(context.bakeLayer(ModelLayers.PLAYER_INNER_ARMOR)),
                new HumanoidArmorModel<>(context.bakeLayer(ModelLayers.PLAYER_OUTER_ARMOR)),
                context.getModelManager()));
        addLayer(new ItemInHandLayer<>(this, context.getItemInHandRenderer()));
        addLayer(new CustomHeadLayer<>(this, context.getModelSet(), context.getItemInHandRenderer()));
    }

    @Override
    public void render(T entity, float entityYaw, float partialTick, PoseStack poseStack, MultiBufferSource buffer,
            int packedLight) {
        PoseState pose = ClientBridge.REGISTRY.get(entity.getUUID());
        ActorProps props = pose == null ? ActorProps.DEFAULT : pose.props();
        this.shadowRadius = props.visible() ? 0.5f : 0.0f;
        if (!props.visible()) {
            StudioRenderHooks.markRendered(entity.getUUID(), pose);
            return;
        }
        int effectiveLight = props.resolvePackedLight(packedLight);
        String modelId = pose == null ? ModelIds.PLAYER : pose.modelId();

        String bbmodelId = ModelIds.bbmodelId(modelId);
        if (bbmodelId != null) {
            LoadedBbModel bbmodel = BbModelLibrary.get(bbmodelId);
            if (bbmodel != null) {
                BbModelRenderer.render(entity, bbmodel, pose, partialTick, poseStack, buffer, effectiveLight);
                StudioRenderHooks.markRendered(entity.getUUID(), pose);
                return;
            }
            if (BbModelLibrary.isLoading(bbmodelId)) {
                return; // first version still decoding/uploading: draw nothing rather than flash the humanoid
            }
        }

        currentProps = props;
        currentSkin = SkinResolver.skinFor(entity, modelId);
        this.model = currentSkin.model() == PlayerSkin.Model.SLIM ? slimModel : wideModel;
        this.model.crouching = entity.isCrouching();
        this.model.setTintColor(props.colorArgb());
        try {
            super.render(entity, entityYaw, partialTick, poseStack, buffer, effectiveLight);
            if (InGameGizmoRenderer.shouldDrawFor(entity)) {
                InGameGizmoRenderer.renderHumanoidOverlay(entity, this.model, partialTick, poseStack, buffer);
            }
        } finally {
            this.model.setTintColor(ActorProps.DEFAULT_COLOR);
            this.currentProps = ActorProps.DEFAULT;
        }
    }

    @Override
    protected RenderType getRenderType(T entity, boolean bodyVisible, boolean translucent, boolean glowing) {
        ResourceLocation texture = this.getTextureLocation(entity);
        if (currentProps != null && currentProps.isTranslucent()) {
            return RenderType.entityTranslucent(texture);
        }
        return super.getRenderType(entity, bodyVisible, translucent, glowing);
    }

    @Override
    public ResourceLocation getTextureLocation(T entity) {
        if (currentProps != null && !currentProps.textureId().isEmpty()) {
            ResourceLocation override = ClientTextureRegistry.get(currentProps.textureId());
            if (override != null) {
                return override;
            }
            if (currentProps.textureId().contains(":")) {
                ResourceLocation parsed = ResourceLocation.tryParse(currentProps.textureId());
                if (parsed != null) {
                    return parsed;
                }
            }
        }
        return currentSkin != null ? currentSkin.texture() : SkinResolver.skinFor(entity, ModelIds.PLAYER).texture();
    }

    @Override
    protected void scale(T entity, PoseStack poseStack, float partialTick) {
        PoseState pose = ClientBridge.REGISTRY.get(entity.getUUID());
        ActorTransform tf = pose == null ? null : pose.transform();
        if (tf != null && tf.hasCustomScale()) {
            poseStack.scale(0.9375f * tf.scaleX(), 0.9375f * tf.scaleY(), 0.9375f * tf.scaleZ());
        } else {
            poseStack.scale(0.9375f, 0.9375f, 0.9375f); // same as PlayerRenderer
        }
    }
}
