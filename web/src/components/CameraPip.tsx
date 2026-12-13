import { useRef } from 'react';
import { useVideoFrameCanvas, VIDEO_MODE_LABEL } from '../hooks/useVideoFrameCanvas';
import type { BridgeClient } from '../net/BridgeClient';

interface Props {
  client: BridgeClient;
  connected: boolean;
  /** Subscribed to the stream (CAMERA_STREAM); the mod renders nothing for it while this is off. */
  enabled: boolean;
  onEnabled: (on: boolean) => void;
  /** 'pip' (floating overlay) or 'main' (fills the central viewport when swapped). */
  displayMode?: 'pip' | 'main';
  /** Optional quick swap button inside the bar. */
  onSwap?: () => void;
}

/**
 * Picture-in-picture of the in-game camera stream (top right of the viewport). JPEG frames are decoded off the main
 * thread with createImageBitmap; while one decodes, only the newest arriving frame is kept (latest-wins, like the mod).
 */
export function CameraPip({ client, connected, enabled, onEnabled, displayMode = 'pip', onSwap }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stats = useVideoFrameCanvas(client, canvas, enabled);

  if (!enabled && displayMode === 'pip') {
    return (
      <button type="button" className="btn pip-open" data-testid="pip-open" onClick={() => onEnabled(true)}>
        PIP 카메라
      </button>
    );
  }
  return (
    <div
      className={displayMode === 'main' ? 'pip pip-main' : 'pip'}
      data-testid={displayMode === 'main' ? 'pip-main' : 'pip'}
      data-frames={stats?.frames ?? 0}
      data-mode={stats?.mode ?? ''}
    >
      <div className="pip-bar">
        <span className="pip-title">{stats ? VIDEO_MODE_LABEL[stats.mode] ?? `mode ${stats.mode}` : '인게임 카메라'}</span>
        {onSwap && (
          <button
            type="button"
            className="pip-swap-btn"
            data-testid="pip-bar-swap"
            title="메인 ↔ PIP 전환"
            onClick={onSwap}
          >
            ⇄
          </button>
        )}
        {displayMode === 'pip' && (
          <button type="button" aria-label="카메라 영상 끄기" data-testid="pip-close" onClick={() => onEnabled(false)}>
            ✕
          </button>
        )}
      </div>
      <div className="pip-canvas-wrap">
        <canvas ref={canvas} width={640} height={360} data-testid="pip-canvas" />
      </div>
      <div className="pip-stats">
        {!connected && '미연결'}
        {connected && !enabled && '스트림 꺼짐'}
        {connected && enabled && !stats && '대기 중…'}
        {connected && enabled && stats && `${stats.fps} fps · ${stats.kib.toFixed(0)} KiB`}
      </div>
    </div>
  );
}
