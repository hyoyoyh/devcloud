import { useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { CameraClip, CameraClipMode } from '../studio/types';
import { findCameraKey } from '../timeline/camera';
import type { BezierHandles, Interp } from '../timeline/model';
import { BezierEditor } from './BezierEditor';

interface Props {
  clips: readonly CameraClip[];
  activeClip: CameraClip;
  totalLength: number;
  fps: number;
  frame: number;
  playing: boolean;
  loop: boolean;
  selectedKeyFrame: number | null;
  onSelectClip: (clipId: string) => void;
  onUpdateClipTiming: (clipId: string, startFrame: number, duration: number) => void;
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

const MODE_BADGE: Record<CameraClipMode, string> = {
  path: '경로',
  idle: '고정',
  look_at: '추적',
  first_person: '1인칭',
  orbit: '궤도',
};

const SUB_TRACKS = [
  { id: 'pos', label: '위치 (XYZ)' },
  { id: 'rot', label: '회전 (Y/P)' },
  { id: 'roll', label: 'Roll' },
  { id: 'fov', label: 'Zoom (FOV)' },
] as const;

const MIN_CLIP_DURATION = 5;

function tickStep(length: number): number {
  for (const s of [5, 10, 15, 20, 30, 60, 120]) if (length / s <= 12) return s;
  return 120;
}

/**
 * Multi-cut camera timeline:
 * - Top track: draggable/resizable CameraClip blocks (body drag moves startFrame, edge handles resize duration).
 * - Lower sub-tracks: Position, Rotation, Roll, FOV keyframes inside the selected active clip.
 */
export function CameraTimeline({
  clips,
  activeClip,
  totalLength,
  fps,
  frame,
  playing,
  loop,
  selectedKeyFrame,
  onSelectClip,
  onUpdateClipTiming,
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
  const tracksEl = useRef<HTMLDivElement>(null);
  const safeLength = Math.max(1, totalLength);
  const pct = (f: number) => `${(Math.max(0, Math.min(safeLength, f)) / safeLength) * 100}%`;

  const frameAt = (clientX: number): number => {
    const rect = tracksEl.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(ratio * safeLength);
  };

  const scrub = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    onSeek(frameAt(e.clientX));
    const onMove = (ev: PointerEvent) => onSeek(frameAt(ev.clientX));
    const onUp = () => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  const dragClip = (
    e: ReactPointerEvent<HTMLElement>,
    clip: CameraClip,
    kind: 'move' | 'left' | 'right',
  ) => {
    e.stopPropagation();
    onSelectClip(clip.id);
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const originX = e.clientX;
    const origStart = clip.startFrame;
    const origDur = clip.duration;
    const origEnd = origStart + origDur;

    const onMove = (ev: PointerEvent) => {
      const rect = tracksEl.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const deltaFrames = Math.round(((ev.clientX - originX) / rect.width) * safeLength);
      if (kind === 'move') {
        const nextStart = Math.max(0, origStart + deltaFrames);
        onUpdateClipTiming(clip.id, nextStart, origDur);
      } else if (kind === 'right') {
        const nextDur = Math.max(MIN_CLIP_DURATION, origDur + deltaFrames);
        onUpdateClipTiming(clip.id, origStart, nextDur);
      } else {
        const nextStart = Math.max(0, Math.min(origEnd - MIN_CLIP_DURATION, origStart + deltaFrames));
        const nextDur = Math.max(MIN_CLIP_DURATION, origEnd - nextStart);
        onUpdateClipTiming(clip.id, nextStart, nextDur);
      }
    };
    const onUp = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  };

  const dragKey = (e: ReactPointerEvent<HTMLButtonElement>, localFrame: number) => {
    e.stopPropagation();
    onSelectKey(localFrame);
    const btn = e.currentTarget;
    btn.setPointerCapture(e.pointerId);
    let current = localFrame;
    const onMove = (ev: PointerEvent) => {
      const globalTarget = frameAt(ev.clientX);
      const nextLocal = Math.max(0, Math.min(activeClip.duration, globalTarget - activeClip.startFrame));
      if (nextLocal !== current) {
        onMoveKey(current, nextLocal);
        current = nextLocal;
      }
    };
    const onUp = () => {
      btn.removeEventListener('pointermove', onMove);
      btn.removeEventListener('pointerup', onUp);
      btn.removeEventListener('pointercancel', onUp);
    };
    btn.addEventListener('pointermove', onMove);
    btn.addEventListener('pointerup', onUp);
    btn.addEventListener('pointercancel', onUp);
  };

  const ticks: number[] = [];
  const step = tickStep(safeLength);
  for (let f = 0; f <= safeLength; f += step) ticks.push(f);

  const activeKey = selectedKeyFrame !== null ? findCameraKey(activeClip.transformTrack, selectedKeyFrame) : undefined;
  const activeKeys = activeClip.transformTrack.keys;
  const shownFrame = Math.round(frame);

  return (
    <section className="pane pane-timeline" data-testid="camera-timeline">
      <div className="timeline-bar">
        <button
          type="button"
          className={`btn btn-xs${playing ? ' btn-primary' : ''}`}
          data-testid="cam-tl-play"
          onClick={onTogglePlay}
          title="재생 / 일시정지 (Space)"
        >
          {playing ? '❚❚' : '▶'}
        </button>
        <label className="toggle">
          <input type="checkbox" checked={loop} onChange={(e) => onLoop(e.target.checked)} />
          루프
        </label>
        <span className="tl-time mono" data-testid="cam-tl-frame">
          {shownFrame}f / {(frame / fps).toFixed(2)}s
        </span>
        <span className="topbar-sep" />
        <button
          type="button"
          className="btn btn-xs btn-primary"
          data-testid="cam-tl-add-key"
          onClick={onAddKey}
          title="현재 프레임에 활성 컷 키프레임 추가"
        >
          + 키 추가
        </button>
        <button
          type="button"
          className="btn btn-xs"
          data-testid="cam-tl-del-key"
          disabled={selectedKeyFrame === null}
          onClick={onDeleteKey}
        >
          키 삭제
        </button>
        <span className="muted mono" style={{ fontSize: 11 }}>
          활성 컷: {activeClip.name} ({activeClip.startFrame}f~{activeClip.startFrame + activeClip.duration}f)
        </span>
        <span className="spacer" />
        <label className="field-inline">
          <span className="muted">길이</span>
          <input
            type="number"
            className="input-xs mono"
            style={{ width: 54 }}
            min={10}
            max={3600}
            value={totalLength}
            onChange={(e) => onLength(Number(e.target.value))}
          />
        </label>
        <label className="field-inline">
          <span className="muted">FPS</span>
          <select className="input-xs mono" value={fps} onChange={(e) => onFps(Number(e.target.value))}>
            {[20, 24, 30, 60].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="tl-body">
        <div className="tl-tracks-scroll">
          <div className="tl-grid">
            <div className="tl-labels">
              <div className="tl-ruler-label">FRAME</div>
              <div className="tl-label tl-label-clip-row">카메라 컷</div>
              {SUB_TRACKS.map((st) => (
                <div key={st.id} className="tl-label muted">
                  {st.label}
                </div>
              ))}
            </div>

            <div className="tl-tracks" ref={tracksEl}>
              <div className="tl-ruler" onPointerDown={scrub}>
                {ticks.map((t) => (
                  <span key={t} className="tl-tick mono" style={{ left: pct(t) }}>
                    {t}
                  </span>
                ))}
              </div>

              {/* Top track: Multi-cut CameraClip blocks */}
              <div className="tl-row tl-clip-row" data-testid="cam-tl-clips-track">
                {clips.map((clip) => {
                  const isActive = clip.id === activeClip.id;
                  const leftPct = (clip.startFrame / safeLength) * 100;
                  const widthPct = Math.max(1, (clip.duration / safeLength) * 100);
                  return (
                    <div
                      key={clip.id}
                      className={`cam-clip-block mode-${clip.mode}${isActive ? ' active' : ''}`}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      data-testid={`cam-clip-block-${clip.id}`}
                      onPointerDown={(e) => dragClip(e, clip, 'move')}
                      title={`${clip.name} (${MODE_BADGE[clip.mode]}) ${clip.startFrame}f + ${clip.duration}f`}
                    >
                      <span
                        className="cam-clip-handle left"
                        data-testid={`cam-clip-handle-l-${clip.id}`}
                        onPointerDown={(e) => dragClip(e, clip, 'left')}
                      />
                      <span className="cam-clip-title truncate">
                        <span className="cam-clip-badge">{MODE_BADGE[clip.mode]}</span> {clip.name}
                      </span>
                      <span
                        className="cam-clip-handle right"
                        data-testid={`cam-clip-handle-r-${clip.id}`}
                        onPointerDown={(e) => dragClip(e, clip, 'right')}
                      />
                    </div>
                  );
                })}
              </div>

              {/* Detail sub-tracks for the selected active clip */}
              {SUB_TRACKS.map((st) => (
                <div key={st.id} className="tl-row tl-sub-row" data-testid={`cam-subtrack-${st.id}`}>
                  <div
                    className="cam-sub-range"
                    style={{
                      left: `${(activeClip.startFrame / safeLength) * 100}%`,
                      width: `${(activeClip.duration / safeLength) * 100}%`,
                    }}
                  />
                  {activeKeys.map((k) => {
                    const globalF = activeClip.startFrame + k.frame;
                    const isSelected = selectedKeyFrame === k.frame;
                    return (
                      <button
                        key={k.frame}
                        type="button"
                        className={`tl-key tl-key-camera${isSelected ? ' selected' : ''}`}
                        style={{ left: pct(globalF) }}
                        title={`${st.label} @ ${k.frame}f (전역 ${globalF}f)`}
                        onPointerDown={(e) => dragKey(e, k.frame)}
                      />
                    );
                  })}
                </div>
              ))}

              <div className="tl-playhead" style={{ left: pct(frame) }} />
            </div>
          </div>
        </div>

        <div className="tl-curve-pane">
          {activeKey ? (
            <div style={{ padding: 6 }}>
              <div className="field-row" style={{ marginBottom: 4 }}>
                <span className="muted" style={{ fontSize: 10 }}>보간 @{activeKey.frame}f</span>
                <span className="spacer" />
                <select
                  className="input-xs"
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
            </div>
          ) : (
            <div className="muted" style={{ padding: 8, fontSize: 11 }}>
              세부 트랙에서 키프레임을 선택하면 보간 커브를 편집할 수 있습니다.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
