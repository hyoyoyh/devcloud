import { useState } from 'react';
import type { PoseMap } from '../hooks/usePoseLoop';
import type { CameraPose } from '../protocol/packets';
import type { CameraTrack } from '../timeline/camera';
import { CameraPanel } from './CameraPanel';
import { IkPanel } from './IkPanel';
import { PoseEditor } from './PoseEditor';

interface Props {
  pose: PoseMap;
  bone: string;
  sineMode: boolean;
  playing: boolean;
  connected: boolean;
  onPose: (p: PoseMap) => void;
  onSineMode: (on: boolean) => void;
  onReset: () => void;
  // IK
  ikEnabled: boolean;
  hasModel: boolean;
  ikRotated: number;
  ikMaxRotated: number;
  ikChain: string[];
  onIkEnabled: (on: boolean) => void;
  onIkRotated: (n: number) => void;
  // Camera
  cameraTrack: CameraTrack;
  cameraEnabled: boolean;
  cameraPose: CameraPose | null;
  lastSnapshot: { frame: number; pose: CameraPose } | null;
  onCameraEnabled: (on: boolean) => void;
  onCameraSmooth: (on: boolean) => void;
  onCameraClear: () => void;
}

/** Right docking inspector: compact bone transform on top, tabbed IK / Camera track on bottom. */
export function InspectorRight(p: Props) {
  const [tab, setTab] = useState<'ik' | 'camera'>('ik');

  return (
    <aside className="pane pane-right">
      <div className="pane-scroll">
        <PoseEditor
          pose={p.pose}
          bone={p.bone}
          sineMode={p.sineMode}
          playing={p.playing}
          disabled={!p.connected}
          onPose={p.onPose}
          onSineMode={p.onSineMode}
          onReset={p.onReset}
        />

        <div className="pane-section">
          <div className="pane-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'ik'}
              className={`pane-tab${tab === 'ik' ? ' active' : ''}`}
              onClick={() => setTab('ik')}
            >
              IK 설정{p.ikEnabled ? ' ●' : ''}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'camera'}
              className={`pane-tab${tab === 'camera' ? ' active' : ''}`}
              onClick={() => setTab('camera')}
            >
              카메라 트랙{p.cameraTrack.keys.length > 0 ? ` (${p.cameraTrack.keys.length})` : ''}
            </button>
          </div>
          {tab === 'ik' ? (
            <IkPanel
              enabled={p.ikEnabled}
              hasModel={p.hasModel}
              rotated={p.ikRotated}
              maxRotated={p.ikMaxRotated}
              chain={p.ikChain}
              onEnabled={p.onIkEnabled}
              onRotated={p.onIkRotated}
            />
          ) : (
            <CameraPanel
              track={p.cameraTrack}
              enabled={p.cameraEnabled}
              connected={p.connected}
              pose={p.cameraPose}
              lastSnapshot={p.lastSnapshot}
              onEnabled={p.onCameraEnabled}
              onSmooth={p.onCameraSmooth}
              onClear={p.onCameraClear}
            />
          )}
        </div>
      </div>
    </aside>
  );
}
