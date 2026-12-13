import { useEffect, useState } from 'react';
import type { LoadedFile } from '../bbmodel/loadFile';
import type { PoseMap } from '../hooks/usePoseLoop';
import { Target, type ActorInfo, type CameraPose, type ModelStatus } from '../protocol/packets';
import {
  deleteBbsKey,
  hasBbsKeyAt,
  patchActorBbs,
  readBbsChannelValue,
  setBbsKey,
} from '../studio/bbsEvaluator';
import { getActorBbs } from '../studio/state';
import type {
  ActionPreset,
  Actor,
  ActorBbsState,
  BbsTrackChannel,
  CameraClip,
  EditorMode,
  ModelInspectorTab,
  SelectedKeyframeRef,
  TimelineClip,
  TimelineClipType,
  WeatherMode,
  WorldEnvState,
} from '../studio/types';
import { DEFAULT_CAMERA_FOV, normalizePose, setCameraKey } from '../timeline/camera';
import { INTERACTIVE_MAX_FOV, INTERACTIVE_MIN_FOV } from '../timeline/cameraControl';
import type { CameraNavMode, GuideFlags } from './InGameCameraViewport';
import type { ViewportLayoutMode } from '../workspaces/StudioEditor';
import {
  CAMERA_FOV_MAX,
  CAMERA_FOV_MIN,
  defaultTimelineClipParams,
  type ClipEaseMode,
} from '../timeline/cameraEvaluator';
import { IkPanel } from './IkPanel';
import { ModelLoader } from './ModelLoader';
import { ModelPanel } from './ModelPanel';
import { PoseEditor } from './PoseEditor';
import { IconTooltip } from './ui/IconTooltip';
import { NumericInput } from './ui/NumericInput';
import { ToggleSwitch } from './ui/ToggleSwitch';

const MODEL_TABS: ReadonlyArray<{ id: ModelInspectorTab; label: string }> = [
  { id: 'position', label: 'Pos' },
  { id: 'pose_ik', label: 'Pose' },
  { id: 'action', label: 'Act' },
  { id: 'texture', label: 'Tex' },
  { id: 'equipment', label: 'Equip' },
  { id: 'visual', label: 'Vis' },
];

const MODEL_TAB_FULL: Record<ModelInspectorTab, string> = {
  position: 'Position',
  pose_ik: 'Pose/IK',
  action: 'Action',
  texture: 'Texture',
  equipment: 'Equipment',
  visual: 'Visual',
};

const EQUIPMENT_FIELDS: ReadonlyArray<{ channel: BbsTrackChannel; key: keyof ActorBbsState; label: string }> = [
  { channel: 'item_main_hand', key: 'item_main_hand', label: 'Main Hand' },
  { channel: 'item_off_hand', key: 'item_off_hand', label: 'Off Hand' },
  { channel: 'item_head', key: 'item_head', label: 'Head' },
  { channel: 'item_chest', key: 'item_chest', label: 'Chest' },
  { channel: 'item_legs', key: 'item_legs', label: 'Legs' },
  { channel: 'item_feet', key: 'item_feet', label: 'Feet' },
];

const WEATHER_OPTIONS: ReadonlyArray<{ value: WeatherMode; label: string }> = [
  { value: 'clear', label: '맑음' },
  { value: 'rain', label: '비' },
  { value: 'thunder', label: '뇌우' },
];

const FX_CLIP_META: Record<TimelineClipType, { label: string; color: string }> = {
  zoom: { label: 'ZOOM', color: '#00A8FF' },
  shake: { label: 'SHAKE', color: '#00B894' },
  tracker: { label: 'TRACKER', color: '#8E44AD' },
  movement: { label: 'MOVEMENT', color: '#FF8800' },
};

const CLIP_EASE_OPTIONS: ReadonlyArray<{ value: ClipEaseMode; label: string }> = [
  { value: 'linear', label: 'Linear' },
  { value: 'ease_in', label: 'Ease In' },
  { value: 'ease_out', label: 'Ease Out' },
  { value: 'ease_in_out', label: 'Ease In-Out' },
];

const DEFAULT_TRACKER_BONES = ['head', 'body', 'root', 'right_arm', 'left_arm', 'right_leg', 'left_leg'] as const;

interface Props {
  editorMode: EditorMode;
  connected: boolean;
  autoKey: boolean;
  selectedKey?: SelectedKeyframeRef | null;
  // Camera inspector props
  actors: readonly Actor[];
  activeClip: CameraClip;
  selectedTimelineClip?: TimelineClip | null;
  evaluatedPose: CameraPose;
  worldEnv: WorldEnvState;
  frame: number;
  file: LoadedFile | null;
  onUpdateClip: (id: string, updater: (c: CameraClip) => CameraClip) => void;
  onUpdateTimelineClip?: (id: string, patch: Partial<TimelineClip>) => void;
  onClearSelectedTimelineClip?: () => void;
  onUpdateWorldEnv: (patch: Partial<WorldEnvState>) => void;
  onAddCameraKey: () => void;
  // Viewport & Guide controls (moved from viewport topbars into Inspector sidebar)
  viewportMode: ViewportLayoutMode;
  onSelectViewportMode: (mode: ViewportLayoutMode) => void;
  webCameraControlActive: boolean;
  onToggleWebCameraControl: () => void;
  pipEnabled: boolean;
  onPipEnabled: (on: boolean) => void;
  navMode: CameraNavMode;
  onChangeNavMode: (mode: CameraNavMode) => void;
  guides: GuideFlags;
  onToggleGuide: (key: keyof GuideFlags) => void;
  hasUnsavedLiveCameraPose: boolean;
  onLiveCameraPose: (pose: CameraPose) => void;
  onCommitCameraPose: (pose: CameraPose) => void;
  onResetLiveCameraPose: () => void;
  onFrameAnchor: () => void;
  // Model inspector props
  activeActor: Actor;
  pose: PoseMap;
  selectedBone: string;
  sineMode: boolean;
  playing: boolean;
  gizmoMode: 'rotate' | 'translate';
  ikOn: boolean;
  ikRotated: number;
  ikMaxRotated: number;
  ikNames: string[];
  fileError: string | null;
  uploadStatus: ModelStatus | null;
  liveActors?: readonly ActorInfo[];
  onUpdateActor: (updater: (a: Actor) => Actor, label?: string) => void;
  onSliderPose: (next: PoseMap) => void;
  onSineMode: (on: boolean) => void;
  onResetPose: () => void;
  onGizmoMode: (mode: 'rotate' | 'translate') => void;
  onIkOn: (on: boolean) => void;
  onIkRotated: (n: number) => void;
  onFile: (f: File) => void;
  onApplyUploaded: () => void;
  onApplyModelId: (modelId: string) => void;
  onTarget: (t: Target) => void;
  onBindActorEntity?: (target: Target, entityUuid: string | null, actorSlot: number | null, info?: ActorInfo) => void;
  onSpawnCurrentActor?: () => void;
  onDespawnCurrentActor?: () => void;
}

/**
 * Right Sidebar Inspector (default 260px):
 * - Camera editor: Position (X, Y, Z), Angle (Yaw, Pitch, FOV, Roll), World Env Lock (Time 0..24000, Weather).
 * - Model editor: 6 BBS tabs [Position] [Pose/IK] [Action] [Texture] [Equipment] [Visual]
 *   with per-channel keyframe toggle & current-frame key insertion.
 */
export function StudioInspector({
  editorMode,
  connected,
  autoKey,
  selectedKey,
  actors,
  activeClip,
  selectedTimelineClip,
  evaluatedPose,
  worldEnv,
  frame,
  file,
  onUpdateClip,
  onUpdateTimelineClip,
  onClearSelectedTimelineClip,
  onUpdateWorldEnv,
  onAddCameraKey,
  viewportMode,
  onSelectViewportMode,
  webCameraControlActive,
  onToggleWebCameraControl,
  pipEnabled,
  onPipEnabled,
  navMode,
  onChangeNavMode,
  guides,
  onToggleGuide,
  hasUnsavedLiveCameraPose,
  onLiveCameraPose,
  onCommitCameraPose,
  onResetLiveCameraPose,
  onFrameAnchor,
  activeActor,
  pose,
  selectedBone,
  sineMode,
  playing,
  gizmoMode,
  ikOn,
  ikRotated,
  ikMaxRotated,
  ikNames,
  fileError,
  uploadStatus,
  liveActors = [],
  onUpdateActor,
  onSliderPose,
  onSineMode,
  onResetPose,
  onGizmoMode,
  onIkOn,
  onIkRotated,
  onFile,
  onApplyUploaded,
  onApplyModelId,
  onTarget,
  onBindActorEntity,
  onSpawnCurrentActor,
  onDespawnCurrentActor,
}: Props) {
  const [modelTab, setModelTab] = useState<ModelInspectorTab>('pose_ik');

  // Auto-focus Pose/IK tab whenever the user picks a bone in the Outliner or AR viewport
  useEffect(() => {
    if (editorMode === 'model' && selectedBone) {
      setModelTab('pose_ik');
    }
  }, [selectedBone, editorMode]);

  // Auto-focus matching tab when clicking a BBS keyframe in Dope Sheet
  useEffect(() => {
    if (!selectedKey || editorMode !== 'model') return;
    if (selectedKey.scope === 'bone') {
      setModelTab('pose_ik');
    } else if (selectedKey.scope === 'bbs') {
      const k = selectedKey.trackKey;
      if (['x', 'y', 'z', 'yaw', 'pitch', 'body_yaw', 'scale_x', 'scale_y', 'scale_z'].includes(k)) setModelTab('position');
      else if (k === 'shape_keys') setModelTab('pose_ik');
      else if (['action_clip', 'swing', 'sneaking', 'sprinting'].includes(k)) setModelTab('action');
      else if (['texture', 'color', 'lighting'].includes(k)) setModelTab('texture');
      else if (k.startsWith('item_')) setModelTab('equipment');
      else if (['visible', 'shadow'].includes(k)) setModelTab('visual');
    }
  }, [selectedKey, editorMode]);

  const applyQuickLens = (patch: Partial<CameraPose>, commit = false) => {
    const next = normalizePose({ ...evaluatedPose, ...patch });
    onLiveCameraPose(next);
    if (commit && autoKey && !playing) onCommitCameraPose(next);
  };

  const viewportSidebarSection = (
    <div data-testid="sidebar-viewport-controls">
      <div className="bbs-section-title">뷰포트 / 가이드</div>
      <div className="bbs-section-body">
        {/* Viewport Mode: In-game / 3D / Split */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 2 }} role="tablist" aria-label="뷰포트 모드">
          <button
            type="button"
            role="tab"
            aria-selected={viewportMode === 'ingame'}
            className={viewportMode === 'ingame' ? 'ui-btn-primary' : 'ui-btn-secondary'}
            data-testid="vp-mode-ingame"
            onClick={() => onSelectViewportMode('ingame')}
          >
            인게임
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewportMode === '3d'}
            className={viewportMode === '3d' ? 'ui-btn-primary' : 'ui-btn-secondary'}
            data-testid="vp-mode-3d"
            onClick={() => onSelectViewportMode('3d')}
          >
            {editorMode === 'model' ? '3D 격리' : '3D 경로'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewportMode === 'split'}
            className={viewportMode === 'split' ? 'ui-btn-primary' : 'ui-btn-secondary'}
            data-testid="vp-mode-split"
            onClick={() => onSelectViewportMode('split')}
          >
            분할
          </button>
        </div>

        {/* Web Camera Control + PIP (when 3D) */}
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className={webCameraControlActive ? 'ui-btn-primary' : 'ui-btn-secondary'}
            style={{ flex: 1 }}
            data-testid="vp-control-authority"
            onClick={onToggleWebCameraControl}
          >
            {webCameraControlActive ? '웹 카메라 제어' : '인게임 자유 이동'}
          </button>
          {viewportMode === '3d' && (
            <button
              type="button"
              className={pipEnabled ? 'ui-btn-primary' : 'ui-btn-secondary'}
              style={{ width: 'auto', padding: '0 8px' }}
              data-testid="vp-pip-toggle"
              onClick={() => onPipEnabled(!pipEnabled)}
            >
              {pipEnabled ? 'PIP ON' : 'PIP'}
            </button>
          )}
        </div>

        {/* Orbit / Fly */}
        <div className="bbs-field-row">
          <span className="bbs-field-label">조작</span>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2, flex: 1 }}>
            <button
              type="button"
              className={navMode === 'orbit' ? 'ui-btn-primary' : 'ui-btn-secondary'}
              data-testid="igvp-nav-orbit"
              onClick={() => onChangeNavMode('orbit')}
            >
              Orbit
            </button>
            <button
              type="button"
              className={navMode === 'fly' ? 'ui-btn-primary' : 'ui-btn-secondary'}
              data-testid="igvp-nav-fly"
              onClick={() => onChangeNavMode('fly')}
            >
              Fly
            </button>
          </div>
        </div>

        {/* Guides: 3분할 / 중심 / 세이프 */}
        <div className="bbs-field-row">
          <span className="bbs-field-label">가이드</span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 2, flex: 1 }}>
            <button
              type="button"
              className={guides.thirds ? 'ui-btn-primary' : 'ui-btn-secondary'}
              data-testid="igvp-guide-thirds"
              onClick={() => onToggleGuide('thirds')}
            >
              3분할
            </button>
            <button
              type="button"
              className={guides.crosshair ? 'ui-btn-primary' : 'ui-btn-secondary'}
              data-testid="igvp-guide-crosshair"
              onClick={() => onToggleGuide('crosshair')}
            >
              중심
            </button>
            <button
              type="button"
              className={guides.safe ? 'ui-btn-primary' : 'ui-btn-secondary'}
              data-testid="igvp-guide-safe"
              onClick={() => onToggleGuide('safe')}
            >
              세이프
            </button>
          </div>
        </div>

        {/* FOV quick slider */}
        <div
          className="bbs-field-row tabular"
          title="화각(FOV) — 더블클릭 시 70° 초기화"
          onDoubleClick={() => !playing && applyQuickLens({ fov: DEFAULT_CAMERA_FOV }, true)}
        >
          <span className="bbs-field-label">FOV ({Math.round(evaluatedPose.fov)}°)</span>
          <input
            type="range"
            min={INTERACTIVE_MIN_FOV}
            max={INTERACTIVE_MAX_FOV}
            step={1}
            value={Math.round(evaluatedPose.fov)}
            disabled={playing}
            style={{ flex: 1, accentColor: 'var(--accent-primary)' }}
            data-testid="igvp-fov-slider"
            onChange={(e) => applyQuickLens({ fov: Number(e.target.value) }, false)}
            onPointerUp={() => autoKey && !playing && onCommitCameraPose(evaluatedPose)}
          />
        </div>

        {/* Roll quick slider */}
        <div
          className="bbs-field-row tabular"
          title="기울기(Roll) — 더블클릭 시 0° 초기화"
          onDoubleClick={() => !playing && applyQuickLens({ roll: 0 }, true)}
        >
          <span className="bbs-field-label">Roll ({Math.round(evaluatedPose.roll)}°)</span>
          <input
            type="range"
            min={-45}
            max={45}
            step={1}
            value={Math.max(-45, Math.min(45, Math.round(evaluatedPose.roll)))}
            disabled={playing}
            style={{ flex: 1, accentColor: 'var(--accent-primary)' }}
            data-testid="igvp-roll-slider"
            onChange={(e) => applyQuickLens({ roll: Number(e.target.value) }, false)}
            onPointerUp={() => autoKey && !playing && onCommitCameraPose(evaluatedPose)}
          />
        </div>

        {/* Focus / Revert quick actions */}
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className="ui-btn-secondary"
            style={{ flex: 1 }}
            disabled={playing}
            data-testid="igvp-frame-actor"
            title="선택 액터/피벗 중심으로 정렬 (F)"
            onClick={onFrameAnchor}
          >
            포커스 (F)
          </button>
          {hasUnsavedLiveCameraPose && (
            <button
              type="button"
              className="ui-btn-secondary"
              style={{ flex: 1 }}
              data-testid="igvp-reset-live"
              title="키 찍지 않은 구도 변경 취소"
              onClick={onResetLiveCameraPose}
            >
              되돌리기
            </button>
          )}
        </div>
      </div>
    </div>
  );

  if (editorMode === 'camera') {
    const localFrame = Math.max(0, Math.min(activeClip.duration, Math.round((frame - activeClip.startFrame) * 10) / 10));
    const patchPose = (patch: Partial<CameraPose>) => {
      const nextPose: CameraPose = { ...evaluatedPose, ...patch };
      onUpdateClip(activeClip.id, (c) => ({
        ...c,
        transformTrack: setCameraKey(c.transformTrack, Math.round(localFrame), nextPose, c.duration),
      }));
    };

    return (
      <aside className="bbs-pane bbs-pane-right" data-testid="right-inspector-camera">
        <div className="bbs-pane-header">
          <span>Camera Inspector</span>
          <span className="tabular" style={{ color: 'var(--text-meta)', fontSize: 10 }}>
            @{localFrame}f
          </span>
        </div>

        <div style={{ flex: 1, overflowY: 'auto' }}>
          {/* Effect Clip Inspector (shown when a Zoom / Shake / Tracker / Movement clip is selected in ClipsView) */}
          {selectedTimelineClip && onUpdateTimelineClip && (() => {
            const fxMeta = FX_CLIP_META[selectedTimelineClip.type];
            const defaults = defaultTimelineClipParams(selectedTimelineClip.type);
            const params = { ...defaults, ...selectedTimelineClip.params };
            const patchParams = (next: Record<string, number | string | boolean>) => {
              onUpdateTimelineClip(selectedTimelineClip.id, {
                params: { ...selectedTimelineClip.params, ...next },
              });
            };
            const num = (k: string, fb: number) => (typeof params[k] === 'number' ? (params[k] as number) : fb);
            const str = (k: string, fb: string) => (typeof params[k] === 'string' ? (params[k] as string) : fb);
            const bool = (k: string, fb: boolean) => (typeof params[k] === 'boolean' ? (params[k] as boolean) : fb);

            const trackerBones: string[] = [...DEFAULT_TRACKER_BONES];
            if (file?.model) {
              const collect = (g: { name: string; children: readonly { name: string; children: readonly any[] }[] }) => {
                if (g.name && !trackerBones.includes(g.name)) trackerBones.push(g.name);
                for (const ch of g.children) collect(ch);
              };
              collect(file.model.root);
            }

            return (
              <div data-testid="fx-clip-inspector" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                <div className="bbs-section-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span
                    style={{
                      display: 'inline-block',
                      padding: '1px 5px',
                      borderRadius: 3,
                      fontSize: 9,
                      fontWeight: 700,
                      color: '#fff',
                      background: fxMeta.color,
                    }}
                  >
                    {fxMeta.label}
                  </span>
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {selectedTimelineClip.name}
                  </span>
                  <span className="tabular" style={{ fontSize: 9, color: 'var(--text-meta)' }}>
                    L{selectedTimelineClip.layer + 1} · {selectedTimelineClip.startFrame}f+{selectedTimelineClip.duration}f
                  </span>
                  {onClearSelectedTimelineClip && (
                    <button
                      type="button"
                      className="bbs-key-btn"
                      title="클립 선택 해제"
                      onClick={onClearSelectedTimelineClip}
                    >
                      ×
                    </button>
                  )}
                </div>

                <div className="bbs-section-body">
                  {/* Type-specific parameters */}
                  {selectedTimelineClip.type === 'zoom' && (
                    <>
                      <div className="bbs-field-row">
                        <span className="bbs-field-label">FOV Offset</span>
                        <NumericInput
                          value={num('fovOffset', -20)}
                          min={-80}
                          max={80}
                          step={1}
                          onChange={(fovOffset) => patchParams({ fovOffset })}
                        />
                      </div>
                      <div className="ui-toggle-row">
                        <span>Dolly Zoom (Vertigo)</span>
                        <ToggleSwitch
                          checked={bool('dollyZoom', false)}
                          aria-label="Dolly Zoom"
                          onChange={(dollyZoom) => patchParams({ dollyZoom })}
                        />
                      </div>
                      {bool('dollyZoom', false) && (
                        <div className="bbs-field-row">
                          <span className="bbs-field-label">Subject Dist</span>
                          <NumericInput
                            value={num('dollyDistance', 4)}
                            min={0.5}
                            max={50}
                            step={0.25}
                            onChange={(dollyDistance) => patchParams({ dollyDistance })}
                          />
                        </div>
                      )}
                    </>
                  )}

                  {selectedTimelineClip.type === 'shake' && (
                    <>
                      <div className="bbs-field-row">
                        <span className="bbs-field-label">Strength</span>
                        <NumericInput
                          value={num('amplitude', 0.6)}
                          min={0}
                          max={5}
                          step={0.05}
                          onChange={(amplitude) => patchParams({ amplitude })}
                        />
                      </div>
                      <div className="bbs-field-row">
                        <span className="bbs-field-label">Frequency</span>
                        <NumericInput
                          value={num('frequency', 8)}
                          min={0.5}
                          max={30}
                          step={0.5}
                          onChange={(frequency) => patchParams({ frequency })}
                        />
                      </div>
                      <div className="bbs-field-row">
                        <span className="bbs-field-label">Seed</span>
                        <NumericInput
                          value={num('seed', 1)}
                          min={0}
                          max={9999}
                          step={1}
                          precision={0}
                          onChange={(seed) => patchParams({ seed })}
                        />
                      </div>
                    </>
                  )}

                  {selectedTimelineClip.type === 'tracker' && (
                    <>
                      <div className="bbs-field-row">
                        <span className="bbs-field-label">Strength</span>
                        <NumericInput
                          value={num('strength', 1)}
                          min={0}
                          max={1}
                          step={0.05}
                          onChange={(strength) => patchParams({ strength })}
                        />
                      </div>
                      <div className="bbs-field-row">
                        <span className="bbs-field-label">Target Actor</span>
                        <select
                          className="bbs-select"
                          value={str('targetActorId', '')}
                          onChange={(e) => patchParams({ targetActorId: e.target.value })}
                        >
                          <option value="">기본 액터 (자동)</option>
                          {actors.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="bbs-field-row">
                        <span className="bbs-field-label">Target Bone</span>
                        <select
                          className="bbs-select"
                          value={str('targetBone', 'head')}
                          onChange={(e) => patchParams({ targetBone: e.target.value })}
                        >
                          {trackerBones.map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="ui-xyz-grid">
                        <NumericInput
                          prefix="X"
                          axis="x"
                          step={0.1}
                          value={num('offsetX', 0)}
                          onChange={(offsetX) => patchParams({ offsetX })}
                        />
                        <NumericInput
                          prefix="Y"
                          axis="y"
                          step={0.1}
                          value={num('offsetY', 0)}
                          onChange={(offsetY) => patchParams({ offsetY })}
                        />
                        <NumericInput
                          prefix="Z"
                          axis="z"
                          step={0.1}
                          value={num('offsetZ', 0)}
                          onChange={(offsetZ) => patchParams({ offsetZ })}
                        />
                      </div>
                    </>
                  )}

                  {selectedTimelineClip.type === 'movement' && (
                    <>
                      <div className="bbs-field-row">
                        <span className="bbs-field-label">Space</span>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2, flex: 1 }}>
                          <button
                            type="button"
                            className={str('space', 'local') === 'local' ? 'ui-btn-primary' : 'ui-btn-secondary'}
                            onClick={() => patchParams({ space: 'local' })}
                          >
                            Local
                          </button>
                          <button
                            type="button"
                            className={str('space', 'local') === 'world' ? 'ui-btn-primary' : 'ui-btn-secondary'}
                            onClick={() => patchParams({ space: 'world' })}
                          >
                            World
                          </button>
                        </div>
                      </div>
                      <div className="ui-xyz-grid">
                        <NumericInput
                          prefix="X"
                          axis="x"
                          step={0.1}
                          value={num('offsetX', 0)}
                          onChange={(offsetX) => patchParams({ offsetX })}
                        />
                        <NumericInput
                          prefix="Y"
                          axis="y"
                          step={0.1}
                          value={num('offsetY', 0)}
                          onChange={(offsetY) => patchParams({ offsetY })}
                        />
                        <NumericInput
                          prefix="Z"
                          axis="z"
                          step={0.1}
                          value={num('offsetZ', 0)}
                          onChange={(offsetZ) => patchParams({ offsetZ })}
                        />
                      </div>
                    </>
                  )}

                  {/* Common Fade In / Fade Out / Easing */}
                  <div className="bbs-field-row">
                    <span className="bbs-field-label">Fade In / Out</span>
                    <NumericInput
                      prefix="In"
                      value={num('fadeIn', 10)}
                      min={0}
                      max={selectedTimelineClip.duration}
                      step={1}
                      precision={0}
                      onChange={(fadeIn) => patchParams({ fadeIn })}
                    />
                    <NumericInput
                      prefix="Out"
                      value={num('fadeOut', 10)}
                      min={0}
                      max={selectedTimelineClip.duration}
                      step={1}
                      precision={0}
                      onChange={(fadeOut) => patchParams({ fadeOut })}
                    />
                  </div>
                  <div className="bbs-field-row">
                    <span className="bbs-field-label">Easing</span>
                    <select
                      className="bbs-select"
                      value={str('ease', 'ease_in_out')}
                      onChange={(e) => patchParams({ ease: e.target.value })}
                    >
                      {CLIP_EASE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Position (X, Y, Z) */}
          <div className="bbs-section-title">
            <span>Position (X, Y, Z)</span>
            <button type="button" className="bbs-key-btn" title="Add camera key" onClick={onAddCameraKey}>
              +
            </button>
          </div>
          <div className="bbs-section-body">
            <div className="ui-xyz-grid">
              <NumericInput
                prefix="X"
                axis="x"
                step={0.05}
                value={evaluatedPose.x}
                onChange={(v) => patchPose({ x: v })}
              />
              <NumericInput
                prefix="Y"
                axis="y"
                step={0.05}
                value={evaluatedPose.y}
                onChange={(v) => patchPose({ y: v })}
              />
              <NumericInput
                prefix="Z"
                axis="z"
                step={0.05}
                value={evaluatedPose.z}
                onChange={(v) => patchPose({ z: v })}
              />
            </div>
          </div>

          {/* Angle (Yaw, Pitch, FOV, Roll) */}
          <div className="bbs-section-title">Angle (Yaw, Pitch, FOV, Roll)</div>
          <div className="bbs-section-body">
            <div className="bbs-field-row">
              <span className="bbs-field-label">Yaw</span>
              <NumericInput
                value={evaluatedPose.yaw}
                min={-180}
                max={180}
                step={0.5}
                onChange={(v) => patchPose({ yaw: v })}
              />
            </div>
            <div className="bbs-field-row">
              <span className="bbs-field-label">Pitch</span>
              <NumericInput
                value={evaluatedPose.pitch}
                min={-90}
                max={90}
                step={0.5}
                onChange={(v) => patchPose({ pitch: v })}
              />
            </div>
            <div className="bbs-field-row">
              <span className="bbs-field-label">FOV</span>
              <NumericInput
                value={evaluatedPose.fov}
                min={CAMERA_FOV_MIN}
                max={CAMERA_FOV_MAX}
                step={0.5}
                onChange={(v) => patchPose({ fov: v })}
              />
            </div>
            <div className="bbs-field-row">
              <span className="bbs-field-label">Roll</span>
              <NumericInput
                value={evaluatedPose.roll}
                min={-180}
                max={180}
                step={0.5}
                onChange={(v) => patchPose({ roll: v })}
              />
            </div>
            <button type="button" className="ui-btn-primary" onClick={onAddCameraKey}>
              Add Camera Key (@{Math.round(localFrame)}f)
            </button>
          </div>

          {/* World Env Lock */}
          <div className="bbs-section-title">월드 환경 고정</div>
          <div className="bbs-section-body">
            <div className="ui-toggle-row">
              <span>시간 고정</span>
              <ToggleSwitch
                checked={worldEnv.lockTime}
                aria-label="Lock world time"
                onChange={(lockTime) => onUpdateWorldEnv({ lockTime })}
              />
            </div>

            <div className="bbs-field-row">
              <span className="bbs-field-label">시간 (0~24000)</span>
              <NumericInput
                value={worldEnv.timeOfDay}
                min={0}
                max={24000}
                step={50}
                precision={0}
                onChange={(timeOfDay) => onUpdateWorldEnv({ timeOfDay })}
              />
            </div>
            <input
              type="range"
              min={0}
              max={24000}
              step={100}
              value={worldEnv.timeOfDay}
              style={{ width: '100%', accentColor: 'var(--accent-primary)' }}
              onChange={(e) => onUpdateWorldEnv({ timeOfDay: Number(e.target.value) })}
            />

            <div className="bbs-field-row">
              <span className="bbs-field-label">날씨</span>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 2, flex: 1 }}>
                {WEATHER_OPTIONS.map((w) => (
                  <button
                    key={w.value}
                    type="button"
                    className={worldEnv.weather === w.value ? 'ui-btn-primary' : 'ui-btn-secondary'}
                    onClick={() => onUpdateWorldEnv({ weather: w.value })}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {viewportSidebarSection}
        </div>
      </aside>
    );
  }

  // Model editor mode — 6 BBS Inspector Tabs
  const bbs = getActorBbs(activeActor);
  const curFrame = Math.round(frame * 10) / 10;

  const updateBbsField = (patch: Partial<ActorBbsState>, channel?: BbsTrackChannel, label = '속성 편집') => {
    onUpdateActor((a) => {
      let next = patchActorBbs(a, patch);
      if (autoKey && channel) {
        const val = readBbsChannelValue(getActorBbs(next), channel);
        next = setBbsKey(next, channel, curFrame, val);
      }
      return next;
    }, label);
  };

  const toggleKey = (channel: BbsTrackChannel) => {
    onUpdateActor((a) => {
      if (hasBbsKeyAt(a, channel, curFrame)) {
        return deleteBbsKey(a, channel, curFrame);
      }
      const val = readBbsChannelValue(getActorBbs(a), channel);
      return setBbsKey(a, channel, curFrame, val);
    }, `키 토글 (${channel}@${curFrame}f)`);
  };

  const KeyDot = ({ channel }: { channel: BbsTrackChannel }) => {
    const active = hasBbsKeyAt(activeActor, channel, curFrame);
    return (
      <IconTooltip label={active ? `Remove ${channel} key` : `Add ${channel} key @${curFrame}f`}>
        <button
          type="button"
          className={`bbs-key-btn${active ? ' keyed' : ''}`}
          data-testid={`bbs-key-${channel}`}
          onClick={() => toggleKey(channel)}
        >
          ◆
        </button>
      </IconTooltip>
    );
  };

  return (
    <aside className="bbs-pane bbs-pane-right" data-testid="right-inspector-model">
      {/* 6 BBS Tabs */}
      <div className="bbs-pane-tabs" data-testid="model-inspector-tabs">
        {MODEL_TABS.map((t) => (
          <IconTooltip key={t.id} label={MODEL_TAB_FULL[t.id]} placement="bottom">
            <button
              type="button"
              className={`bbs-pane-tab${modelTab === t.id ? ' active' : ''}`}
              style={{ width: '100%' }}
              data-testid={`model-tab-${t.id}`}
              onClick={() => setModelTab(t.id)}
            >
              {t.label}
            </button>
          </IconTooltip>
        ))}
      </div>

      <div className="bbs-pane-header">
        <span>{MODEL_TAB_FULL[modelTab]}</span>
        <span className="tabular" style={{ color: 'var(--text-meta)', fontSize: 10 }}>
          @{curFrame}f
        </span>
      </div>

      <div style={{ flex: 1, overflowY: 'auto' }}>
        {modelTab === 'position' && (
          <>
            <div className="bbs-section-title">Position (X, Y, Z)</div>
            <div className="bbs-section-body">
              <div className="bbs-field-row">
                <div className="ui-xyz-grid flex-1">
                  <NumericInput prefix="X" axis="x" value={bbs.x} onChange={(x) => updateBbsField({ x }, 'x')} />
                  <NumericInput prefix="Y" axis="y" value={bbs.y} onChange={(y) => updateBbsField({ y }, 'y')} />
                  <NumericInput prefix="Z" axis="z" value={bbs.z} onChange={(z) => updateBbsField({ z }, 'z')} />
                </div>
                <KeyDot channel="x" />
              </div>

              <div className="bbs-field-row">
                <span className="bbs-field-label">Yaw</span>
                <NumericInput value={bbs.yaw} min={-180} max={180} step={0.5} onChange={(yaw) => updateBbsField({ yaw }, 'yaw')} />
                <KeyDot channel="yaw" />
              </div>
              <div className="bbs-field-row">
                <span className="bbs-field-label">Pitch</span>
                <NumericInput value={bbs.pitch} min={-90} max={90} step={0.5} onChange={(pitch) => updateBbsField({ pitch }, 'pitch')} />
                <KeyDot channel="pitch" />
              </div>
              <div className="bbs-field-row">
                <span className="bbs-field-label">Body Yaw</span>
                <NumericInput value={bbs.body_yaw} min={-180} max={180} step={0.5} onChange={(body_yaw) => updateBbsField({ body_yaw }, 'body_yaw')} />
                <KeyDot channel="body_yaw" />
              </div>
            </div>

            <div className="bbs-section-title">Transform Scale (X, Y, Z)</div>
            <div className="bbs-section-body">
              <div className="bbs-field-row">
                <div className="ui-xyz-grid flex-1">
                  <NumericInput
                    prefix="X"
                    axis="x"
                    min={0.05}
                    max={10}
                    step={0.05}
                    value={bbs.scale[0]}
                    onChange={(sx) => updateBbsField({ scale: [sx, bbs.scale[1], bbs.scale[2]] }, 'scale_x')}
                  />
                  <NumericInput
                    prefix="Y"
                    axis="y"
                    min={0.05}
                    max={10}
                    step={0.05}
                    value={bbs.scale[1]}
                    onChange={(sy) => updateBbsField({ scale: [bbs.scale[0], sy, bbs.scale[2]] }, 'scale_y')}
                  />
                  <NumericInput
                    prefix="Z"
                    axis="z"
                    min={0.05}
                    max={10}
                    step={0.05}
                    value={bbs.scale[2]}
                    onChange={(sz) => updateBbsField({ scale: [bbs.scale[0], bbs.scale[1], sz] }, 'scale_z')}
                  />
                </div>
                <KeyDot channel="scale_x" />
              </div>
              <button
                type="button"
                className="ui-btn-primary"
                onClick={() =>
                  onUpdateActor((a) => {
                    const cur = getActorBbs(a);
                    let next = setBbsKey(a, 'x', curFrame, cur.x);
                    next = setBbsKey(next, 'y', curFrame, cur.y);
                    next = setBbsKey(next, 'z', curFrame, cur.z);
                    next = setBbsKey(next, 'yaw', curFrame, cur.yaw);
                    next = setBbsKey(next, 'pitch', curFrame, cur.pitch);
                    next = setBbsKey(next, 'body_yaw', curFrame, cur.body_yaw);
                    return next;
                  }, `Position 전체 키 추가 (@${curFrame}f)`)
                }
              >
                Key All Position (@{curFrame}f)
              </button>
            </div>
          </>
        )}

        {modelTab === 'pose_ik' && (
          <>
            <div className="bbs-section-title">Bone Pose & Gizmo</div>
            <div className="bbs-section-body">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
                <button
                  type="button"
                  className={gizmoMode === 'rotate' ? 'ui-btn-primary' : 'ui-btn-secondary'}
                  onClick={() => onGizmoMode('rotate')}
                >
                  Rotate
                </button>
                <button
                  type="button"
                  className={gizmoMode === 'translate' ? 'ui-btn-primary' : 'ui-btn-secondary'}
                  onClick={() => onGizmoMode('translate')}
                >
                  Translate
                </button>
              </div>
              <PoseEditor
                bone={selectedBone}
                pose={pose}
                sineMode={sineMode}
                playing={playing}
                disabled={false}
                onPose={onSliderPose}
                onSineMode={onSineMode}
                onReset={onResetPose}
              />
            </div>

            <div className="bbs-section-title">IK Chain</div>
            <div className="bbs-section-body">
              <IkPanel
                hasModel={file !== null}
                enabled={ikOn}
                rotated={ikRotated}
                maxRotated={ikMaxRotated}
                chain={ikNames}
                onEnabled={onIkOn}
                onRotated={onIkRotated}
              />
            </div>

            <div className="bbs-section-title">
              <span>Shape Keys</span>
              <KeyDot channel="shape_keys" />
            </div>
            <div className="bbs-section-body">
              {Object.entries(bbs.shape_keys).map(([skName, skVal]) => (
                <div key={skName} className="bbs-field-row">
                  <span className="bbs-field-label">{skName}</span>
                  <NumericInput
                    value={skVal}
                    min={0}
                    max={1}
                    step={0.05}
                    onChange={(v) =>
                      updateBbsField({ shape_keys: { ...bbs.shape_keys, [skName]: v } }, 'shape_keys')
                    }
                  />
                </div>
              ))}
            </div>
          </>
        )}

        {modelTab === 'action' && (
          <div className="bbs-section-body">
            <div className="bbs-field-row">
              <span className="bbs-field-label">Action Clip</span>
              <select
                className="bbs-select"
                value={bbs.action_clip}
                onChange={(e) => updateBbsField({ action_clip: e.target.value as ActionPreset }, 'action_clip')}
              >
                <option value="none">none</option>
                <option value="idle">idle</option>
                <option value="walk">walk</option>
                <option value="swing">swing</option>
              </select>
              <KeyDot channel="action_clip" />
            </div>
            <div className="ui-toggle-row">
              <span>Swing</span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ToggleSwitch checked={bbs.swing} onChange={(swing) => updateBbsField({ swing }, 'swing')} />
                <KeyDot channel="swing" />
              </div>
            </div>
            <div className="ui-toggle-row">
              <span>Sneaking</span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ToggleSwitch checked={bbs.sneaking} onChange={(sneaking) => updateBbsField({ sneaking }, 'sneaking')} />
                <KeyDot channel="sneaking" />
              </div>
            </div>
            <div className="ui-toggle-row">
              <span>Sprinting</span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ToggleSwitch checked={bbs.sprinting} onChange={(sprinting) => updateBbsField({ sprinting }, 'sprinting')} />
                <KeyDot channel="sprinting" />
              </div>
            </div>
          </div>
        )}

        {modelTab === 'texture' && (
          <>
            <div className="bbs-section-body">
              <div className="bbs-field-row">
                <span className="bbs-field-label">Texture</span>
                <input
                  type="text"
                  className="bbs-text-input"
                  placeholder="assets/entity/steve.png"
                  value={bbs.texture}
                  onChange={(e) => updateBbsField({ texture: e.target.value }, 'texture')}
                />
                <KeyDot channel="texture" />
              </div>
              <div className="bbs-field-row">
                <span className="bbs-field-label">Color</span>
                <input
                  type="color"
                  value={bbs.color}
                  style={{ width: 24, height: 20, border: '1px solid var(--border-hairline)', background: 'none', padding: 0 }}
                  onChange={(e) => updateBbsField({ color: e.target.value }, 'color')}
                />
                <input
                  type="text"
                  className="bbs-text-input"
                  value={bbs.color}
                  onChange={(e) => updateBbsField({ color: e.target.value }, 'color')}
                />
                <KeyDot channel="color" />
              </div>
              <div className="bbs-field-row">
                <span className="bbs-field-label">Lighting</span>
                <NumericInput
                  value={bbs.lighting}
                  min={0}
                  max={15}
                  step={1}
                  precision={0}
                  onChange={(lighting) => updateBbsField({ lighting }, 'lighting')}
                />
                <KeyDot channel="lighting" />
              </div>
            </div>

            <div className="bbs-section-title">Model & Protocol Binding</div>
            <div className="bbs-section-body">
              <ModelLoader
                file={file}
                error={fileError}
                uploadStatus={uploadStatus}
                connected={connected}
                onFile={onFile}
                onApply={onApplyUploaded}
              />
              <div className="bbs-field-row">
                <span className="bbs-field-label">Target</span>
                <select
                  className="bbs-select"
                  value={
                    activeActor.targetEntity === Target.PLAYER
                      ? 'player'
                      : activeActor.entityUuid
                        ? `uuid:${activeActor.entityUuid}`
                        : typeof activeActor.actorSlot === 'number' && activeActor.actorSlot >= 2
                          ? `slot:${activeActor.actorSlot}`
                          : 'selected'
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === 'selected') {
                      if (onBindActorEntity) onBindActorEntity(Target.SELECTED, null, null);
                      else onTarget(Target.SELECTED);
                    } else if (val === 'player') {
                      if (onBindActorEntity) onBindActorEntity(Target.PLAYER, null, null);
                      else onTarget(Target.PLAYER);
                    } else if (val.startsWith('uuid:')) {
                      const uuid = val.slice(5);
                      const info = liveActors.find((a) => a.uuid === uuid);
                      if (onBindActorEntity) {
                        onBindActorEntity(info ? info.actorId : uuid, uuid, info?.actorId ?? null, info);
                      } else {
                        onTarget(info ? info.actorId : uuid);
                      }
                    } else if (val.startsWith('slot:')) {
                      const slot = Number(val.slice(5));
                      const info = liveActors.find((a) => a.actorId === slot);
                      if (onBindActorEntity) {
                        onBindActorEntity(slot, info?.uuid ?? null, slot, info);
                      } else {
                        onTarget(slot);
                      }
                    }
                  }}
                >
                  <option value="selected">SELECTED (0)</option>
                  <option value="player">PLAYER (1)</option>
                  {liveActors.map((a) => (
                    <option key={a.uuid} value={`uuid:${a.uuid}`}>
                      #{a.actorId} {a.name} ({a.uuid.slice(0, 8)})
                    </option>
                  ))}
                  {activeActor.entityUuid && !liveActors.some((a) => a.uuid === activeActor.entityUuid) && (
                    <option value={`uuid:${activeActor.entityUuid}`}>
                      {activeActor.actorSlot ? `#${activeActor.actorSlot} ` : ''}
                      {activeActor.entityUuid.slice(0, 8)} (미로드)
                    </option>
                  )}
                </select>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
                {onSpawnCurrentActor && (
                  <button
                    type="button"
                    className="ui-btn-secondary"
                    disabled={!connected}
                    title="인게임 시선 바닥 위치에 스폰하고 이 액터에 바인딩"
                    onClick={onSpawnCurrentActor}
                  >
                    시선 스폰
                  </button>
                )}
                {onDespawnCurrentActor && (
                  <button
                    type="button"
                    className="ui-btn-secondary"
                    disabled={!connected || activeActor.targetEntity === Target.PLAYER}
                    title="연동된 인게임 StudioActorEntity 제거"
                    onClick={onDespawnCurrentActor}
                  >
                    엔티티 제거
                  </button>
                )}
              </div>
              <ModelPanel disabled={!connected} onApply={onApplyModelId} />
            </div>
          </>
        )}

        {modelTab === 'equipment' && (
          <div className="bbs-section-body">
            {EQUIPMENT_FIELDS.map(({ channel, key, label }) => (
              <div key={channel} className="bbs-field-row">
                <span className="bbs-field-label">{label}</span>
                <input
                  type="text"
                  className="bbs-text-input"
                  placeholder="minecraft:diamond_sword"
                  value={String(bbs[key] ?? '')}
                  onChange={(e) => updateBbsField({ [key]: e.target.value } as Partial<ActorBbsState>, channel)}
                />
                <KeyDot channel={channel} />
              </div>
            ))}
          </div>
        )}

        {modelTab === 'visual' && (
          <div className="bbs-section-body">
            <div className="ui-toggle-row">
              <span>Visible</span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ToggleSwitch checked={bbs.visible} onChange={(visible) => updateBbsField({ visible }, 'visible')} />
                <KeyDot channel="visible" />
              </div>
            </div>
            <div className="ui-toggle-row">
              <span>Shadow</span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ToggleSwitch checked={bbs.shadow} onChange={(shadow) => updateBbsField({ shadow }, 'shadow')} />
                <KeyDot channel="shadow" />
              </div>
            </div>
          </div>
        )}

        {viewportSidebarSection}
      </div>
    </aside>
  );
}
