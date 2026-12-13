import { lazy, Suspense, type CSSProperties, type RefObject } from 'react';
import type { LoadedFile } from '../bbmodel/loadFile';
import { CameraPip } from '../components/CameraPip';
import { IK_CHAIN_MAX, IK_CHAIN_MIN } from '../components/IkPanel';
import { InspectorRight } from '../components/InspectorRight';
import { SidebarLeft } from '../components/SidebarLeft';
import { Timeline, type KeyRef } from '../components/Timeline';
import type { CameraOverlayState } from '../components/cameraOverlay';
import { useFileDrop } from '../hooks/useFileDrop';
import { usePaneResize } from '../hooks/usePaneResize';
import type { PoseMap } from '../hooks/usePoseLoop';
import type { BridgeClient } from '../net/BridgeClient';
import type { CameraPose, ModelStatus, Target } from '../protocol/packets';
import type { CameraTrack } from '../timeline/camera';
import type { BezierHandles, Interp, Timeline as TimelineData } from '../timeline/model';

// Three.js is ~700 kB: load it only when the viewport is first shown.
const ModelViewer = lazy(() => import('../components/ModelViewer').then((m) => ({ default: m.ModelViewer })));

export interface ModelEditorWorkspaceProps {
  client: BridgeClient;
  connected: boolean;
  target: Target;
  file: LoadedFile | null;
  fileError: string | null;
  uploadStatus: ModelStatus | null;
  pose: PoseMap;
  poseRef: RefObject<PoseMap>;
  bone: string;
  sineMode: boolean;
  playing: boolean;
  loop: boolean;
  frame: number;
  autoKey: boolean;
  generating: boolean;
  gizmoMode: 'rotate' | 'translate';
  ikOn: boolean;
  ikRotated: number;
  ikMaxRotated: number;
  ikNames: string[];
  ikActive: boolean;
  timeline: TimelineData;
  camera: CameraTrack;
  cameraEnabled: boolean;
  cameraPose: CameraPose | null;
  cameraOverlayRef: RefObject<CameraOverlayState>;
  pipEnabled: boolean;
  lastSnapshot: { frame: number; pose: CameraPose } | null;
  selectedKey: KeyRef | null;
  onTarget: (t: Target) => void;
  onFile: (f: File) => void;
  onDropFile: (f: File) => void;
  onApplyUploaded: () => void;
  onApplyModelId: (id: string) => void;
  onSelectBone: (bone: string) => void;
  onSliderPose: (pose: PoseMap) => void;
  onSineMode: (on: boolean) => void;
  onReset: () => void;
  onGizmoMode: (mode: 'rotate' | 'translate') => void;
  onGizmoRotate: (bone: string, rx: number, ry: number, rz: number) => void;
  onGizmoTranslate: (bone: string, px: number, py: number, pz: number) => void;
  onIkOn: (on: boolean) => void;
  onIkRotated: (n: number) => void;
  onIkSolve: (rotations: Record<string, [number, number, number]>) => void;
  onCameraEnabled: (on: boolean) => void;
  onCameraSmooth: (on: boolean) => void;
  onCameraClear: () => void;
  onPipEnabled: (on: boolean) => void;
  onTogglePlay: () => void;
  onLoop: (on: boolean) => void;
  onAutoKey: (on: boolean) => void;
  onSeek: (frame: number) => void;
  onAddKey: () => void;
  onDeleteKey: () => void;
  onSelectKey: (key: KeyRef | null) => void;
  onMoveKey: (key: KeyRef, to: number) => void;
  onInterp: (patch: { interp?: Interp; bezier?: BezierHandles }) => void;
  onLength: (length: number) => void;
  onFps: (fps: number) => void;
}

/** Workspace 1: Model & Pose Editor (existing full feature set migrated cleanly). */
export function ModelEditorWorkspace(p: ModelEditorWorkspaceProps) {
  const { sizes, startResize } = usePaneResize();
  const viewportDrop = useFileDrop(p.onDropFile);

  const gridStyle = {
    '--left-w': `${sizes.left}px`,
    '--right-w': `${sizes.right}px`,
    '--bottom-h': `${sizes.bottom}px`,
  } as CSSProperties;

  return (
    <div className="ws-dock ws-model" style={gridStyle} data-testid="workspace-model">
      <div className="slot-left">
        <SidebarLeft
          target={p.target}
          file={p.file}
          fileError={p.fileError}
          uploadStatus={p.uploadStatus}
          connected={p.connected}
          pose={p.pose}
          bone={p.bone}
          onTarget={p.onTarget}
          onFile={p.onFile}
          onApplyUploaded={p.onApplyUploaded}
          onApplyModelId={p.onApplyModelId}
          onSelectBone={p.onSelectBone}
        />
        <div
          className="resize-handle resize-v resize-right-edge"
          role="separator"
          aria-orientation="vertical"
          aria-label="좌측 사이드바 크기 조절"
          onPointerDown={startResize('left')}
        />
      </div>

      <section className={`slot-viewport${viewportDrop.dragging ? ' dragging' : ''}`} {...viewportDrop.handlers}>
        <Suspense fallback={<p className="viewer-msg">뷰어 로딩 중…</p>}>
          <ModelViewer
            model={p.file?.model ?? null}
            camera={p.cameraOverlayRef}
            pose={p.poseRef}
            selectedBone={p.file ? p.bone : null}
            gizmoEnabled={p.connected && !p.generating}
            gizmoMode={p.gizmoMode}
            ikChain={p.ikActive ? p.ikNames : null}
            onIkSolve={p.onIkSolve}
            onPick={p.onSelectBone}
            onRotate={p.onGizmoRotate}
            onTranslate={p.onGizmoTranslate}
          />
        </Suspense>

        <div className="gizmo-toolbar" role="toolbar" aria-label="기즈모 모드">
          <button
            type="button"
            className={`btn btn-xs${!p.ikOn && p.gizmoMode === 'rotate' ? ' btn-accent' : ''}`}
            data-testid="mode-rotate"
            onClick={() => {
              p.onIkOn(false);
              p.onGizmoMode('rotate');
            }}
          >
            회전
          </button>
          <button
            type="button"
            className={`btn btn-xs${!p.ikOn && p.gizmoMode === 'translate' ? ' btn-accent' : ''}`}
            data-testid="mode-translate"
            onClick={() => {
              p.onIkOn(false);
              p.onGizmoMode('translate');
            }}
          >
            이동
          </button>
          <button
            type="button"
            className={`btn btn-xs${p.ikOn ? ' btn-accent' : ''}`}
            data-testid="mode-ik"
            disabled={!p.file}
            onClick={() => p.onIkOn(!p.ikOn)}
          >
            IK
          </button>
        </div>

        <CameraPip client={p.client} connected={p.connected} enabled={p.pipEnabled} onEnabled={p.onPipEnabled} />
      </section>

      <div className="slot-right">
        <div
          className="resize-handle resize-v resize-left-edge"
          role="separator"
          aria-orientation="vertical"
          aria-label="우측 인스펙터 크기 조절"
          onPointerDown={startResize('right')}
        />
        <InspectorRight
          pose={p.pose}
          bone={p.bone}
          sineMode={p.sineMode}
          playing={p.playing}
          connected={p.connected}
          onPose={p.onSliderPose}
          onSineMode={p.onSineMode}
          onReset={p.onReset}
          ikEnabled={p.ikOn}
          hasModel={!!p.file}
          ikRotated={p.ikRotated}
          ikMaxRotated={p.ikMaxRotated}
          ikChain={p.ikNames}
          onIkEnabled={p.onIkOn}
          onIkRotated={(n) => p.onIkRotated(Math.max(IK_CHAIN_MIN, Math.min(IK_CHAIN_MAX, n)))}
          cameraTrack={p.camera}
          cameraEnabled={p.cameraEnabled}
          cameraPose={p.cameraPose}
          lastSnapshot={p.lastSnapshot}
          onCameraEnabled={p.onCameraEnabled}
          onCameraSmooth={p.onCameraSmooth}
          onCameraClear={p.onCameraClear}
        />
      </div>

      <div className="slot-timeline">
        <div
          className="resize-handle resize-h resize-top-edge"
          role="separator"
          aria-orientation="horizontal"
          aria-label="타임라인 높이 조절"
          onPointerDown={startResize('bottom')}
        />
        <Timeline
          timeline={p.timeline}
          camera={p.camera}
          frame={p.frame}
          playing={p.playing}
          loop={p.loop}
          autoKey={p.autoKey}
          bone={p.bone}
          selectedKey={p.selectedKey}
          onTogglePlay={p.onTogglePlay}
          onLoop={p.onLoop}
          onAutoKey={p.onAutoKey}
          onSeek={p.onSeek}
          onAddKey={p.onAddKey}
          onDeleteKey={p.onDeleteKey}
          onSelectBone={p.onSelectBone}
          onSelectKey={p.onSelectKey}
          onMoveKey={p.onMoveKey}
          onInterp={p.onInterp}
          onLength={p.onLength}
          onFps={p.onFps}
        />
      </div>
    </div>
  );
}
