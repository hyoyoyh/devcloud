// F7 in-game replay recording: turns REPLAY_FRAME samples into actor keyframes.
// The mod only samples (camera, player transform, vanilla limb angles at 20 Hz); every mapping lives here.
import { convertHumanoidBoneSpace } from '../bbmodel/humanoidModel';
import type { Bone, ReplayBone, ReplayFrame } from '../protocol/packets';
import { setKey, setLength } from '../timeline/model';
import { setBbsKey } from './bbsEvaluator';
import type { Actor } from './types';

/** Minecraft client ticks per second: one REPLAY_FRAME per tick. */
export const REPLAY_TICK_RATE = 20;

/** Parts the mod records, in the order shown in the Fix settings. */
export const REPLAY_LIMB_BONES = ['head', 'body', 'right_arm', 'left_arm', 'right_leg', 'left_leg'] as const;
export type ReplayLimbBone = (typeof REPLAY_LIMB_BONES)[number];

export const REPLAY_LIMB_LABELS: Record<ReplayLimbBone, string> = {
  head: '머리',
  body: '몸통',
  right_arm: '오른팔',
  left_arm: '왼팔',
  right_leg: '오른다리',
  left_leg: '왼다리',
};

const FIXED_STORAGE_KEY = 'mcstudio.replayFixedBones.v1';

/**
 * Timeline frame of a recorded tick. Ticks are 1/20 s; the timeline runs at `fps`, so at 30 fps tick 1 lands on
 * frame 2 (1.5 rounded) and a 10 s take stays 10 s long instead of playing back 1.5× too fast.
 */
export function replayTickToFrame(startFrame: number, tickIndex: number, fps: number): number {
  return startFrame + Math.round((tickIndex * Math.max(1, fps)) / REPLAY_TICK_RATE);
}

export interface ReplayKeyOptions {
  /** Parts whose angles are not recorded (Fix): their existing keys and pose stay as they are. */
  fixed: ReadonlySet<string>;
  /**
   * Bone names of the actor's loaded `.bbmodel`/`.bobj`, or null for the built-in `player` model (all six parts).
   * Recorded parts the model does not have are skipped.
   */
  modelBones: ReadonlySet<string> | null;
}

/** Recorded part pose as a timeline bone for this actor's model. */
export function replayBoneForActor(actor: Actor, b: ReplayBone): Bone {
  const bone: Bone = { ...b, sx: 1, sy: 1, sz: 1 };
  // The mod reports the vanilla ModelPart convention (`player` actors take it as-is); .bbmodel bones are Blockbench
  // Y-up, which flips X/Y rotation and X position (same conversion the web uses to draw the player rig).
  return actor.form.modelType === 'bbmodel' ? { ...convertHumanoidBoneSpace(bone), sx: 1, sy: 1, sz: 1 } : bone;
}

/** Writes one recorded tick into the actor: world transform channels and every non-fixed limb. */
export function applyReplayFrameToActor(actor: Actor, frame: number, rf: ReplayFrame, opts: ReplayKeyOptions): Actor {
  let next: Actor = {
    ...actor,
    hasWorldTransform: true,
    poseTracks: frame > actor.poseTracks.length ? setLength(actor.poseTracks, frame) : actor.poseTracks,
  };
  next = setBbsKey(next, 'x', frame, Number(rf.playerX.toFixed(3)));
  next = setBbsKey(next, 'y', frame, Number(rf.playerY.toFixed(3)));
  next = setBbsKey(next, 'z', frame, Number(rf.playerZ.toFixed(3)));
  next = setBbsKey(next, 'yaw', frame, Number(rf.playerYaw.toFixed(2)));
  next = setBbsKey(next, 'pitch', frame, Number(rf.playerPitch.toFixed(2)));
  next = setBbsKey(next, 'body_yaw', frame, Number(rf.playerBodyYaw.toFixed(2)));
  next = setBbsKey(next, 'sneaking', frame, rf.sneaking);
  next = setBbsKey(next, 'sprinting', frame, rf.sprinting);

  let tracks = next.poseTracks;
  for (const name of REPLAY_LIMB_BONES) {
    const b = rf.bones[name];
    if (!b || opts.fixed.has(name)) continue;
    if (opts.modelBones && !opts.modelBones.has(name)) continue;
    tracks = setKey(tracks, name, frame, replayBoneForActor(actor, b));
  }
  return tracks === next.poseTracks ? next : { ...next, poseTracks: tracks };
}

export function loadReplayFixedBones(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(FIXED_STORAGE_KEY) ?? '[]');
    if (Array.isArray(raw)) {
      return new Set(raw.filter((n): n is string => (REPLAY_LIMB_BONES as readonly string[]).includes(n)));
    }
  } catch {
    // ignore storage errors
  }
  return new Set();
}

export function saveReplayFixedBones(fixed: ReadonlySet<string>): void {
  try {
    localStorage.setItem(FIXED_STORAGE_KEY, JSON.stringify([...fixed]));
  } catch {
    // ignore storage errors
  }
}
