import type { CameraPose } from '../protocol/packets';
import type { CameraTrack } from '../timeline/camera';

interface Props {
  track: CameraTrack;
  /** The camera track drives the in-game virtual camera (SET_VIRTUAL_CAMERA); off = the stream mirrors the player. */
  enabled: boolean;
  connected: boolean;
  /** Camera sampled at the playhead. */
  pose: CameraPose | null;
  /** Latest F9 snapshot and the frame it was keyed at. */
  lastSnapshot: { frame: number; pose: CameraPose } | null;
  onEnabled: (on: boolean) => void;
  onSmooth: (on: boolean) => void;
  onClear: () => void;
}

const fmt = (p: CameraPose) =>
  `${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)} · yaw ${p.yaw.toFixed(1)}° pitch ${p.pitch.toFixed(1)}°` +
  `${p.roll ? ` roll ${p.roll.toFixed(1)}°` : ''} · FOV ${p.fov.toFixed(0)}°`;

/** Camera track settings. Keys come from F9 in game; they are edited (move, timing, delete) on the timeline. */
export function CameraPanel({ track, enabled, connected, pose, lastSnapshot, onEnabled, onSmooth, onClear }: Props) {
  return (
    <section className="card" data-testid="camera-panel">
      <h2>카메라 트랙</h2>
      <p className="muted small camera-hint">
        게임에서 <kbd>F9</kbd>를 누르면 현재 시점(위치·회전·FOV)이 타임라인 플레이헤드 프레임에 카메라 키로 들어갑니다.
      </p>
      <div className="row">
        <label className="toggle" title="켜면 게임 안 가상 카메라가 이 트랙을 따라 움직이고, PIP에 그 화면이 나옵니다">
          <input
            type="checkbox"
            data-testid="camera-enabled"
            checked={enabled}
            disabled={!connected || track.keys.length === 0}
            onChange={(e) => onEnabled(e.target.checked)}
          />
          가상 카메라 사용
        </label>
        <label className="toggle" title="키 위치를 지나는 베지어 곡선 / 직선">
          <input type="checkbox" data-testid="camera-smooth" checked={track.smooth} onChange={(e) => onSmooth(e.target.checked)} />
          부드러운 경로
        </label>
        <button type="button" disabled={track.keys.length === 0} onClick={onClear}>
          모두 삭제
        </button>
      </div>
      <p className="muted small" data-testid="camera-info">
        키 {track.keys.length}개{pose ? <> · 현재 {fmt(pose)}</> : ' · F9로 첫 키를 만드세요'}
        {lastSnapshot && (
          <>
            <br />
            마지막 F9: 프레임 {lastSnapshot.frame} · {fmt(lastSnapshot.pose)}
          </>
        )}
      </p>
    </section>
  );
}
