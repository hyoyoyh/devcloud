import { memo, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { CAMERA_TRACK, findCameraKey, type CameraTrack } from '../timeline/camera';
import { findKey, MAX_LENGTH, type BezierHandles, type Interp, type Timeline as TimelineData } from '../timeline/model';
import { BezierEditor } from './BezierEditor';

/** A key on the timeline: `bone` is a bone name, or CAMERA_TRACK for a camera key. */
export interface KeyRef {
  bone: string;
  frame: number;
}

interface Props {
  timeline: TimelineData;
  camera: CameraTrack;
  frame: number;
  playing: boolean;
  loop: boolean;
  autoKey: boolean;
  bone: string;
  selectedKey: KeyRef | null;
  onTogglePlay: () => void;
  onLoop: (on: boolean) => void;
  onAutoKey: (on: boolean) => void;
  onSeek: (frame: number) => void;
  onAddKey: () => void;
  onDeleteKey: () => void;
  onSelectBone: (bone: string) => void;
  onSelectKey: (key: KeyRef | null) => void;
  onMoveKey: (key: KeyRef, to: number) => void;
  onInterp: (patch: { interp?: Interp; bezier?: BezierHandles }) => void;
  onLength: (length: number) => void;
  onFps: (fps: number) => void;
}

const pct = (frame: number, length: number) => `${(Math.max(0, Math.min(length, frame)) / length) * 100}%`;

/** Docked bottom timeline: compact transport bar, independently scrollable tracks, right keyframe easing panel. */
export function Timeline(p: Props) {
  const { timeline, frame } = p;
  const ruler = useRef<HTMLDivElement>(null);
  const keyDrag = useRef<KeyRef | null>(null);
  const live = useRef(p);
  live.current = p;

  const h = useMemo<RowHandlers>(() => {
    const frameAt = (clientX: number): number => {
      const rect = ruler.current?.getBoundingClientRect();
      if (!rect || rect.width === 0) return 0;
      return Math.round(((clientX - rect.left) / rect.width) * live.current.timeline.length);
    };
    return {
      scrub(e) {
        e.currentTarget.setPointerCapture(e.pointerId);
        live.current.onSeek(frameAt(e.clientX));
      },
      scrubMove(e) {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) live.current.onSeek(frameAt(e.clientX));
      },
      keyDown: (bone, kf) => (e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        keyDrag.current = { bone, frame: kf };
        if (bone !== CAMERA_TRACK) live.current.onSelectBone(bone);
        live.current.onSelectKey({ bone, frame: kf });
        live.current.onSeek(kf);
      },
      keyMove(e) {
        const k = keyDrag.current;
        if (!k || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const { timeline: tl, camera } = live.current;
        const to = Math.max(0, Math.min(tl.length, frameAt(e.clientX)));
        // Never drop a key on top of another one: that would silently delete it.
        if (to === k.frame || keyAt(tl, camera, k.bone, to)) return;
        live.current.onMoveKey(k, to);
        keyDrag.current = { bone: k.bone, frame: to };
      },
      keyUp() {
        keyDrag.current = null;
      },
    };
  }, []);

  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    p.onSeek(frameAt(e.clientX));
  };
  const scrubMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) p.onSeek(frameAt(e.clientX));
  };

  const keyAt = (bone: string, f: number) =>
    bone === CAMERA_TRACK ? findCameraKey(p.camera, f) : findKey(timeline, bone, f);

  const keyDown = (bone: string, kf: number) => (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    keyDrag.current = { bone, frame: kf };
    if (bone !== CAMERA_TRACK) p.onSelectBone(bone);
    p.onSelectKey({ bone, frame: kf });
    p.onSeek(kf);
  };
  const keyMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const k = keyDrag.current;
    if (!k || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const to = Math.max(0, Math.min(timeline.length, frameAt(e.clientX)));
    if (to === k.frame || keyAt(k.bone, to)) return;
    p.onMoveKey(k, to);
    keyDrag.current = { bone: k.bone, frame: to };
  };
  const keyUp = () => {
    keyDrag.current = null;
  };

  const sel = p.selectedKey ? keyAt(p.selectedKey.bone, p.selectedKey.frame) : undefined;
  const cameraSelected = p.selectedKey?.bone === CAMERA_TRACK;
  const hasKeyHere = findKey(timeline, p.bone, Math.round(frame)) !== undefined;

  return (
    <section className="pane pane-timeline" data-testid="timeline">
      <div className="timeline-bar">
        <button type="button" className="btn btn-xs" aria-label="처음으로" data-testid="tl-first" onClick={() => p.onSeek(0)}>
          ⏮
        </button>
        <button
          type="button"
          className={`btn btn-xs${p.playing ? ' btn-accent' : ''}`}
          data-testid="tl-play"
          aria-pressed={p.playing}
          onClick={p.onTogglePlay}
        >
          {p.playing ? '⏸ 정지' : '▶ 재생'}
        </button>
        <button type="button" className="btn btn-xs" aria-label="끝으로" onClick={() => p.onSeek(timeline.length)}>
          ⏭
        </button>
        <label className="toggle">
          <input type="checkbox" checked={p.loop} onChange={(e) => p.onLoop(e.target.checked)} />
          반복
        </label>
        <span className="topbar-divider" />
        <span className="tl-time mono">{(frame / timeline.fps).toFixed(2)}s</span>
        <label className="field-inline">
          <input
            className="input num-sm"
            type="number"
            data-testid="tl-frame"
            min={0}
            max={timeline.length}
            value={Math.round(frame)}
            onChange={(e) => p.onSeek(Number(e.target.value))}
          />
          <span className="muted">/</span>
          <input
            className="input num-sm"
            type="number"
            aria-label="길이(프레임)"
            data-testid="tl-length"
            min={1}
            max={MAX_LENGTH}
            value={timeline.length}
            onCommit={p.onLength}
          />
        </label>
        <label className="field-inline">
          <span className="muted">FPS</span>
          <input
            className="input num-xs"
            type="number"
            aria-label="FPS"
            data-testid="tl-fps"
            min={1}
            max={120}
            value={timeline.fps}
            onChange={(e) => p.onFps(Number(e.target.value))}
          />
        </label>
        <span className="spacer" />
        <label className="toggle">
          <input type="checkbox" data-testid="tl-autokey" checked={p.autoKey} onChange={(e) => p.onAutoKey(e.target.checked)} />
          자동 키
        </label>
        <button type="button" className="btn btn-xs" data-testid="tl-add-key" disabled={!p.bone || p.playing} onClick={p.onAddKey}>
          ◆ {hasKeyHere ? '키 갱신' : '키 추가'}
        </button>
        <button type="button" className="btn btn-xs" data-testid="tl-del-key" disabled={!sel || p.playing} onClick={p.onDeleteKey}>
          삭제
        </button>
      </div>

      <div className="tl-body">
        <div className="tl-tracks-scroll">
          <div className="tl-grid">
            <div className="tl-labels">
              <div className="tl-ruler-label">트랙</div>
              <div className="tl-label tl-camera-label">카메라</div>
              {timeline.tracks.map((t) => (
                <button
                  type="button"
                  key={t.bone}
                  className={`tl-label${p.bone === t.bone ? ' active' : ''}`}
                  onClick={() => p.onSelectBone(t.bone)}
                >
                  {t.bone}
                </button>
              ))}
            </div>
            <div className="tl-area-wrap">
              <div className="tl-area" ref={ruler}>
                <div className="tl-ruler" data-testid="tl-ruler" onPointerDown={scrub} onPointerMove={scrubMove}>
                  {ticks.map((f) => (
                    <span key={f} className="tl-tick" style={{ left: pct(f, timeline.length) }}>
                      {f}
                    </span>
                  ))}
                </div>
                <div className="tl-track tl-camera" data-testid="tl-camera" onPointerDown={scrub} onPointerMove={scrubMove}>
                  {p.camera.keys.map((k) => {
                    const isSel = cameraSelected && p.selectedKey?.frame === k.frame;
                    return (
                      <button
                        type="button"
                        key={k.frame}
                        className={`tl-key camera${isSel ? ' selected' : ''}${k.interp === 'bezier' ? ' bezier' : ''}`}
                        style={{ left: pct(k.frame, timeline.length) }}
                        data-testid={`camkey-${k.frame}`}
                        title={`카메라 @${k.frame}f`}
                        onPointerDown={keyDown(CAMERA_TRACK, k.frame)}
                        onPointerMove={keyMove}
                        onPointerUp={keyUp}
                      />
                    );
                  })}
                </div>
                {timeline.tracks.map((t) => (
                  <div
                    key={t.bone}
                    className={`tl-track${p.bone === t.bone ? ' active' : ''}`}
                    onPointerDown={scrub}
                    onPointerMove={scrubMove}
                  >
                    {t.keys.map((k) => {
                      const isSel = p.selectedKey?.bone === t.bone && p.selectedKey.frame === k.frame;
                      return (
                        <button
                          type="button"
                          key={k.frame}
                          className={`tl-key${isSel ? ' selected' : ''}${k.interp === 'bezier' ? ' bezier' : ''}`}
                          style={{ left: pct(k.frame, timeline.length) }}
                          data-testid={`key-${t.bone}-${k.frame}`}
                          title={`${t.bone} @${k.frame}f`}
                          onPointerDown={keyDown(t.bone, k.frame)}
                          onPointerMove={keyMove}
                          onPointerUp={keyUp}
                        />
                      );
                    })}
                  </div>
                ))}
                <div className="tl-playhead" data-testid="tl-playhead" style={{ left: pct(frame, timeline.length) }} />
              </div>
            </div>
          </div>
        </div>

        <div className="tl-key-panel">
          {sel && p.selectedKey ? (
            <>
              <div className="tl-key-head">
                <span className="truncate">{cameraSelected ? '카메라' : p.selectedKey.bone}</span>
                <span className="muted mono">@{sel.frame}f</span>
              </div>
              <div className="field-row">
                <label className="toggle">
                  <input
                    type="radio"
                    name="interp"
                    data-testid="interp-linear"
                    checked={sel.interp === 'linear'}
                    onChange={() => p.onInterp({ interp: 'linear' })}
                  />
                  선형
                </label>
                <label className="toggle">
                  <input
                    type="radio"
                    name="interp"
                    data-testid="interp-bezier"
                    checked={sel.interp === 'bezier'}
                    onChange={() => p.onInterp({ interp: 'bezier' })}
                  />
                  베지어
                </label>
              </div>
              {sel.interp === 'bezier' && <BezierEditor handles={sel.bezier} onChange={(bezier) => p.onInterp({ bezier })} />}
            </>
          ) : (
            <div className="muted compact-empty">키 미선택</div>
          )}
        </div>
      </div>
    </section>
  );
}
