import { useEffect, useRef, useState } from 'react';
import type { BridgeClient } from '../net/BridgeClient';
import { VideoMode, type VideoFrame } from '../protocol/packets';

interface Props {
  client: BridgeClient;
  connected: boolean;
  /** Subscribed to the stream (CAMERA_STREAM); the mod renders nothing for it while this is off. */
  enabled: boolean;
  onEnabled: (on: boolean) => void;
}

const MODE_LABEL: Record<number, string> = {
  [VideoMode.WORLD]: '가상 카메라',
  [VideoMode.MIRROR]: '플레이어 시점 (가상 카메라 꺼짐)',
  [VideoMode.MIRROR_SHADER]: '플레이어 시점 미러 · Iris 셰이더 사용 중',
  [VideoMode.MIRROR_FABULOUS]: '플레이어 시점 미러 · Fabulous 그래픽',
  [VideoMode.MIRROR_FALLBACK]: '플레이어 시점 미러 · 가상 렌더 실패 (게임 로그 확인)',
};

interface Stats {
  mode: number;
  fps: number;
  kib: number;
  frames: number;
}

/**
 * Picture-in-picture of the in-game camera stream (top right of the viewport). JPEG frames are decoded off the main
 * thread with createImageBitmap; while one decodes, only the newest arriving frame is kept (latest-wins, like the mod).
 */
export function CameraPip({ client, connected, enabled, onEnabled }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    client.setStreamEnabled(enabled);
  }, [client, enabled]);
  useEffect(() => () => client.setStreamEnabled(false), [client]);

  // A lost connection must not leave the last frame up looking like a live (frozen) game view.
  useEffect(() => {
    const c = canvas.current;
    if (!connected && c) c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
  }, [connected, enabled]);

  useEffect(() => {
    if (!enabled) {
      setStats(null);
      return;
    }
    let alive = true;
    let decoding = false;
    let waiting: VideoFrame | null = null;
    let count = 0;
    let bytes = 0;
    let total = 0;
    let mode: number = VideoMode.MIRROR;

    const show = async (frame: VideoFrame) => {
      decoding = true;
      try {
        const bitmap = await createImageBitmap(new Blob([frame.jpeg as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }));
        const c = canvas.current;
        if (alive && c) c.getContext('2d')?.drawImage(bitmap, 0, 0, c.width, c.height);
        bitmap.close();
      } catch (e) {
        console.warn('[pip] bad frame', e);
      } finally {
        decoding = false;
        const next = waiting;
        waiting = null;
        if (next && alive) void show(next);
      }
    };

    const off = client.onVideoFrame((frame) => {
      count++;
      total++;
      bytes += frame.jpeg.length;
      mode = frame.mode;
      if (decoding) waiting = frame;
      else void show(frame);
    });
    const timer = setInterval(() => {
      setStats(count ? { mode, fps: count, kib: bytes / count / 1024, frames: total } : null);
      count = 0;
      bytes = 0;
    }, 1000);
    return () => {
      alive = false;
      off();
      clearInterval(timer);
    };
  }, [client, enabled]);

  if (!enabled) {
    return (
      <button type="button" className="pip-open" data-testid="pip-open" onClick={() => onEnabled(true)}>
        🎥 인게임 카메라
      </button>
    );
  }
  return (
    <div className="pip" data-testid="pip" data-frames={stats?.frames ?? 0} data-mode={stats?.mode ?? ''}>
      <div className="pip-bar">
        <span className="pip-title">{stats ? MODE_LABEL[stats.mode] ?? `mode ${stats.mode}` : '인게임 카메라'}</span>
        <button type="button" aria-label="카메라 영상 끄기" data-testid="pip-close" onClick={() => onEnabled(false)}>
          ✕
        </button>
      </div>
      <canvas ref={canvas} width={640} height={360} data-testid="pip-canvas" />
      <div className="pip-stats">
        {!connected && '모드에 연결되면 영상이 표시됩니다'}
        {connected && !stats && '영상 대기 중… (월드에 들어가 있어야 합니다)'}
        {connected && stats && `${stats.fps} fps · ${stats.kib.toFixed(0)} KiB/프레임`}
      </div>
    </div>
  );
}
