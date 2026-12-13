import type { CameraPose } from '../protocol/packets';
import type { CameraTrack } from '../timeline/camera';

interface Props {
  track: CameraTrack;
  enabled: boolean;
  connected: boolean;
  pose: CameraPose | null;
  lastSnapshot: { frame: number; pose: CameraPose } | null;
  onEnabled: (on: boolean) => void;
  onSmooth: (on: boolean) => void;
  onClear: () => void;
}

const fmt = (p: CameraPose) =>
  `${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)} | Y ${p.yaw.toFixed(0)}° P ${p.pitch.toFixed(0)}° | FOV ${p.fov.toFixed(0)}°`;

/** Compact camera track controls (rendered inside the right inspector tab). */
export function CameraPanel({ track, enabled, connected, pose, lastSnapshot, onEnabled, onSmooth, onClear }: Props) {
  return (
    <div className="pane-body compact-stack" data-testid="camera-panel">
      <div className="field-row">
        <label className="toggle">
          <input
            type="checkbox"
            data-testid="camera-enabled"
            checked={enabled}
            disabled={!connected || track.keys.length === 0}
            onChange={(e) => onEnabled(e.target.checked)}
          />
          가상 카메라
        </label>
        <label className="toggle">
          <input type="checkbox" data-testid="camera-smooth" checked={track.smooth} onChange={(e) => onSmooth(e.target.checked)} />
          베지어
        </label>
        <span className="spacer" />
        <button type="button" className="btn btn-xs" disabled={track.keys.length === 0} onClick={onClear}>
          초기화
        </button>
      </div>
      <div className="compact-msg muted mono" data-testid="camera-info">
        키 {track.keys.length}개 · <kbd>F9</kbd> 스냅샷
        {pose && (
          <>
            <br />
            {fmt(pose)}
          </>
        )}
        {lastSnapshot && (
          <>
            <br />
            F9 @{lastSnapshot.frame}f
          </>
        )}
      </div>
    </div>
  );
}
