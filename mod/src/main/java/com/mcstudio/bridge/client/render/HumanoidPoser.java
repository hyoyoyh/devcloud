package com.mcstudio.bridge.client.render;

import java.util.Map;

import com.mcstudio.bridge.pose.BoneTransform;

import net.minecraft.client.model.PlayerModel;
import net.minecraft.client.model.geom.ModelPart;
import net.minecraft.client.model.geom.PartPose;
import net.minecraft.util.Mth;

/**
 * Applies studio bone transforms to a {@link PlayerModel}. Bone names follow vanilla part names:
 * {@code head, body, right_arm, left_arm, right_leg, left_leg}. Bones that are not posed keep the vanilla
 * animation (walking, looking around), so a pose can drive just the head, for example.
 */
public final class HumanoidPoser {
    private HumanoidPoser() {
    }

    public static void apply(PlayerModel<?> model, Map<String, BoneTransform> bones) {
        if (bones.isEmpty()) {
            return;
        }
        pose(model.head, bones.get("head"));
        pose(model.body, bones.get("body"));
        pose(model.rightArm, bones.get("right_arm"));
        pose(model.leftArm, bones.get("left_arm"));
        pose(model.rightLeg, bones.get("right_leg"));
        pose(model.leftLeg, bones.get("left_leg"));
        // Second skin layer follows its base part, exactly like PlayerModel.setupAnim does.
        model.hat.copyFrom(model.head);
        model.jacket.copyFrom(model.body);
        model.rightSleeve.copyFrom(model.rightArm);
        model.leftSleeve.copyFrom(model.leftArm);
        model.rightPants.copyFrom(model.rightLeg);
        model.leftPants.copyFrom(model.leftLeg);
    }

    /** Absolute pose relative to the part's rest position; protocol Y is up while ModelPart Y points down. */
    private static void pose(ModelPart part, BoneTransform t) {
        if (t == null) {
            return;
        }
        PartPose rest = part.getInitialPose();
        part.xRot = rest.xRot + t.rx() * Mth.DEG_TO_RAD;
        part.yRot = rest.yRot + t.ry() * Mth.DEG_TO_RAD;
        part.zRot = rest.zRot + t.rz() * Mth.DEG_TO_RAD;
        part.x = rest.x + t.px();
        part.y = rest.y - t.py();
        part.z = rest.z + t.pz();
        part.xScale = t.sx();
        part.yScale = t.sy();
        part.zScale = t.sz();
    }
}
