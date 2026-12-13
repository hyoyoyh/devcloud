import { useMemo, useState, type CSSProperties, type RefObject } from 'react';
import { boneNames } from '../bbmodel/parser';
import type { LoadedFile } from '../bbmodel/loadFile';
import { BezierEditor } from '../components/BezierEditor';
import { CameraPip } from '../components/CameraPip';
import { CameraTimeline } from '../components/CameraTimeline';
import type { CameraOverlayState } from '../components/cameraOverlay';
import { ModelViewer } from '../components/ModelViewer';
import { usePaneResize } from '../hooks/usePaneResize';
import type { PoseMap } from '../hooks/usePoseLoop';
import type { BridgeClient } from '../net/BridgeClient';
import type { CameraPose } from '../protocol/packets';
import type { Actor, CameraClip, CameraClipMode } from '../studio/types';
import { findCameraKey, setCameraKey } from '../timeline/camera';
import { CAMERA_FOV_MAX, CAMERA_FOV_MIN } from '../timeline/cameraEvaluator';
import type { BezierHandles, Interp } from '../timeline/model';

const MODE_OPTIONS: ReadonlyArray<{ value: CameraClipMode; label: string; desc: string }> = [
  { value: 'path', label: '자유 경로 (Path)', desc: '키프레임 기반 베지어/직선 이동 경로' },
  { value: 'idle', label: '고정 (Idle)', desc: '첫 키프레임 구도에 카메라 고정' },
  { value: 'look_at', label: '타겟 추적 (Look At)', desc: '지정 액터/본을 실시간으로 주시' },
  { value: 'first_person', label: '1인칭 시점 (First Person)', desc: '대상 본의 월드 행렬에 카메라 부착' },
  { value: 'orbit', label: '궤도 회전 (Orbit)', desc: '대상 액터/본 주위를 지정 반경으로 회전' },
];

const DEFAULT_HUMANOID_BONES = ['head', 'body', 'left_arm', 'right_arm', 'left_leg', 'right_leg'];

interface Props {
  client: BridgeClient;
  connected: boolean;
  file: LoadedFile | null;
  poseRef: RefObject<PoseMap>;
  actors: Actor[];
  cameraClips: CameraClip[];
  activeClip: CameraClip;
  evaluatedPose: CameraPose;
  cameraOverlayRef: RefObject<CameraOverlayState>;
  cameraEnabled: boolean;
  cameraOverride: boolean;
  pipEnabled: boolean;
  lastSnapshot: { frame: number; pose: CameraPose } | null;
  totalLength: number;
  fps: number;
  frame: number;
  playing: boolean;
  loop: boolean;
  selectedKeyFrame: number | null;
  onSelectClip: (clipId: string) => void;
  onAddClip: () => void;
  onDuplicateClip: (clipId: string) => void;
  onDeleteClip: (clipId: string) => void;
  onMoveClipOrder: (clipId: string, dir: -1 | 1) => void;
  onUpdateClip: (clipId: string, updater: (clip: CameraClip) => CameraClip) => void;
  onCameraEnabled: (on: boolean) => void;
  onCameraOverride: (on: boolean) => void;
  onPipEnabled: (on: boolean) => void;
  onSelectKey: (localFrame: number | null) => void;
  onMoveKey: (fromLocal: number, toLocal: number) => void;
  onAddKey: () => void;
  onDeleteKey: () => void;
  onInterp: (patch: { interp?: Interp; bezier?: BezierHandles }) => void;
  onTogglePlay: () => void;
  onLoop: (on: boolean) => void;
  onSeek: (frame: number) => void;
  onLength: (frames: number) => void;
  onFps: (fps: number) => void;
}

const noop = () => {};

/**
 * Workspace 2: Dedicated Camera Editor
 * - Left: CameraClip sequence list (create, duplicate, delete, reorder, mode preset).
 * - Center: 3D preview viewport (multi-cut paths, frustum gizmo, cut markers) + Main <-> PIP swap with in-game FBO stream.
 * - Right: Camera & Lens inspector (XYZ, Yaw/Pitch/Roll, Zoom FOV 10~120, interpolation, mode bindings, shake).
 * - Bottom: Multi-cut CameraTimeline (draggable/resizable clip blocks + active clip keyframe sub-tracks).
 */
export function CameraEditorWorkspace({
  client,
  connected,
  file,
  poseRef,
  actors,
  cameraClips,
  activeClip,
  evaluatedPose,
  cameraOverlayRef,
  cameraEnabled,
  cameraOverride,
  pipEnabled,
  lastSnapshot,
  totalLength,
  fps,
  frame,
  playing,
  loop,
  selectedKeyFrame,
  onSelectClip,
  onAddClip,
  onDuplicateClip,
  onDeleteClip,
  onMoveClipOrder,
  onUpdateClip,
  onCameraEnabled,
  onCameraOverride,
  onPipEnabled,
  onSelectKey,
  onMoveKey,
  onAddKey,
  onDeleteKey,
  onInterp,
  onTogglePlay,
  onLoop,
  onSeek,
  onLength,
  onFps,
}: Props) {
  const { sizes, startResize } = usePaneResize();
  const [viewportSwapped, setViewportSwapped] = useState(false);

  const gridStyle = {
    '--left-w': `${sizes.left}px`,
    '--right-w': `${sizes.right}px`,
    '--bottom-h': `${sizes.bottom}px`,
  } as CSSProperties;

  const availableBones = useMemo(() => {
    if (file) {
      const names = boneNames(file.model.root);
      if (names.length > 0) return names;
    }
    return DEFAULT_HUMANOID_BONES;
  }, [file]);

  const localFrame = Math.max(0, Math.min(activeClip.duration, Math.round(frame - activeClip.startFrame)));
  const activeKey = selectedKeyFrame !== null ? findCameraKey(activeClip.transformTrack, selectedKeyFrame) : undefined;
  const currentKeyAtPlayhead = findCameraKey(activeClip.transformTrack, localFrame);

  /** Updates a field of the camera pose and keys it into the active clip at the current local frame. */
  const patchPose = (patch: Partial<CameraPose>) => {
    const base = activeKey?.pose ?? currentKeyAtPlayhead?.pose ?? evaluatedPose;
    const nextPose: CameraPose = { ...base, ...patch };
    const targetFrame = activeKey ? activeKey.frame : localFrame;
    onUpdateClip(activeClip.id, (c) => ({
      ...c,
      transformTrack: setCameraKey(c.transformTrack, targetFrame, nextPose, c.duration),
    }));
    onSelectKey(targetFrame);
  };

  const toggleSwap = () => {
    setViewportSwapped((prev) => {
      const next = !prev;
      if (next && !pipEnabled) onPipEnabled(true);
      return next;
    });
  };

  const displayedPose = activeKey?.pose ?? evaluatedPose;

  return (
    <div className="ws-dock ws-camera" style={gridStyle} data-testid="workspace-camera">
      {/* ---------------------------------------------------------- Left: Camera Cut Sequence */}
      <div className="slot-left">
        <aside className="pane pane-left">
          <div className="pane-section pane-grow">
            <div className="pane-header">
              <span>카메라 컷 시퀀스</span>
              <span className="muted mono">{cameraClips.length}</span>
            </div>

            <div className="pane-body" style={{ borderBottom: '1px solid var(--border)' }}>
              <div className="field-row">
                <button
                  type="button"
                  className="btn btn-xs btn-primary flex-1"
                  data-testid="cam-add-clip"
                  onClick={onAddClip}
                >
                  + 컷 추가
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  data-testid="cam-dup-clip"
                  onClick={() => onDuplicateClip(activeClip.id)}
                  title="활성 컷 복제"
                >
                  복제
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  data-testid="cam-del-clip"
                  disabled={cameraClips.length <= 1}
                  onClick={() => onDeleteClip(activeClip.id)}
                  title="활성 컷 삭제"
                >
                  삭제
                </button>
              </div>
            </div>

            <div className="pane-scroll" data-testid="cam-clip-list">
              {cameraClips.map((clip, idx) => {
                const isActive = clip.id === activeClip.id;
                return (
                  <div
                    key={clip.id}
                    className={`cam-clip-item${isActive ? ' active' : ''}`}
                    data-testid={`cam-clip-item-${clip.id}`}
                    onClick={() => onSelectClip(clip.id)}
                  >
                    <div className="cam-clip-item-top">
                      <span className={`cam-mode-dot mode-${clip.mode}`} />
                      <span className="cam-clip-item-name truncate">{clip.name}</span>
                      <span className="spacer" />
                      <button
                        type="button"
                        className="btn btn-xs cam-order-btn"
                        disabled={idx === 0}
                        title="위로 이동"
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveClipOrder(clip.id, -1);
                        }}
                      >
                        ▲
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs cam-order-btn"
                        disabled={idx === cameraClips.length - 1}
                        title="아래로 이동"
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveClipOrder(clip.id, 1);
                        }}
                      >
                        ▼
                      </button>
                    </div>
                    <div className="cam-clip-item-meta mono muted">
                      <span>
                        {clip.startFrame}f–{clip.startFrame + clip.duration}f ({clip.duration}f)
                      </span>
                      <span>키 {clip.transformTrack.keys.length}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Active clip quick preset & naming */}
            <div className="pane-body" style={{ borderTop: '1px solid var(--border)' }}>
              <div className="prop-group-title">활성 컷 설정</div>
              <div className="field-row" style={{ marginBottom: 6 }}>
                <span className="muted" style={{ width: 42 }}>이름</span>
                <input
                  type="text"
                  className="input-xs flex-1"
                  data-testid="cam-clip-name"
                  value={activeClip.name}
                  onChange={(e) => onUpdateClip(activeClip.id, (c) => ({ ...c, name: e.target.value }))}
                />
              </div>
              <div className="field-row">
                <span className="muted" style={{ width: 42 }}>모드</span>
                <select
                  className="input-xs flex-1"
                  data-testid="cam-clip-mode"
                  value={activeClip.mode}
                  onChange={(e) =>
                    onUpdateClip(activeClip.id, (c) => ({ ...c, mode: e.target.value as CameraClipMode }))
                  }
                >
                  {MODE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="muted" style={{ fontSize: 10, marginTop: 4 }}>
                {MODE_OPTIONS.find((o) => o.value === activeClip.mode)?.desc}
              </div>
            </div>
          </div>
        </aside>
        <div
          className="resize-handle resize-v resize-right-edge"
          role="separator"
          aria-orientation="vertical"
          onPointerDown={startResize('left')}
        />
      </div>

      {/* ---------------------------------------------------------- Center: 3D Preview & Main <-> PIP Swap */}
      <section className="slot-viewport cam-viewport-host" data-swapped={viewportSwapped ? 'true' : 'false'}>
        {/* Top-left floating camera toolbar */}
        <div className="viewport-toolbar cam-vp-toolbar">
          <button
            type="button"
            className={`btn btn-xs${viewportSwapped ? ' btn-primary' : ''}`}
            data-testid="cam-swap-viewport"
            onClick={toggleSwap}
            title="인게임 FBO 스트리밍 화면과 3D 뷰포트의 위치·크기를 맞바꿉니다"
          >
            ⇄ 메인 ↔ PIP 전환
          </button>
          <span className="topbar-sep" />
          <label className="toggle" title="활성화 시 현재 카메라 구도를 /mod로 60fps 전송">
            <input
              type="checkbox"
              data-testid="cam-enable-stream"
              checked={cameraEnabled}
              disabled={!connected}
              onChange={(e) => onCameraEnabled(e.target.checked)}
            />
            카메라 송신
          </label>
          <label className="toggle" title="활성화 시 인게임 메인 화면과 FBO 모두 웹 카메라 구도로 오버라이드">
            <input
              type="checkbox"
              data-testid="cam-override-main"
              checked={cameraOverride}
              disabled={!connected || !cameraEnabled}
              onChange={(e) => onCameraOverride(e.target.checked)}
            />
            인게임 오버라이드
          </label>
        </div>

        {/* 3D Three.js Stage (either Main or PIP overlay) */}
        <div
          className={viewportSwapped ? 'cam-stage-pip' : 'cam-stage-main'}
          data-testid={viewportSwapped ? 'cam-3d-pip' : 'cam-3d-main'}
        >
          {viewportSwapped && (
            <div className="pip-bar">
              <span className="pip-title">3D 구도 프리뷰</span>
              <button type="button" className="pip-swap-btn" title="메인 ↔ PIP 전환" onClick={toggleSwap}>
                ⇄
              </button>
            </div>
          )}
          <div className="cam-stage-viewer-wrap">
            <ModelViewer
              model={file?.model ?? null}
              camera={cameraOverlayRef}
              pose={poseRef}
              selectedBone={null}
              gizmoEnabled={false}
              ikChain={null}
              onIkSolve={noop}
              onPick={noop}
              onRotate={noop}
            />
          </div>
        </div>

        {/* In-game FBO Camera Stream (either PIP overlay or Main stage) */}
        <CameraPip
          client={client}
          connected={connected}
          enabled={pipEnabled}
          onEnabled={onPipEnabled}
          displayMode={viewportSwapped ? 'main' : 'pip'}
          onSwap={toggleSwap}
        />

        {/* Bottom-left live telemetry HUD */}
        <div className="viewport-hud mono" data-testid="cam-viewport-hud">
          <span>
            {activeClip.name} · {activeClip.mode}
          </span>
          <span>
            POS {evaluatedPose.x.toFixed(2)}, {evaluatedPose.y.toFixed(2)}, {evaluatedPose.z.toFixed(2)}
          </span>
          <span>
            Y {evaluatedPose.yaw.toFixed(1)}° P {evaluatedPose.pitch.toFixed(1)}° R {evaluatedPose.roll.toFixed(1)}°
          </span>
          <span>FOV {evaluatedPose.fov.toFixed(1)}°</span>
          {lastSnapshot && <span className="tone-good">F9 @{lastSnapshot.frame}f</span>}
        </div>
      </section>

      {/* ---------------------------------------------------------- Right: Camera & Lens Inspector */}
      <div className="slot-right">
        <div
          className="resize-handle resize-v resize-left-edge"
          role="separator"
          aria-orientation="vertical"
          onPointerDown={startResize('right')}
        />
        <aside className="pane pane-right">
          <div className="pane-section pane-grow">
            <div className="pane-header">
              <span>카메라 &amp; 렌즈 인스펙터</span>
              <span className="muted mono">{activeKey ? `@${activeKey.frame}f` : `@${localFrame}f`}</span>
            </div>
            <div className="pane-scroll pane-body" data-testid="cam-inspector">
              {/* Position */}
              <div className="prop-group-title">위치 (Position · blocks)</div>
              {(
                [
                  ['X', 'x', 'ax-x'],
                  ['Y', 'y', 'ax-y'],
                  ['Z', 'z', 'ax-z'],
                ] as const
              ).map(([label, key, cls]) => (
                <div key={key} className="axis">
                  <span className={`axis-label ${cls}`}>{label}</span>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    step={0.1}
                    value={Math.max(-50, Math.min(50, displayedPose[key]))}
                    onChange={(e) => patchPose({ [key]: Number(e.target.value) })}
                  />
                  <input
                    type="number"
                    className="input-xs axis-num mono"
                    step={0.1}
                    data-testid={`cam-pos-${key}`}
                    value={Number(displayedPose[key].toFixed(2))}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) patchPose({ [key]: v });
                    }}
                  />
                </div>
              ))}

              {/* Rotation (Yaw, Pitch, Roll) */}
              <div className="prop-group-title">회전 (Rotation · deg)</div>
              <div className="axis">
                <span className="axis-label ax-y" title="Yaw">Y</span>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={0.5}
                  value={displayedPose.yaw}
                  onChange={(e) => patchPose({ yaw: Number(e.target.value) })}
                />
                <input
                  type="number"
                  className="input-xs axis-num mono"
                  step={0.5}
                  data-testid="cam-rot-yaw"
                  value={Number(displayedPose.yaw.toFixed(1))}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) patchPose({ yaw: v });
                  }}
                />
              </div>
              <div className="axis">
                <span className="axis-label ax-x" title="Pitch">P</span>
                <input
                  type="range"
                  min={-89}
                  max={89}
                  step={0.5}
                  value={displayedPose.pitch}
                  onChange={(e) => patchPose({ pitch: Number(e.target.value) })}
                />
                <input
                  type="number"
                  className="input-xs axis-num mono"
                  step={0.5}
                  data-testid="cam-rot-pitch"
                  value={Number(displayedPose.pitch.toFixed(1))}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) patchPose({ pitch: Math.max(-89.9, Math.min(89.9, v)) });
                  }}
                />
              </div>
              <div className="axis">
                <span className="axis-label ax-z" title="Roll">R</span>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={0.5}
                  data-testid="cam-rot-roll-slider"
                  value={displayedPose.roll}
                  onChange={(e) => patchPose({ roll: Number(e.target.value) })}
                />
                <input
                  type="number"
                  className="input-xs axis-num mono"
                  step={0.5}
                  data-testid="cam-rot-roll"
                  value={Number(displayedPose.roll.toFixed(1))}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) patchPose({ roll: v });
                  }}
                />
              </div>

              {/* Zoom (FOV: 10° ~ 120°) */}
              <div className="prop-group-title">렌즈 &amp; 줌 (Zoom · FOV 10°~120°)</div>
              <div className="axis">
                <span className="axis-label" style={{ color: 'var(--cam-cyan)' }}>F</span>
                <input
                  type="range"
                  min={CAMERA_FOV_MIN}
                  max={CAMERA_FOV_MAX}
                  step={0.5}
                  data-testid="cam-fov-slider"
                  value={Math.max(CAMERA_FOV_MIN, Math.min(CAMERA_FOV_MAX, displayedPose.fov))}
                  onChange={(e) => patchPose({ fov: Number(e.target.value) })}
                />
                <input
                  type="number"
                  className="input-xs axis-num mono"
                  min={CAMERA_FOV_MIN}
                  max={CAMERA_FOV_MAX}
                  step={1}
                  data-testid="cam-fov"
                  value={Number(displayedPose.fov.toFixed(1))}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) {
                      patchPose({ fov: Math.max(CAMERA_FOV_MIN, Math.min(CAMERA_FOV_MAX, v)) });
                    }
                  }}
                />
              </div>
              <div className="field-row" style={{ marginTop: 4 }}>
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={activeClip.transformTrack.smooth}
                    onChange={(e) =>
                      onUpdateClip(activeClip.id, (c) => ({
                        ...c,
                        transformTrack: { ...c.transformTrack, smooth: e.target.checked },
                      }))
                    }
                  />
                  스플라인 경로 (Catmull-Rom)
                </label>
                <span className="spacer" />
                <button type="button" className="btn btn-xs" onClick={onAddKey}>
                  현재 프레임 키
                </button>
              </div>

              {/* Special mode bindings: first_person / look_at / orbit */}
              {(activeClip.mode === 'first_person' ||
                activeClip.mode === 'look_at' ||
                activeClip.mode === 'orbit') && (
                <>
                  <div className="prop-group-title">
                    {activeClip.mode === 'first_person'
                      ? '1인칭 본 부착 (First Person)'
                      : activeClip.mode === 'look_at'
                        ? '타겟 추적 바인딩 (Look At)'
                        : '궤도 회전 설정 (Orbit)'}
                  </div>
                  <div className="field-row" style={{ marginBottom: 4 }}>
                    <span className="muted" style={{ width: 52 }}>대상 액터</span>
                    <select
                      className="input-xs flex-1"
                      data-testid="cam-target-actor"
                      value={activeClip.targetActorId ?? actors[0]?.id ?? ''}
                      onChange={(e) =>
                        onUpdateClip(activeClip.id, (c) => ({ ...c, targetActorId: e.target.value || null }))
                      }
                    >
                      {actors.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field-row" style={{ marginBottom: 6 }}>
                    <span className="muted" style={{ width: 52 }}>부착 본</span>
                    <select
                      className="input-xs flex-1 mono"
                      data-testid="cam-target-bone"
                      value={activeClip.targetBone}
                      onChange={(e) => onUpdateClip(activeClip.id, (c) => ({ ...c, targetBone: e.target.value }))}
                    >
                      {!availableBones.includes(activeClip.targetBone) && (
                        <option value={activeClip.targetBone}>{activeClip.targetBone}</option>
                      )}
                      {availableBones.map((bn) => (
                        <option key={bn} value={bn}>
                          {bn}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="muted" style={{ fontSize: 10, marginBottom: 4 }}>
                    {activeClip.mode === 'first_person' ? '로컬 오프셋 (X, Y, Z)' : '시선 / 중심 오프셋 (X, Y, Z)'}
                  </div>
                  {(['X', 'Y', 'Z'] as const).map((lbl, axisIdx) => (
                    <div key={lbl} className="axis">
                      <span className={`axis-label ax-${lbl.toLowerCase()}`}>{lbl}</span>
                      <input
                        type="range"
                        min={-3}
                        max={3}
                        step={0.05}
                        value={activeClip.localOffset[axisIdx]}
                        onChange={(e) => {
                          const next: [number, number, number] = [...activeClip.localOffset];
                          next[axisIdx] = Number(e.target.value);
                          onUpdateClip(activeClip.id, (c) => ({ ...c, localOffset: next }));
                        }}
                      />
                      <input
                        type="number"
                        className="input-xs axis-num mono"
                        step={0.05}
                        value={Number(activeClip.localOffset[axisIdx].toFixed(2))}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v)) return;
                          const next: [number, number, number] = [...activeClip.localOffset];
                          next[axisIdx] = v;
                          onUpdateClip(activeClip.id, (c) => ({ ...c, localOffset: next }));
                        }}
                      />
                    </div>
                  ))}

                  {activeClip.mode === 'orbit' && (
                    <>
                      <div className="axis">
                        <span className="axis-label muted" title="반지름">R</span>
                        <input
                          type="range"
                          min={0.5}
                          max={20}
                          step={0.2}
                          value={activeClip.orbitRadius}
                          onChange={(e) =>
                            onUpdateClip(activeClip.id, (c) => ({ ...c, orbitRadius: Number(e.target.value) }))
                          }
                        />
                        <input
                          type="number"
                          className="input-xs axis-num mono"
                          step={0.2}
                          value={activeClip.orbitRadius}
                          onChange={(e) =>
                            onUpdateClip(activeClip.id, (c) => ({ ...c, orbitRadius: Math.max(0.2, Number(e.target.value)) }))
                          }
                        />
                      </div>
                      <div className="axis">
                        <span className="axis-label muted" title="속도 (°/s)">V</span>
                        <input
                          type="range"
                          min={-180}
                          max={180}
                          step={5}
                          value={activeClip.orbitSpeed}
                          onChange={(e) =>
                            onUpdateClip(activeClip.id, (c) => ({ ...c, orbitSpeed: Number(e.target.value) }))
                          }
                        />
                        <input
                          type="number"
                          className="input-xs axis-num mono"
                          step={5}
                          value={activeClip.orbitSpeed}
                          onChange={(e) =>
                            onUpdateClip(activeClip.id, (c) => ({ ...c, orbitSpeed: Number(e.target.value) }))
                          }
                        />
                      </div>
                      <div className="axis">
                        <span className="axis-label muted" title="고도 (°)">E</span>
                        <input
                          type="range"
                          min={-60}
                          max={80}
                          step={1}
                          value={activeClip.orbitElevation}
                          onChange={(e) =>
                            onUpdateClip(activeClip.id, (c) => ({ ...c, orbitElevation: Number(e.target.value) }))
                          }
                        />
                        <input
                          type="number"
                          className="input-xs axis-num mono"
                          step={1}
                          value={activeClip.orbitElevation}
                          onChange={(e) =>
                            onUpdateClip(activeClip.id, (c) => ({ ...c, orbitElevation: Number(e.target.value) }))
                          }
                        />
                      </div>
                    </>
                  )}
                </>
              )}

              {/* Camera Shake */}
              <div className="prop-group-title">카메라 쉐이크 (Procedural Shake)</div>
              <div className="field-row" style={{ marginBottom: 4 }}>
                <label className="toggle">
                  <input
                    type="checkbox"
                    data-testid="cam-shake-enabled"
                    checked={activeClip.shake.enabled}
                    onChange={(e) =>
                      onUpdateClip(activeClip.id, (c) => ({
                        ...c,
                        shake: { ...c.shake, enabled: e.target.checked },
                      }))
                    }
                  />
                  노이즈 흔들림 적용
                </label>
                <span className="spacer" />
                <label className="field-inline">
                  <span className="muted">시드</span>
                  <input
                    type="number"
                    className="input-xs mono"
                    style={{ width: 46 }}
                    value={activeClip.shake.seed}
                    onChange={(e) =>
                      onUpdateClip(activeClip.id, (c) => ({
                        ...c,
                        shake: { ...c.shake, seed: Math.round(Number(e.target.value) || 0) },
                      }))
                    }
                  />
                </label>
              </div>
              <div className="axis">
                <span className="axis-label muted" title="강도">강</span>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  disabled={!activeClip.shake.enabled}
                  value={activeClip.shake.amplitude}
                  onChange={(e) =>
                    onUpdateClip(activeClip.id, (c) => ({
                      ...c,
                      shake: { ...c.shake, amplitude: Number(e.target.value) },
                    }))
                  }
                />
                <input
                  type="number"
                  className="input-xs axis-num mono"
                  step={0.05}
                  disabled={!activeClip.shake.enabled}
                  value={Number(activeClip.shake.amplitude.toFixed(2))}
                  onChange={(e) =>
                    onUpdateClip(activeClip.id, (c) => ({
                      ...c,
                      shake: { ...c.shake, amplitude: Math.max(0, Number(e.target.value)) },
                    }))
                  }
                />
              </div>
              <div className="axis">
                <span className="axis-label muted" title="빈도 (Hz)">빈</span>
                <input
                  type="range"
                  min={0.5}
                  max={30}
                  step={0.5}
                  disabled={!activeClip.shake.enabled}
                  value={activeClip.shake.frequency}
                  onChange={(e) =>
                    onUpdateClip(activeClip.id, (c) => ({
                      ...c,
                      shake: { ...c.shake, frequency: Number(e.target.value) },
                    }))
                  }
                />
                <input
                  type="number"
                  className="input-xs axis-num mono"
                  step={0.5}
                  disabled={!activeClip.shake.enabled}
                  value={Number(activeClip.shake.frequency.toFixed(1))}
                  onChange={(e) =>
                    onUpdateClip(activeClip.id, (c) => ({
                      ...c,
                      shake: { ...c.shake, frequency: Math.max(0.5, Number(e.target.value)) },
                    }))
                  }
                />
              </div>

              {/* Interpolation curve editor for active key */}
              {activeKey && (
                <>
                  <div className="prop-group-title">키프레임 보간 커브 (@{activeKey.frame}f)</div>
                  <div className="field-row" style={{ marginBottom: 6 }}>
                    <span className="muted">방식</span>
                    <select
                      className="input-xs flex-1"
                      value={activeKey.interp}
                      onChange={(e) => onInterp({ interp: e.target.value as Interp })}
                    >
                      <option value="linear">Linear</option>
                      <option value="bezier">Bezier</option>
                    </select>
                  </div>
                  {activeKey.interp === 'bezier' && (
                    <BezierEditor handles={activeKey.bezier} onChange={(bezier) => onInterp({ bezier })} />
                  )}
                </>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* ---------------------------------------------------------- Bottom: Multi-Cut Camera Timeline */}
      <div className="slot-timeline">
        <div
          className="resize-handle resize-h resize-top-edge"
          role="separator"
          aria-orientation="horizontal"
          onPointerDown={startResize('bottom')}
        />
        <CameraTimeline
          clips={cameraClips}
          activeClip={activeClip}
          totalLength={totalLength}
          fps={fps}
          frame={frame}
          playing={playing}
          loop={loop}
          selectedKeyFrame={selectedKeyFrame}
          onSelectClip={onSelectClip}
          onUpdateClipTiming={(clipId, startFrame, duration) =>
            onUpdateClip(clipId, (c) => ({ ...c, startFrame, duration }))
          }
          onSelectKey={onSelectKey}
          onMoveKey={onMoveKey}
          onAddKey={onAddKey}
          onDeleteKey={onDeleteKey}
          onInterp={onInterp}
          onTogglePlay={onTogglePlay}
          onLoop={onLoop}
          onSeek={onSeek}
          onLength={onLength}
          onFps={onFps}
        />
      </div>
    </div>
  );
}
