import { useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useBridge } from '../hooks/useBridge';
import { BridgeClient } from '../net/BridgeClient';
import { emitPipAction, isTauriRuntime } from '../platform/tauri';
import { DEFAULT_URL, VideoMode, type VideoFrame } from '../protocol/packets';

const BRIDGE_URL =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('bridge') ?? DEFAULT_URL : DEFAULT_URL;

/**
 * Standalone Always-on-Top Mini PIP Overlay window (`index.html?mode=pip`).
 * Subscribes directly to the Minecraft mod's 24fps camera stream via its own dedicated
 * bridge channel (`pip`) and relays playback actions to the main MC-Studio window.
 */
export function PipOverlayApp() {
  const client = useMemo(() => new BridgeClient(BRIDGE_URL, 'pip'), []);
  const snapshot = useBridge(client);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fps, setFps] = useState(0);
  const [modeLabel, setModeLabel] = useState('WAIT');
  const [hasFrame, setHasFrame] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);

  useEffect(() => {
    client.setStreamEnabled(true);
    let decoding = false;
    let pending: VideoFrame | null = null;
    let frameCount = 0;

    const timer = setInterval(() => {
      setFps(frameCount);
      frameCount = 0;
    }, 1000);

    const drawLatest = (frame: VideoFrame) => {
      if (decoding) {
        pending = frame;
        return;
      }
      decoding = true;
      const blob = new Blob([frame.jpeg as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' });
      void createImageBitmap(blob)
        .then((bmp) => {
          const canvas = canvasRef.current;
          if (canvas) {
            if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
              canvas.width = bmp.width;
              canvas.height = bmp.height;
            }
            const ctx = canvas.getContext('2d');
            ctx?.drawImage(bmp, 0, 0);
          }
          bmp.close();
          frameCount++;
          setHasFrame(true);
          setModeLabel(frame.mode === VideoMode.WORLD ? 'WORLD' : 'MIRROR');
        })
        .catch(() => {})
        .finally(() => {
          decoding = false;
          if (pending) {
            const next = pending;
            pending = null;
            drawLatest(next);
          }
        });
    };

    const off = client.onVideoFrame(drawLatest);
    return () => {
      off();
      clearInterval(timer);
      client.setStreamEnabled(false);
    };
  }, [client]);

  const toggleAlwaysOnTop = () => {
    const next = !alwaysOnTop;
    setAlwaysOnTop(next);
    if (isTauriRuntime()) {
      void getCurrentWindow()
        .setAlwaysOnTop(next)
        .catch(() => setAlwaysOnTop(!next));
    }
  };

  const closeOverlay = () => {
    if (isTauriRuntime()) {
      void getCurrentWindow().close();
    } else {
      window.close();
    }
  };

  const connected = snapshot.state === 'open';

  return (
    <div
      data-testid="pip-overlay-app"
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: '#0b0e14',
        color: '#e2e8f0',
        border: '1px solid #262b33',
        userSelect: 'none',
        overflow: 'hidden',
      }}
    >
      {/* Draggable Titlebar */}
      <div
        data-tauri-drag-region
        style={{
          height: 26,
          padding: '0 8px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: '#11161f',
          borderBottom: '1px solid #1e2430',
          fontSize: 11,
          cursor: 'grab',
        }}
      >
        <div data-tauri-drag-region style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: connected ? '#22c55e' : '#f59e0b',
              display: 'inline-block',
            }}
          />
          <span style={{ fontWeight: 600 }}>MC-Studio PIP</span>
          <span className="tabular" style={{ color: '#94a3b8', fontSize: 10 }}>
            {connected ? `${modeLabel} · ${fps}fps` : '연결 대기'}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            type="button"
            className={alwaysOnTop ? 'btn btn-xs btn-primary' : 'btn btn-xs'}
            title={alwaysOnTop ? '항상 위 끄기 (Always on Top OFF)' : '항상 위 켜기 (Always on Top ON)'}
            data-testid="pip-toggle-aot"
            onClick={toggleAlwaysOnTop}
          >
            {alwaysOnTop ? '고정 ON' : '고정 OFF'}
          </button>
          <button
            type="button"
            className="btn btn-xs"
            title="메인 창 포커스"
            onClick={() => void emitPipAction('focus-main')}
          >
            창
          </button>
          <button
            type="button"
            className="btn btn-xs"
            title="닫기 (Ctrl+Alt+P)"
            onClick={closeOverlay}
          >
            ✕
          </button>
        </div>
      </div>

      {/* Live Camera Viewport */}
      <div
        style={{
          flex: 1,
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#05070a',
          overflow: 'hidden',
        }}
      >
        <canvas
          ref={canvasRef}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            display: hasFrame ? 'block' : 'none',
          }}
        />
        {!hasFrame && (
          <div style={{ fontSize: 11, color: '#64748b', textAlign: 'center', padding: 12 }}>
            {connected ? '가상 카메라 프레임 수신 대기 중...' : 'Minecraft 브릿지(127.0.0.1:25580) 연결 중...'}
          </div>
        )}
      </div>

      {/* Compact Playback Control Strip */}
      <div
        style={{
          height: 28,
          padding: '0 8px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: '#11161f',
          borderTop: '1px solid #1e2430',
          gap: 6,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            type="button"
            className="btn btn-xs"
            title="이전 프레임 (Ctrl+Alt+←)"
            onClick={() => void emitPipAction('step-prev')}
          >
            ◀
          </button>
          <button
            type="button"
            className="btn btn-xs btn-primary"
            title="재생 / 일시정지 (Ctrl+Alt+Space)"
            onClick={() => void emitPipAction('toggle-play')}
          >
            ▶ / ❚❚
          </button>
          <button
            type="button"
            className="btn btn-xs"
            title="다음 프레임 (Ctrl+Alt+→)"
            onClick={() => void emitPipAction('step-next')}
          >
            ▶
          </button>
        </div>
        <span style={{ fontSize: 10, color: '#64748b' }}>Ctrl+Alt+Space 재생 · P 닫기</span>
      </div>
    </div>
  );
}
