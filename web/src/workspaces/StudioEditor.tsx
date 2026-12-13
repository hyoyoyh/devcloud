import { useState, type CSSProperties, type RefObject } from 'react';
import { HUMANOID_BB_MODEL } from '../bbmodel/humanoidModel';
import type { LoadedFile } from '../bbmodel/loadFile';
import { CameraPip } from '../components/CameraPip';
import { ExportModal } from '../components/ExportModal';
import { InGameArOverlay } from '../components/InGameArOverlay';
import { InGameCameraViewport, type CameraNavMode, type GuideFlags } from '../components/InGameCameraViewport';
import { ModelViewer } from '../components/ModelViewer';
import { StudioInspector } from '../components/StudioInspector';
import { StudioLeftSidebar } from '../components/StudioLeftSidebar';
import { StudioTimeline } from '../components/timeline/StudioTimeline';
import type { KeyframeInterpPreset } from '../components/timeline/timelineOps';
import { ViewportOverlay } from '../components/ViewportOverlay';
import { ContextMenu } from '../components/ui/ContextMenu';
import type { CameraOverlayState } from '../components/cameraOverlay';
import { useFileDrop } from '../hooks/useFileDrop';
import { usePaneResize } from '../hooks/usePaneResize';
import type { PoseMap } from '../hooks/usePoseLoop';
import type { BridgeClient } from '../net/BridgeClient';
import {
  IDENTITY_BONE,
  STREAM_PRESETS,
  type ActorInfo,
  type Anchor,
  type Bone,
  type CameraPose,
  type ModelStatus,
  type StreamPresetId,
  type Target,
} from '../protocol/packets';
import type { SceneFrame } from '../timeline/camera';
import { sceneToWorld } from '../timeline/cameraEvaluator';
import type {
  Actor,
  AspectRatioMask,
  AudioTrackItem,
  BbsTrackChannel,
  CameraClip,
  EditorMode,
  GraphKeyMeta,
  SelectedKeyframeRef,
  TimelineClip,
  TimelineClipType,
  WorldEnvState,
} from '../studio/types';
import type { Timeline as TimelineData } from '../timeline/model';

const ASPECT_OPTIONS: AspectRatioMask[] = ['none', '16:9', '9:16', '1:1', '2.35:1'];

export type ViewportLayoutMode = 'ingame' | '3d' | 'split';
const VIEWPORT_MODES: ViewportLayoutMode[] = ['ingame', '3d', 'split'];

interface Props {
  projectName: string;
  editorMode: EditorMode;
  streamPreset: StreamPresetId;
  client: BridgeClient;
  connected: boolean;
  file: LoadedFile | null;
  fileError: string | null;
  uploadStatus: ModelStatus | null;
  actors: readonly Actor[];
  activeActor: Actor;
  liveActors: readonly ActorInfo[];
  activeTarget: Target;
  cameraSceneFrame: SceneFrame;
  cameraClips: readonly CameraClip[];
  activeClip: CameraClip;
  timeline: TimelineData;
  timelineClips: readonly TimelineClip[];
  audioTracks: readonly AudioTrackItem[];
  worldEnv: WorldEnvState;
  aspectRatio: AspectRatioMask;
  graphMeta: Record<string, GraphKeyMeta>;
  selectedKey?: SelectedKeyframeRef | null;
  pose: PoseMap;
  poseRef: RefObject<PoseMap>;
  selectedBone: string;
  keyedBones: Set<string>;
  anchor: Anchor | null;
  evaluatedPose: CameraPose;
  hasUnsavedLiveCameraPose: boolean;
  cameraOverlayRef: RefObject<CameraOverlayState>;
  cameraEnabled: boolean;
  cameraOverride: boolean;
  pipEnabled: boolean;
  autoKey: boolean;
  sineMode: boolean;
  generating: boolean;
  gizmoMode: 'rotate' | 'translate';
  ikOn: boolean;
  ikRotated: number;
  ikMaxRotated: number;
  ikNames: string[];
  ikActive: boolean;
  frame: number;
  totalLength: number;
  playing: boolean;
  loop: boolean;
  onDropFile: (f: File) => void;
  onAutoKey: (on: boolean) => void;
  onTogglePlay: () => void;
  onLoop: (on: boolean) => void;
  onSeek: (f: number) => void;
  onLength: (n: number) => void;
  onFps: (fps: number) => void;
  onCameraEnabled: (on: boolean) => void;
  onCameraOverride: (on: boolean) => void;
  onLiveCameraPose: (pose: CameraPose) => void;
  onCommitCameraPose: (pose: CameraPose) => void;
  onKeyCurrentCameraPose: (pose: CameraPose) => void;
  onResetLiveCameraPose: () => void;
  onPipEnabled: (on: boolean) => void;
  onAspectRatio: (ratio: AspectRatioMask) => void;
  onUpdateWorldEnv: (patch: Partial<WorldEnvState>) => void;
  onSelectKey: (ref: SelectedKeyframeRef) => void;
  // Camera clip actions
  onSelectClip: (id: string) => void;
  onAddClip: () => void;
  onDuplicateClip: (id: string) => void;
  onDeleteClip: (id: string) => void;
  onMoveClipOrder: (id: string, dir: -1 | 1) => void;
  onUpdateClip: (id: string, updater: (c: CameraClip) => CameraClip) => void;
  onAddKey: () => void;
  onDeleteKey: () => void;
  onDeleteCameraKey: (localFrame: number) => void;
  onMoveCameraKey: (fromLocal: number, toLocal: number) => void;
  onUpdateCameraKeyValue: (localFrame: number, field: keyof CameraPose, value: number) => void;
  // Model/Actor actions
  onSelectActor: (id: string) => void;
  onAddActor: (
    worldPos?: [number, number, number],
    rayDir?: [number, number, number],
  ) => void;
  onPickModelAtPosition?: (
    worldPos: [number, number, number],
    rayDir?: [number, number, number],
  ) => void;
  onDeleteActor: (id: string) => void;
  onDespawnActor: (id: string) => void;
  onBindActorEntity: (target: Target, entityUuid: string | null, actorSlot: number | null, info?: ActorInfo) => void;
  onSpawnCurrentActor: () => void;
  onDespawnCurrentActor: () => void;
  onUpdateActor: (updater: (a: Actor) => Actor, label?: string) => void;
  onSelectBone: (bone: string) => void;
  onPickModelForm: () => void;
  onEditModelForm: () => void;
  onSliderPose: (next: PoseMap) => void;
  onSineMode: (on: boolean) => void;
  onResetPose: () => void;
  onGizmoMode: (mode: 'rotate' | 'translate') => void;
  onGizmoRotate: (bone: string, rx: number, ry: number, rz: number) => void;
  onGizmoTranslate: (bone: string, px: number, py: number, pz: number) => void;
  onIkOn: (on: boolean) => void;
  onIkRotated: (n: number) => void;
  onIkSolve: (rotations: Record<string, [number, number, number]>) => void;
  onFile: (f: File) => void;
  onApplyUploaded: () => void;
  onApplyModelId: (modelId: string) => void;
  onTarget: (t: Target) => void;
  onMoveBoneKey: (bone: string, fromFrame: number, toFrame: number) => void;
  onUpdateBoneKeyValue: (bone: string, frame: number, field: keyof Bone, value: number) => void;
  onMoveBbsKey: (channel: BbsTrackChannel, fromFrame: number, toFrame: number) => void;
  onDeleteBbsKey: (channel: BbsTrackChannel, frame: number) => void;
  // Timeline clips, audio & graph
  onAddTimelineClip: (type: TimelineClipType, layer: number, startFrame: number) => void;
  onUpdateTimelineClip: (id: string, patch: Partial<TimelineClip>) => void;
  onBatchUpdateTimelineClips?: (updates: Array<{ id: string; patch: Partial<TimelineClip> }>) => void;
  onDeleteTimelineClip: (id: string) => void;
  onDeleteTimelineClips?: (ids: string[]) => void;
  onSplitTimelineClip?: (id: string, splitFrame: number) => void;
  onDuplicateTimelineClips?: (ids: string[], offsetFrames?: number, offsetLayer?: number) => void;
  onSplitCameraClip?: (clipId: string, splitFrame: number) => void;
  onDeleteKeyRefs?: (refs: SelectedKeyframeRef[]) => void;
  onApplyInterpPreset?: (refs: SelectedKeyframeRef[], preset: KeyframeInterpPreset) => void;
  onAddAudioTrack: (track: AudioTrackItem) => void;
  onUpdateAudioTrack: (id: string, patch: Partial<AudioTrackItem>) => void;
  onDeleteAudioTrack: (id: string) => void;
  onUpdateGraphMeta: (key: string, meta: GraphKeyMeta) => void;
}

/**
 * Unified 4-Pane Docking Studio Editor (Camera Editor <-> Model Editor):
 * Left Sidebar (240px) | Center 3D Viewport | Right Inspector (260px)
 * Bottom Multi-Layer Timeline (240px)
 */
export function StudioEditor(props: Props) {
  const { sizes, startResize } = usePaneResize();
  const drop = useFileDrop(props.onDropFile);
  // Both Camera and Model editors default to the live in-game camera viewport;
  // switch to '3d' when isolating a model to edit or inspecting the 3D camera path.
  const [viewportMode, setViewportMode] = useState<ViewportLayoutMode>('ingame');
  const [navMode, setNavMode] = useState<CameraNavMode>('orbit');
  const [guides, setGuides] = useState<GuideFlags>({ thirds: true, crosshair: true, safe: false });
  const [frameAnchorTick, setFrameAnchorTick] = useState(0);
  const [arGizmoDragging, setArGizmoDragging] = useState(false);
  const [shaderPreview, setShaderPreview] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [selectedTimelineClipId, setSelectedTimelineClipId] = useState<string | null>(null);
  const [vpCtxMenu, setVpCtxMenu] = useState<{
    x: number;
    y: number;
    worldPos: [number, number, number];
    rayDir?: [number, number, number];
  } | null>(null);

  const selectedTimelineClip = selectedTimelineClipId
    ? (props.timelineClips.find((c) => c.id === selectedTimelineClipId) ?? null)
    : null;

  const activeStreamProfile = STREAM_PRESETS[props.streamPreset].profile;
  const webCameraControlActive = props.cameraEnabled && props.cameraOverride;

  const enableWebCameraControl = () => {
    if (!props.cameraEnabled) props.onCameraEnabled(true);
    if (!props.cameraOverride) props.onCameraOverride(true);
  };

  const toggleWebCameraControl = () => {
    if (webCameraControlActive) {
      // Release main-camera override so the user can move freely inside Minecraft & snap with F9.
      props.onCameraOverride(false);
      props.onCameraEnabled(false);
    } else {
      enableWebCameraControl();
    }
  };

  const gridStyle = {
    '--left-w': `${sizes.left}px`,
    '--right-w': `${sizes.right}px`,
    '--bottom-h': `${sizes.bottom}px`,
  } as CSSProperties;

  const selectViewportMode = (next: ViewportLayoutMode) => {
    setViewportMode(next);
    if (next !== '3d' && !props.pipEnabled) {
      props.onPipEnabled(true);
    }
  };

  const cycleViewportMode = () => {
    const idx = VIEWPORT_MODES.indexOf(viewportMode);
    selectViewportMode(VIEWPORT_MODES[(idx + 1) % VIEWPORT_MODES.length]);
  };

  const toggleShader = () => {
    setShaderPreview((prev) => {
      const next = !prev;
      if (next && !props.pipEnabled) props.onPipEnabled(true);
      props.client.sendToggleShader(next);
      return next;
    });
  };

  const cycleAspect = () => {
    const idx = ASPECT_OPTIONS.indexOf(props.aspectRatio);
    props.onAspectRatio(ASPECT_OPTIONS[(idx + 1) % ASPECT_OPTIONS.length]);
  };

  const arOverlay =
    props.editorMode === 'model' ? (
      <InGameArOverlay
        client={props.client}
        connected={props.connected}
        model={props.file?.model ?? null}
        pose={props.poseRef}
        cameraPose={props.evaluatedPose}
        anchor={props.anchor}
        target={props.activeTarget}
        selectedBone={props.selectedBone}
        gizmoEnabled={!props.generating}
        gizmoMode={props.gizmoMode}
        ikOn={props.ikOn}
        ikAvailable={props.ikMaxRotated >= 2}
        ikChain={props.ikActive ? props.ikNames : null}
        onGizmoModeChange={props.onGizmoMode}
        onIkToggle={props.onIkOn}
        onPick={props.onSelectBone}
        onRotate={props.onGizmoRotate}
        onTranslate={props.onGizmoTranslate}
        onResetSelectedBone={(b) => props.onSliderPose({ ...props.pose, [b]: { ...IDENTITY_BONE } })}
        onIkSolve={props.onIkSolve}
        onIsolateModel={() => selectViewportMode('3d')}
        onGizmoDraggingChange={setArGizmoDragging}
      />
    ) : null;

  const isolatedViewerModel = props.file?.model ?? (props.editorMode === 'model' ? HUMANOID_BB_MODEL : null);

  return (
    <div
      className="ws-studio-bbs"
      style={gridStyle}
      data-testid="studio-editor"
      data-mode={props.editorMode}
    >
      {/* Left Sidebar (240px default) */}
      <div className="slot-left">
        <StudioLeftSidebar
          editorMode={props.editorMode}
          cameraClips={props.cameraClips}
          activeClip={props.activeClip}
          onSelectClip={props.onSelectClip}
          onAddClip={props.onAddClip}
          onDuplicateClip={props.onDuplicateClip}
          onDeleteClip={props.onDeleteClip}
          onMoveClipOrder={props.onMoveClipOrder}
          onUpdateClip={props.onUpdateClip}
          onSeek={props.onSeek}
          onAddCameraKey={props.onAddKey}
          onDeleteCameraKey={props.onDeleteCameraKey}
          actors={props.actors}
          activeActor={props.activeActor}
          file={props.file}
          pose={props.pose}
          selectedBone={props.selectedBone}
          keyedBones={props.keyedBones}
          onSelectActor={props.onSelectActor}
          onAddActor={props.onAddActor}
          onDeleteActor={props.onDeleteActor}
          onDespawnActor={props.onDespawnActor}
          onSelectBone={props.onSelectBone}
          onPickModelForm={props.onPickModelForm}
          onEditModelForm={props.onEditModelForm}
        />
        <div
          className="resize-handle resize-v resize-right-edge"
          role="separator"
          aria-orientation="vertical"
          onPointerDown={startResize('left')}
        />
      </div>

      {/* Center Viewport (3D / In-Game Camera / Split) — top bars removed to maximize viewport space */}
      <section
        className={`slot-viewport cam-viewport-host${drop.dragging ? ' dragging' : ''}`}
        data-swapped={viewportMode !== '3d' ? 'true' : 'false'}
        data-viewport-mode={viewportMode}
        {...drop.handlers}
      >
        <div className="vp-stage-area">
          {viewportMode === '3d' && (
            <>
              <div className="cam-stage-main">
                <div className="cam-stage-viewer-wrap">
                  <ModelViewer
                    model={isolatedViewerModel}
                    camera={props.cameraOverlayRef}
                    pose={props.poseRef}
                    selectedBone={props.editorMode === 'model' ? props.selectedBone : null}
                    gizmoEnabled={props.editorMode === 'model' && !props.generating}
                    gizmoMode={props.gizmoMode}
                    ikChain={props.editorMode === 'model' && props.ikActive ? props.ikNames : null}
                    onIkSolve={props.onIkSolve}
                    onPick={props.onSelectBone}
                    onRotate={props.onGizmoRotate}
                    onTranslate={props.onGizmoTranslate}
                    onContextMenuWorldPos={(x, y, scenePos) => {
                      const world = sceneToWorld(props.cameraSceneFrame, scenePos);
                      setVpCtxMenu({
                        x,
                        y,
                        worldPos: [
                          Number(world[0].toFixed(2)),
                          Number(world[1].toFixed(2)),
                          Number(world[2].toFixed(2)),
                        ],
                      });
                    }}
                  />
                </div>
              </div>

              {props.pipEnabled && (
                <div className="cam-stage-pip">
                  <CameraPip
                    client={props.client}
                    connected={props.connected}
                    enabled={props.pipEnabled}
                    onEnabled={props.onPipEnabled}
                    displayMode="pip"
                    onSwap={() => selectViewportMode('ingame')}
                  />
                </div>
              )}
            </>
          )}

          {viewportMode === 'ingame' && (
            <div className="cam-stage-main">
              <InGameCameraViewport
                client={props.client}
                connected={props.connected}
                streamEnabled={props.pipEnabled}
                streamProfile={activeStreamProfile}
                cameraEnabled={props.cameraEnabled}
                cameraOverride={props.cameraOverride}
                playing={props.playing}
                autoKey={props.autoKey}
                pose={props.evaluatedPose}
                hasUnsavedLivePose={props.hasUnsavedLiveCameraPose}
                anchor={props.anchor}
                frame={props.frame}
                navMode={navMode}
                guides={guides}
                frameAnchorTick={frameAnchorTick}
                interactionBlocked={arGizmoDragging}
                overlaySlot={arOverlay}
                onLivePoseChange={props.onLiveCameraPose}
                onCommitPose={props.onCommitCameraPose}
                onKeyCurrentPose={props.onKeyCurrentCameraPose}
                onResetLivePose={props.onResetLiveCameraPose}
                onEnableVirtualCamera={enableWebCameraControl}
                onContextMenuRay={(x, y, ray) => setVpCtxMenu({ x, y, worldPos: ray.origin, rayDir: ray.dir })}
              />
            </div>
          )}

          {viewportMode === 'split' && (
            <div className="vp-split-grid" data-testid="vp-split-grid">
              <div className="vp-split-pane" data-testid="vp-split-3d">
                <div className="cam-stage-viewer-wrap">
                  <ModelViewer
                    model={isolatedViewerModel}
                    camera={props.cameraOverlayRef}
                    pose={props.poseRef}
                    selectedBone={props.editorMode === 'model' ? props.selectedBone : null}
                    gizmoEnabled={props.editorMode === 'model' && !props.generating}
                    gizmoMode={props.gizmoMode}
                    ikChain={props.editorMode === 'model' && props.ikActive ? props.ikNames : null}
                    onIkSolve={props.onIkSolve}
                    onPick={props.onSelectBone}
                    onRotate={props.onGizmoRotate}
                    onTranslate={props.onGizmoTranslate}
                    onContextMenuWorldPos={(x, y, scenePos) => {
                      const world = sceneToWorld(props.cameraSceneFrame, scenePos);
                      setVpCtxMenu({
                        x,
                        y,
                        worldPos: [
                          Number(world[0].toFixed(2)),
                          Number(world[1].toFixed(2)),
                          Number(world[2].toFixed(2)),
                        ],
                      });
                    }}
                  />
                </div>
              </div>
              <div className="vp-split-pane" data-testid="vp-split-ingame">
                <InGameCameraViewport
                  client={props.client}
                  connected={props.connected}
                  streamEnabled={props.pipEnabled}
                  streamProfile={activeStreamProfile}
                  cameraEnabled={props.cameraEnabled}
                  cameraOverride={props.cameraOverride}
                  playing={props.playing}
                  autoKey={props.autoKey}
                  pose={props.evaluatedPose}
                  hasUnsavedLivePose={props.hasUnsavedLiveCameraPose}
                  anchor={props.anchor}
                  frame={props.frame}
                  navMode={navMode}
                  guides={guides}
                  frameAnchorTick={frameAnchorTick}
                  compact
                  interactionBlocked={arGizmoDragging}
                  overlaySlot={arOverlay}
                  onLivePoseChange={props.onLiveCameraPose}
                  onCommitPose={props.onCommitCameraPose}
                  onKeyCurrentPose={props.onKeyCurrentCameraPose}
                  onResetLivePose={props.onResetLiveCameraPose}
                  onEnableVirtualCamera={enableWebCameraControl}
                  onContextMenuRay={(x, y, ray) => setVpCtxMenu({ x, y, worldPos: ray.origin, rayDir: ray.dir })}
                />
              </div>
            </div>
          )}

          {/* Viewport Overlays: Aspect Mask, Res Badge, 3D Axis Gizmo, 32px Gradient Toolbar */}
          <ViewportOverlay
            aspectRatio={props.aspectRatio}
            autoKey={props.autoKey}
            playing={props.playing}
            cameraControl={webCameraControlActive}
            cameraModeSwapped={viewportMode === '3d'}
            viewportModeLabel={
              viewportMode === 'ingame'
                ? '인게임 카메라'
                : viewportMode === '3d'
                  ? props.editorMode === 'model'
                    ? '모델 격리 편집'
                    : '3D 경로 뷰'
                  : '분할 뷰'
            }
            shaderEnabled={shaderPreview}
            yaw={props.evaluatedPose.yaw}
            pitch={props.evaluatedPose.pitch}
            onToggleAutoKey={() => props.onAutoKey(!props.autoKey)}
            onTogglePlay={props.onTogglePlay}
            onToggleCameraControl={toggleWebCameraControl}
            onChangeCameraMode={cycleViewportMode}
            onOpenExport={() => setExportOpen(true)}
            onToggleShader={toggleShader}
            onCycleAspectRatio={cycleAspect}
          />
        </div>

        {vpCtxMenu && (
          <ContextMenu
            x={vpCtxMenu.x}
            y={vpCtxMenu.y}
            title={
              vpCtxMenu.rayDir
                ? '클릭한 블록 위에 모델 소환'
                : `World (${vpCtxMenu.worldPos[0]}, ${vpCtxMenu.worldPos[1]}, ${vpCtxMenu.worldPos[2]})`
            }
            data-testid="viewport-ctx-menu"
            items={[
              {
                id: 'add-here',
                label: vpCtxMenu.rayDir ? '여기에 모델 소환 (클릭한 블록 위)' : 'Add a model here',
                onClick: () => props.onAddActor(vpCtxMenu.worldPos, vpCtxMenu.rayDir),
              },
              ...(props.onPickModelAtPosition
                ? [
                    {
                      id: 'pick-here',
                      label: 'Form에서 골라 여기에 소환...',
                      onClick: () => props.onPickModelAtPosition!(vpCtxMenu.worldPos, vpCtxMenu.rayDir),
                    },
                  ]
                : []),
              {
                id: 'add-raycast',
                label: '플레이어 시선 위치에 소환',
                onClick: () => props.onAddActor(),
              },
            ]}
            onClose={() => setVpCtxMenu(null)}
          />
        )}
      </section>

      {/* Right Inspector Sidebar (260px default) */}
      <div className="slot-right">
        <div
          className="resize-handle resize-v resize-left-edge"
          role="separator"
          aria-orientation="vertical"
          onPointerDown={startResize('right')}
        />
        <StudioInspector
          editorMode={props.editorMode}
          connected={props.connected}
          autoKey={props.autoKey}
          selectedKey={props.selectedKey}
          actors={props.actors}
          activeClip={props.activeClip}
          selectedTimelineClip={selectedTimelineClip}
          evaluatedPose={props.evaluatedPose}
          worldEnv={props.worldEnv}
          frame={props.frame}
          file={props.file}
          onUpdateClip={props.onUpdateClip}
          onUpdateTimelineClip={props.onUpdateTimelineClip}
          onClearSelectedTimelineClip={() => setSelectedTimelineClipId(null)}
          onUpdateWorldEnv={props.onUpdateWorldEnv}
          onAddCameraKey={props.onAddKey}
          viewportMode={viewportMode}
          onSelectViewportMode={selectViewportMode}
          webCameraControlActive={webCameraControlActive}
          onToggleWebCameraControl={toggleWebCameraControl}
          pipEnabled={props.pipEnabled}
          onPipEnabled={props.onPipEnabled}
          navMode={navMode}
          onChangeNavMode={setNavMode}
          guides={guides}
          onToggleGuide={(key) => setGuides((g) => ({ ...g, [key]: !g[key] }))}
          hasUnsavedLiveCameraPose={props.hasUnsavedLiveCameraPose}
          onLiveCameraPose={props.onLiveCameraPose}
          onCommitCameraPose={props.onCommitCameraPose}
          onResetLiveCameraPose={props.onResetLiveCameraPose}
          onFrameAnchor={() => setFrameAnchorTick((t) => t + 1)}
          activeActor={props.activeActor}
          pose={props.pose}
          selectedBone={props.selectedBone}
          sineMode={props.sineMode}
          playing={props.playing}
          gizmoMode={props.gizmoMode}
          ikOn={props.ikOn}
          ikRotated={props.ikRotated}
          ikMaxRotated={props.ikMaxRotated}
          ikNames={props.ikNames}
          fileError={props.fileError}
          uploadStatus={props.uploadStatus}
          liveActors={props.liveActors}
          onUpdateActor={props.onUpdateActor}
          onSliderPose={props.onSliderPose}
          onSineMode={props.onSineMode}
          onResetPose={props.onResetPose}
          onGizmoMode={props.onGizmoMode}
          onIkOn={props.onIkOn}
          onIkRotated={props.onIkRotated}
          onFile={props.onFile}
          onApplyUploaded={props.onApplyUploaded}
          onApplyModelId={props.onApplyModelId}
          onTarget={props.onTarget}
          onBindActorEntity={props.onBindActorEntity}
          onSpawnCurrentActor={props.onSpawnCurrentActor}
          onDespawnCurrentActor={props.onDespawnCurrentActor}
        />
      </div>

      {/* Bottom Multi-Layer Timeline (240px default) */}
      <div className="slot-timeline">
        <div
          className="resize-handle resize-h resize-top-edge"
          role="separator"
          aria-orientation="horizontal"
          onPointerDown={startResize('bottom')}
        />
        <StudioTimeline
          editorMode={props.editorMode}
          activeActor={props.activeActor}
          timeline={props.timeline}
          cameraClips={props.cameraClips}
          activeClip={props.activeClip}
          timelineClips={props.timelineClips}
          audioTracks={props.audioTracks}
          graphMeta={props.graphMeta}
          selectedBone={props.selectedBone}
          selectedKey={props.selectedKey}
          frame={props.frame}
          totalLength={props.totalLength}
          playing={props.playing}
          loop={props.loop}
          onTogglePlay={props.onTogglePlay}
          onLoop={props.onLoop}
          onSeek={props.onSeek}
          onLength={props.onLength}
          onFps={props.onFps}
          onAddKey={props.onAddKey}
          onDeleteKey={props.onDeleteKey}
          onSelectBone={props.onSelectBone}
          onSelectKey={props.onSelectKey}
          onMoveBoneKey={props.onMoveBoneKey}
          onMoveBbsKey={props.onMoveBbsKey}
          onDeleteBbsKey={props.onDeleteBbsKey}
          selectedTimelineClipId={selectedTimelineClipId}
          onSelectTimelineClip={setSelectedTimelineClipId}
          onSelectCameraClip={props.onSelectClip}
          onUpdateCameraClipTiming={(clipId, startFrame, duration) =>
            props.onUpdateClip(clipId, (c) => ({ ...c, startFrame, duration }))
          }
          onSplitCameraClip={props.onSplitCameraClip}
          onDuplicateCameraClip={props.onDuplicateClip}
          onMoveCameraKey={props.onMoveCameraKey}
          onUpdateCameraKeyValue={props.onUpdateCameraKeyValue}
          onUpdateBoneKeyValue={props.onUpdateBoneKeyValue}
          onAddTimelineClip={props.onAddTimelineClip}
          onUpdateTimelineClip={props.onUpdateTimelineClip}
          onBatchUpdateTimelineClips={props.onBatchUpdateTimelineClips}
          onDeleteTimelineClip={props.onDeleteTimelineClip}
          onDeleteTimelineClips={props.onDeleteTimelineClips}
          onSplitTimelineClip={props.onSplitTimelineClip}
          onDuplicateTimelineClips={props.onDuplicateTimelineClips}
          onDeleteKeyRefs={props.onDeleteKeyRefs}
          onApplyInterpPreset={props.onApplyInterpPreset}
          onAddAudioTrack={props.onAddAudioTrack}
          onUpdateAudioTrack={props.onUpdateAudioTrack}
          onDeleteAudioTrack={props.onDeleteAudioTrack}
          onUpdateGraphMeta={props.onUpdateGraphMeta}
        />
      </div>

      {/* Export / Record Video Modal */}
      <ExportModal
        open={exportOpen}
        projectName={props.projectName}
        totalLength={props.totalLength}
        defaultFps={props.timeline.fps}
        defaultWidth={props.streamPreset === 'shorts' || props.aspectRatio === '9:16' ? 1080 : 1920}
        defaultHeight={props.streamPreset === 'shorts' || props.aspectRatio === '9:16' ? 1920 : 1080}
        onStartExport={(req) => {
          enableWebCameraControl();
          const sent = props.client.sendStartExport(
            req.width,
            req.height,
            req.fps,
            req.startFrame,
            req.endFrame,
            req.outputPath,
            req.codec === 'vp9' ? 'webm' : req.codec === 'prores' ? 'prores' : req.codec === 'png_seq' ? 'png_seq' : 'mp4',
          );
          if (sent) {
            props.onSeek(req.startFrame);
            if (!props.playing) props.onTogglePlay();
          }
          return sent;
        }}
        onClose={() => setExportOpen(false)}
      />
    </div>
  );
}
