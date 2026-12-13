import type { PoseMap } from '../hooks/usePoseLoop';
import type { Target } from '../protocol/packets';
import type { CameraTrack } from '../timeline/camera';
import type { BezierHandles, Interp, Timeline } from '../timeline/model';

/* ============================================================================
 * 1. Global Shell & Multi-Project Tabs + Independent Undo/Redo History
 * ========================================================================== */
export type WorkspaceTab = 'model' | 'camera' | 'library';
export type EditorMode = 'camera' | 'model';
export type PanelOverlay = 'none' | 'form' | 'projects' | 'textures' | 'settings';
export type TabKind = 'project' | 'lobby';

export interface HistoryEntry {
  id: string;
  label: string;
  timestamp: number;
  state: StudioState;
  /** Optional gesture key: consecutive edits with the same key merge into one Undo step (e.g. 1->10 drag undoes straight to 1). */
  coalesceKey?: string;
}

export interface ProjectTab {
  id: string;
  kind: TabKind;
  name: string;
  dirty: boolean;
  state: StudioState;
  past: HistoryEntry[];
  future: HistoryEntry[];
  updatedAt: number;
}

export interface RecentProjectMeta {
  id: string;
  name: string;
  updatedAt: number;
  actorCount: number;
  clipCount: number;
  /** Native filesystem path to the `.mcstudio` file when opened/saved in Tauri desktop mode. */
  filePath?: string;
}

/* ============================================================================
 * 2. Viewport, Aspect Ratio, World Env & Export Config
 * ========================================================================== */
export type AspectRatioMask = 'none' | '16:9' | '9:16' | '1:1' | '2.35:1';
export type WeatherMode = 'clear' | 'rain' | 'thunder';

export interface WorldEnvState {
  lockTime: boolean;
  /** Minecraft ticks 0..24000 */
  timeOfDay: number;
  weather: WeatherMode;
}

export interface ExportConfig {
  width: number;
  height: number;
  fps: number;
  startFrame: number;
  endFrame: number;
  codec: 'h264' | 'vp9' | 'prores' | 'png_seq';
  outputPath: string;
}

/* ============================================================================
 * 3. Model / Actor & BBS Standard Keyframe Tracks (6 Inspector Tabs)
 * ========================================================================== */
export type FormModelType = 'player' | 'vanilla_mob' | 'bbmodel';
export type ActionPreset = 'none' | 'idle' | 'walk' | 'swing';
export type ModelInspectorTab =
  | 'position'
  | 'pose_ik'
  | 'action'
  | 'texture'
  | 'equipment'
  | 'visual';

export interface FormIkConfig {
  enabled: boolean;
  chainLength: number;
}

export interface FormNode {
  id: string;
  name: string;
  modelType: FormModelType;
  modelId: string;
  textureOverride: string | null;
  basePose: PoseMap;
  ik: FormIkConfig;
  attachBone: string | null;
  attachOffset?: [number, number, number];
  attachRotation?: [number, number, number];
  attachScale?: [number, number, number];
  defaultAction?: ActionPreset;
  thumbnail?: string | null;
  children: FormNode[];
}

export type BbsNumericChannel =
  | 'x'
  | 'y'
  | 'z'
  | 'yaw'
  | 'pitch'
  | 'body_yaw'
  | 'scale_x'
  | 'scale_y'
  | 'scale_z'
  | 'lighting';

export type BbsDiscreteChannel =
  | 'shape_keys'
  | 'action_clip'
  | 'swing'
  | 'sneaking'
  | 'sprinting'
  | 'texture'
  | 'color'
  | 'item_main_hand'
  | 'item_off_hand'
  | 'item_head'
  | 'item_chest'
  | 'item_legs'
  | 'item_feet'
  | 'visible'
  | 'shadow';

export type BbsTrackChannel = BbsNumericChannel | BbsDiscreteChannel;

export type GraphCurveMode =
  | 'constant'
  | 'linear'
  | 'auto_bezier'
  | 'free_bezier'
  | 'ease_in'
  | 'ease_out'
  | 'ease_in_out';

export interface PropertyKeyframe<T = number | string | boolean> {
  frame: number;
  value: T;
  interp: GraphCurveMode;
  inTangent?: [number, number];
  outTangent?: [number, number];
}

export interface ActorBbsState {
  // Position
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  body_yaw: number;
  scale: [number, number, number];
  // Pose/IK
  shape_keys: Record<string, number>;
  // Action
  action_clip: ActionPreset;
  swing: boolean;
  sneaking: boolean;
  sprinting: boolean;
  // Texture
  texture: string;
  color: string;
  lighting: number;
  // Equipment
  item_main_hand: string;
  item_off_hand: string;
  item_head: string;
  item_chest: string;
  item_legs: string;
  item_feet: string;
  // Visual
  visible: boolean;
  shadow: boolean;
}

export interface ActionClip {
  id: string;
  frame: number;
  duration: number;
  type: string;
  payload: Record<string, unknown>;
}

export interface ActorEquipment {
  mainhand: string;
  offhand: string;
  helmet: string;
  chestplate: string;
  leggings: string;
  boots: string;
}

export interface ActorVisual {
  visible: boolean;
  glowing: boolean;
  tint: string;
  alpha: number;
  shadow: boolean;
  scale: number;
}

export interface Actor {
  id: string;
  name: string;
  targetEntity: Target;
  /** Bound in-game Minecraft entity UUID (assigned on spawn or manual binding). */
  entityUuid?: string | null;
  /** Compact integer actor slot ID (>= 2) assigned by the mod for 60Hz packets. */
  actorSlot?: number | null;
  /** True once the actor's world transform was initialized (spawned or edited) and should sync via SET_ACTOR_TRANSFORM. */
  hasWorldTransform?: boolean;
  form: FormNode;
  poseTracks: Timeline;
  actionTracks: ActionClip[];
  /** BBS standard keyframe tracks per channel */
  propertyTracks?: Partial<Record<BbsTrackChannel, PropertyKeyframe[]>>;
  /** Live BBS properties snapshot */
  bbs?: ActorBbsState;
  position?: [number, number, number];
  rotation?: [number, number, number];
  equipment?: ActorEquipment;
  visual?: ActorVisual;
}

/* ============================================================================
 * 4. Camera Clips, Multi-Layer Effect Clips, Audio & Graph Editor
 * ========================================================================== */
export type CameraClipMode = 'path' | 'idle' | 'look_at' | 'first_person' | 'orbit';

export interface FovKey {
  frame: number;
  fov: number;
  interp: Interp;
  bezier: BezierHandles;
}

export interface CameraShakeConfig {
  enabled: boolean;
  amplitude: number;
  frequency: number;
  seed: number;
}

export interface CameraClip {
  id: string;
  name: string;
  startFrame: number;
  duration: number;
  mode: CameraClipMode;
  fovTrack: FovKey[];
  transformTrack: CameraTrack;
  targetActorId: string | null;
  targetBone: string;
  localOffset: [number, number, number];
  orbitRadius: number;
  orbitSpeed: number;
  orbitElevation: number;
  orbitStartYaw: number;
  shake: CameraShakeConfig;
}

export type TimelineClipType = 'movement' | 'shake' | 'tracker' | 'zoom';

export interface TimelineClip {
  id: string;
  type: TimelineClipType;
  name: string;
  layer: number;
  startFrame: number;
  duration: number;
  params: Record<string, number | string | boolean>;
}

export interface AudioTrackItem {
  id: string;
  name: string;
  layer?: number;
  startFrame: number;
  durationSec: number;
  peaks: number[];
  volume: number;
  muted: boolean;
}

export interface GraphKeyMeta {
  mode: GraphCurveMode;
  inTangent: [number, number];
  outTangent: [number, number];
}

export interface SelectedKeyframeRef {
  scope: 'camera' | 'bone' | 'bbs';
  trackKey: string;
  frame: number;
}

export interface StudioState {
  workspace: WorkspaceTab;
  actors: Actor[];
  activeActorId: string;
  cameraClips: CameraClip[];
  activeCameraClipId: string | null;
  library: FormNode[];
  timelineClips?: TimelineClip[];
  audioTracks?: AudioTrackItem[];
  worldEnv?: WorldEnvState;
  aspectRatio?: AspectRatioMask;
  graphMeta?: Record<string, GraphKeyMeta>;
  selectedKey?: SelectedKeyframeRef | null;
}
