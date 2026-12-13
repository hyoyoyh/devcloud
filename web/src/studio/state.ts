import { IK_CHAIN_MIN } from '../components/IkPanel';
import { FIRST_ACTOR_SLOT, Target, UUID_PATTERN } from '../protocol/packets';
import { emptyCameraTrack } from '../timeline/camera';
import { DEFAULT_LENGTH, emptyTimeline } from '../timeline/model';
import type { Actor, ActorBbsState, CameraClip, FormModelType, FormNode, StudioState } from './types';

export const DEFAULT_ACTOR_ID = 'actor-main';
export const DEFAULT_CAMERA_CLIP_ID = 'cam-clip-1';

export function createDefaultBbsState(overrides: Partial<ActorBbsState> = {}): ActorBbsState {
  return {
    x: overrides.x ?? 0,
    y: overrides.y ?? 0,
    z: overrides.z ?? 0,
    yaw: overrides.yaw ?? 0,
    pitch: overrides.pitch ?? 0,
    body_yaw: overrides.body_yaw ?? 0,
    scale: overrides.scale ?? [1, 1, 1],
    shape_keys: overrides.shape_keys ?? { blink: 0, smile: 0 },
    action_clip: overrides.action_clip ?? 'none',
    swing: overrides.swing ?? false,
    sneaking: overrides.sneaking ?? false,
    sprinting: overrides.sprinting ?? false,
    texture: overrides.texture ?? '',
    color: overrides.color ?? '#FFFFFF',
    lighting: overrides.lighting ?? 15,
    item_main_hand: overrides.item_main_hand ?? '',
    item_off_hand: overrides.item_off_hand ?? '',
    item_head: overrides.item_head ?? '',
    item_chest: overrides.item_chest ?? '',
    item_legs: overrides.item_legs ?? '',
    item_feet: overrides.item_feet ?? '',
    visible: overrides.visible ?? true,
    shadow: overrides.shadow ?? true,
  };
}

export function getActorBbs(actor: Actor): ActorBbsState {
  if (actor.bbs) return actor.bbs;
  const pos = actor.position ?? [0, 0, 0];
  const rot = actor.rotation ?? [0, 0, 0];
  const eq = actor.equipment;
  const vis = actor.visual;
  return createDefaultBbsState({
    x: pos[0],
    y: pos[1],
    z: pos[2],
    pitch: rot[0],
    yaw: rot[1],
    body_yaw: rot[2],
    scale: vis ? [vis.scale, vis.scale, vis.scale] : [1, 1, 1],
    action_clip: actor.form.defaultAction ?? 'none',
    texture: actor.form.textureOverride ?? '',
    color: vis?.tint ?? '#FFFFFF',
    item_main_hand: eq?.mainhand ?? '',
    item_off_hand: eq?.offhand ?? '',
    item_head: eq?.helmet ?? '',
    item_chest: eq?.chestplate ?? '',
    item_legs: eq?.leggings ?? '',
    item_feet: eq?.boots ?? '',
    visible: vis?.visible ?? true,
    shadow: vis?.shadow ?? true,
  });
}

export function createFormNode(overrides: Partial<FormNode> = {}): FormNode {
  return {
    id: overrides.id ?? 'form-root',
    name: overrides.name ?? 'Default Player',
    modelType: overrides.modelType ?? 'player',
    modelId: overrides.modelId ?? 'player',
    textureOverride: overrides.textureOverride ?? null,
    basePose: overrides.basePose ?? {},
    ik: overrides.ik ?? { enabled: false, chainLength: IK_CHAIN_MIN },
    attachBone: overrides.attachBone ?? null,
    attachOffset: overrides.attachOffset,
    attachRotation: overrides.attachRotation,
    attachScale: overrides.attachScale,
    defaultAction: overrides.defaultAction ?? 'none',
    thumbnail: overrides.thumbnail ?? null,
    children: overrides.children ?? [],
  };
}

export function createActor(overrides: Partial<Actor> = {}): Actor {
  const pos = overrides.position ?? [0, 0, 0];
  const bbs = overrides.bbs ?? createDefaultBbsState({ x: pos[0], y: pos[1], z: pos[2] });
  return {
    id: overrides.id ?? DEFAULT_ACTOR_ID,
    name: overrides.name ?? 'Main Actor',
    targetEntity: overrides.targetEntity ?? Target.SELECTED,
    entityUuid: overrides.entityUuid ?? null,
    actorSlot: overrides.actorSlot ?? null,
    hasWorldTransform: overrides.hasWorldTransform ?? false,
    form: overrides.form ?? createFormNode(),
    poseTracks: overrides.poseTracks ?? emptyTimeline(),
    actionTracks: overrides.actionTracks ?? [],
    propertyTracks: overrides.propertyTracks ?? {},
    bbs,
    position: [bbs.x, bbs.y, bbs.z],
    rotation: [bbs.pitch, bbs.yaw, bbs.body_yaw],
    equipment: overrides.equipment ?? {
      mainhand: bbs.item_main_hand,
      offhand: bbs.item_off_hand,
      helmet: bbs.item_head,
      chestplate: bbs.item_chest,
      leggings: bbs.item_legs,
      boots: bbs.item_feet,
    },
    visual: overrides.visual ?? {
      visible: bbs.visible,
      glowing: false,
      tint: bbs.color,
      alpha: 1,
      shadow: bbs.shadow,
      scale: bbs.scale[0],
    },
  };
}

export function createCameraClip(overrides: Partial<CameraClip> = {}): CameraClip {
  return {
    id: overrides.id ?? DEFAULT_CAMERA_CLIP_ID,
    name: overrides.name ?? 'Cut 1',
    startFrame: overrides.startFrame ?? 0,
    duration: overrides.duration ?? DEFAULT_LENGTH,
    mode: overrides.mode ?? 'path',
    fovTrack: overrides.fovTrack ?? [],
    transformTrack: overrides.transformTrack ?? emptyCameraTrack(),
    targetActorId: overrides.targetActorId ?? DEFAULT_ACTOR_ID,
    targetBone: overrides.targetBone ?? 'head',
    localOffset: overrides.localOffset ?? [0, 0.2, 0],
    orbitRadius: overrides.orbitRadius ?? 4,
    orbitSpeed: overrides.orbitSpeed ?? 45,
    orbitElevation: overrides.orbitElevation ?? 15,
    orbitStartYaw: overrides.orbitStartYaw ?? 0,
    shake: overrides.shake ?? { enabled: false, amplitude: 0.3, frequency: 6, seed: 1 },
  };
}

export function createDefaultStudioState(): StudioState {
  const actor = createActor();
  const clip = createCameraClip({ targetActorId: actor.id });
  return {
    workspace: 'model',
    actors: [actor],
    activeActorId: actor.id,
    cameraClips: [clip],
    activeCameraClipId: clip.id,
    library: [
      createFormNode({ id: 'preset-player', name: 'Player (Default)', modelType: 'player', modelId: 'player' }),
    ],
    timelineClips: [
      {
        id: 'tclip-1',
        type: 'movement',
        name: 'Movement 1',
        layer: 0,
        startFrame: 0,
        duration: 60,
        params: { offsetX: 0, offsetY: 0, offsetZ: 0, space: 'local', fadeIn: 10, fadeOut: 10, ease: 'linear' },
      },
    ],
    audioTracks: [],
    worldEnv: { lockTime: false, timeOfDay: 6000, weather: 'clear' },
    aspectRatio: 'none',
    graphMeta: {},
    selectedKey: null,
  };
}

const FALLBACK_EMPTY_ACTOR: Actor = createActor({ id: '__empty__', name: '모델 없음' });

export function getActiveActor(state: StudioState): Actor {
  return state.actors.find((a) => a.id === state.activeActorId) ?? state.actors[0] ?? FALLBACK_EMPTY_ACTOR;
}

export function getActiveCameraClip(state: StudioState): CameraClip {
  return state.cameraClips.find((c) => c.id === state.activeCameraClipId) ?? state.cameraClips[0];
}

export function updateActiveActor(state: StudioState, updater: (actor: Actor) => Actor): StudioState {
  if (state.actors.length === 0) return state;
  const targetId = getActiveActor(state).id;
  return {
    ...state,
    actors: state.actors.map((a) => (a.id === targetId ? updater(a) : a)),
  };
}

export function updateActiveCameraClip(state: StudioState, updater: (clip: CameraClip) => CameraClip): StudioState {
  const targetId = getActiveCameraClip(state).id;
  return {
    ...state,
    cameraClips: state.cameraClips.map((c) => (c.id === targetId ? updater(c) : c)),
  };
}

export function parseFormModel(raw: string): { modelType: FormModelType; modelId: string } {
  if (raw.startsWith('bbmodel:')) return { modelType: 'bbmodel', modelId: raw.slice('bbmodel:'.length) };
  if (raw === 'player' || raw.startsWith('player:')) return { modelType: 'player', modelId: raw };
  return { modelType: 'vanilla_mob', modelId: raw };
}

/**
 * Resolves the wire protocol Target for an Actor:
 * - `Target.PLAYER` (1) if explicitly bound to the local player
 * - compact integer slot ID (`>= 2`) if bound to a spawned/tracked StudioActorEntity
 * - direct UUID string if `entityUuid` is set without a slot ID
 * - fallback to `actor.targetEntity` (default `Target.SELECTED` = 0)
 */
export function resolveActorProtocolTarget(actor: Actor): Target {
  if (actor.targetEntity === Target.PLAYER) return Target.PLAYER;
  if (typeof actor.actorSlot === 'number' && Number.isInteger(actor.actorSlot) && actor.actorSlot >= FIRST_ACTOR_SLOT) {
    return actor.actorSlot;
  }
  if (actor.entityUuid && UUID_PATTERN.test(actor.entityUuid)) {
    return actor.entityUuid;
  }
  return actor.targetEntity;
}
