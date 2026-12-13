package com.mcstudio.bridge.client.camera;

import java.util.LinkedHashMap;
import java.util.Map;

import org.slf4j.Logger;

import com.mcstudio.bridge.mixin.PlayerRendererInvoker;
import com.mcstudio.bridge.pose.BoneTransform;
import com.mojang.logging.LogUtils;

import net.minecraft.client.Minecraft;
import net.minecraft.client.model.HumanoidModel;
import net.minecraft.client.model.PlayerModel;
import net.minecraft.client.model.geom.ModelLayers;
import net.minecraft.client.model.geom.ModelPart;
import net.minecraft.client.model.geom.PartPose;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.util.Mth;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.entity.HumanoidArm;

/**
 * Reads the local player's limb angles for F7 replay recording by running the vanilla player animation
 * ({@code prepareMobModel} + {@code setupAnim}, exactly as {@code LivingEntityRenderer}/{@code PlayerRenderer} feed
 * it) on a private, never-rendered {@link PlayerModel}. Works in first person too, where the player model is not
 * drawn. No math of our own: each part's pose minus its rest pose is reported in the {@code HumanoidPoser}
 * convention, so replaying the values on a {@code player} actor reproduces the same pose.
 */
public final class ReplayLimbSampler {
    /** Vanilla part names, the same as {@code HumanoidPoser} and the web humanoid rig. */
    public static final String[] BONES = { "head", "body", "right_arm", "left_arm", "right_leg", "left_leg" };

    private static final Logger LOGGER = LogUtils.getLogger();

    private static ModelPart root;
    private static PlayerModel<AbstractClientPlayer> model;
    private static boolean armPoseFailed;

    private ReplayLimbSampler() {
    }

    /** Pose of the six humanoid parts at the end of the current client tick (partialTick 1). */
    public static Map<String, BoneTransform> sample(AbstractClientPlayer player) {
        PlayerModel<AbstractClientPlayer> m = model();
        root.getAllParts().forEach(ModelPart::resetPose);

        final float partialTick = 1.0f;
        m.attackTime = player.getAttackAnim(partialTick);
        boolean shouldSit = player.isPassenger() && player.getVehicle() != null
                && player.getVehicle().shouldRiderSit();
        m.riding = shouldSit;
        m.young = player.isBaby();
        m.crouching = player.isCrouching();
        setArmPoses(m, player);

        float netHeadYaw = Mth.wrapDegrees(player.getYHeadRot() - player.yBodyRot);
        float headPitch = player.getXRot();
        float ageInTicks = player.tickCount + partialTick;
        float walkSpeed = 0.0f;
        float walkPos = 0.0f;
        if (!shouldSit && player.isAlive()) {
            walkSpeed = Math.min(1.0f, player.walkAnimation.speed(partialTick));
            walkPos = player.walkAnimation.position(partialTick);
            if (player.isBaby()) {
                walkPos *= 3.0f;
            }
        }
        m.prepareMobModel(player, walkPos, walkSpeed, partialTick);
        m.setupAnim(player, walkPos, walkSpeed, ageInTicks, netHeadYaw, headPitch);

        Map<String, BoneTransform> out = new LinkedHashMap<>();
        out.put("head", read(m.head));
        out.put("body", read(m.body));
        out.put("right_arm", read(m.rightArm));
        out.put("left_arm", read(m.leftArm));
        out.put("right_leg", read(m.rightLeg));
        out.put("left_leg", read(m.leftLeg));
        return out;
    }

    /** Inverse of {@code HumanoidPoser.pose}: degrees from rest, position with protocol Y up. */
    private static BoneTransform read(ModelPart part) {
        PartPose rest = part.getInitialPose();
        return new BoneTransform(
                round(Mth.wrapDegrees((part.xRot - rest.xRot) * Mth.RAD_TO_DEG)),
                round(Mth.wrapDegrees((part.yRot - rest.yRot) * Mth.RAD_TO_DEG)),
                round(Mth.wrapDegrees((part.zRot - rest.zRot) * Mth.RAD_TO_DEG)),
                round(part.x - rest.x),
                round(-(part.y - rest.y)),
                round(part.z - rest.z),
                1, 1, 1);
    }

    /** 0.01 steps: keeps keyframes readable and removes float noise such as -0.0000001. */
    private static float round(float v) {
        float r = Math.round(v * 100.0f) / 100.0f;
        return r == 0.0f ? 0.0f : r;
    }

    /** Same as {@code PlayerRenderer.setModelProperties}. */
    private static void setArmPoses(PlayerModel<AbstractClientPlayer> m, AbstractClientPlayer player) {
        HumanoidModel.ArmPose main = armPose(player, InteractionHand.MAIN_HAND);
        HumanoidModel.ArmPose off = armPose(player, InteractionHand.OFF_HAND);
        if (main.isTwoHanded()) {
            off = player.getOffhandItem().isEmpty() ? HumanoidModel.ArmPose.EMPTY : HumanoidModel.ArmPose.ITEM;
        }
        if (player.getMainArm() == HumanoidArm.RIGHT) {
            m.rightArmPose = main;
            m.leftArmPose = off;
        } else {
            m.rightArmPose = off;
            m.leftArmPose = main;
        }
    }

    private static HumanoidModel.ArmPose armPose(AbstractClientPlayer player, InteractionHand hand) {
        if (!armPoseFailed) {
            try {
                return PlayerRendererInvoker.mcsb$getArmPose(player, hand);
            } catch (Throwable t) {
                armPoseFailed = true;
                LOGGER.warn("Vanilla arm pose lookup failed, F7 replay records plain held items", t);
            }
        }
        return player.getItemInHand(hand).isEmpty() ? HumanoidModel.ArmPose.EMPTY : HumanoidModel.ArmPose.ITEM;
    }

    private static PlayerModel<AbstractClientPlayer> model() {
        if (model == null) {
            root = Minecraft.getInstance().getEntityModels().bakeLayer(ModelLayers.PLAYER);
            model = new PlayerModel<>(root, false);
        }
        return model;
    }
}
