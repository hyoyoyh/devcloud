import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { AudioTrackItem } from '../../studio/types';

interface Props {
  track: AudioTrackItem;
  fps: number;
  safeLength: number;
  viewStart?: number;
  viewSpan?: number;
  onStartDrag: (e: ReactPointerEvent<HTMLDivElement>, track: AudioTrackItem) => void;
  onToggleMute: (id: string, muted: boolean) => void;
  onDelete: (id: string) => void;
}

/** #2ECC71 Waveform clip rendered in the Clips timeline and synced with Web Audio API. */
export function AudioWaveformClip({
  track,
  fps,
  safeLength,
  viewStart = 0,
  viewSpan = safeLength,
  onStartDrag,
  onToggleMute,
  onDelete,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (track.peaks.length === 0) return;
    ctx.fillStyle = track.muted ? '#6C7582' : '#2ECC71';
    const barW = w / track.peaks.length;
    for (let i = 0; i < track.peaks.length; i++) {
      const amp = Math.max(0.06, track.peaks[i]);
      const bh = amp * (h - 2);
      ctx.fillRect(i * barW, (h - bh) / 2, Math.max(1, barW - 0.5), bh);
    }
  }, [track.peaks, track.muted]);

  const span = Math.max(1, viewSpan);
  const durFrames = Math.max(4, Math.round(track.durationSec * Math.max(1, fps)));
  const leftPct = ((Math.max(0, track.startFrame) - viewStart) / span) * 100;
  const widthPct = (durFrames / span) * 100;

  return (
    <div
      className="bbs-clip-block bbs-clip-audio"
      style={{ left: `${leftPct}%`, width: `${Math.max(1.5, widthPct)}%`, opacity: track.muted ? 0.5 : 1 }}
      data-testid={`audio-clip-${track.id}`}
      onPointerDown={(e) => onStartDrag(e, track)}
    >
      <canvas
        ref={canvasRef}
        width={300}
        height={18}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
      />
      <span className="truncate flex-1" style={{ position: 'relative', zIndex: 2, fontSize: 10 }}>
        {track.name}
      </span>
      <button
        type="button"
        className="bbs-tab-close"
        style={{ position: 'relative', zIndex: 2 }}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onToggleMute(track.id, !track.muted);
        }}
      >
        {track.muted ? 'M' : 'S'}
      </button>
      <button
        type="button"
        className="bbs-tab-close"
        style={{ position: 'relative', zIndex: 2 }}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onDelete(track.id);
        }}
      >
        x
      </button>
    </div>
  );
}
