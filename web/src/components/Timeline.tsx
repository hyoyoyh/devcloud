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
  /** Shown as its own row above the bone tracks (keys come from F9 in game). */
  camera: CameraTrack;
  /** Playhead; fractional while playing. */
  frame: number;
  playing: boolean;
  loop: boolean;
  autoKey: boolean;
  /** Bone chosen in the outliner / viewport: "add key" and the track highlight follow it. */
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

const keyAt = (timeline: TimelineData, camera: CameraTrack, bone: string, f: number) =>
  bone === CAMERA_TRACK ? findCameraKey(camera, f) : findKey(timeline, bone, f);

/**
 * Number input that keeps what is being typed while it has focus. Every complete number is applied right away (so the
 * spinner arrows work), but an empty or half-typed field never is: clearing "120" to type "240" must not set the
 * length to 1 (Number('') is 0) or snap the field to the clamped value under the cursor. Blur shows the real value.
 */
function NumberField({ value, min, max, onCommit, label, testId }: {
  value: number;
  min: number;
  max: number;
  onCommit: (n: number) => void;
  label?: string;
  testId?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      className="num"
      type="number"
      aria-label={label}
      data-testid={testId}
      min={min}
      max={max}
      value={draft ?? String(value)}
      onChange={(e) => {
        const text = e.target.value;
        setDraft(text);
        const n = Number(text);
        if (text.trim() !== '' && Number.isFinite(n)) onCommit(n);
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === 'Escape') setDraft(null);
      }}
    />
  );
}

interface RowHandlers {
  scrub(e: ReactPointerEvent<HTMLDivElement>): void;
  scrubMove(e: ReactPointerEvent<HTMLDivElement>): void;
  keyDown(bone: string, frame: number): (e: ReactPointerEvent<HTMLButtonElement>) => void;
  keyMove(e: ReactPointerEvent<HTMLButtonElement>): void;
  keyUp(): void;
}

interface RowsProps {
  timeline: TimelineData;
  camera: CameraTrack;
  bone: string;
  selectedKey: KeyRef | null;
  /** Stable for the component's lifetime (reads the latest props through a ref). */
  h: RowHandlers;
}

/**
 * Ruler, camera row and bone rows. Memoized: during playback the parent re-renders at 60 Hz (and at 10 Hz from STATUS)
 * but only the playhead moves, so the key buttons of a large rig are not rebuilt every frame.
 */
const TrackRows = memo(function TrackRows({ timeline, camera, bone, selectedKey, h }: RowsProps) {
  const ticks: number[] = [];
  const step = timeline.length > 600 ? 100 : timeline.length > 240 ? 30 : timeline.length > 60 ? 10 : 5;
  for (let f = 0; f <= timeline.length; f += step) ticks.push(f);
  const cameraSelected = selectedKey?.bone === CAMERA_TRACK;
  return (
    <>
      <div className="tl-ruler" data-testid="tl-ruler" onPointerDown={h.scrub} onPointerMove={h.scrubMove}>
        {ticks.map((f) => (
          <span key={f} className="tl-tick" style={{ left: pct(f, timeline.length) }}>
            {f}
          </span>
        ))}
      </div>
      <div className="tl-track tl-camera" data-testid="tl-camera" onPointerDown={h.scrub} onPointerMove={h.scrubMove}>
        {camera.keys.map((k) => {
          const isSel = cameraSelected && selectedKey?.frame === k.frame;
          return (
            <button
              type="button"
              key={k.frame}
              className={`tl-key camera${isSel ? ' selected' : ''}${k.interp === 'bezier' ? ' bezier' : ''}`}
              style={{ left: pct(k.frame, timeline.length) }}
              data-testid={`camkey-${k.frame}`}
              title={`카메라 · 프레임 ${k.frame} · FOV ${k.pose.fov.toFixed(0)}° · ${k.interp === 'bezier' ? '베지어' : '선형'}`}
              onPointerDown={h.keyDown(CAMERA_TRACK, k.frame)}
              onPointerMove={h.keyMove}
              onPointerUp={h.keyUp}
            />
          );
        })}
      </div>
      {timeline.tracks.map((t) => (
        <div
          key={t.bone}
          className={`tl-track${bone === t.bone ? ' active' : ''}`}
          onPointerDown={h.scrub}
          onPointerMove={h.scrubMove}
        >
          {t.keys.map((k) => {
            const isSel = selectedKey?.bone === t.bone && selectedKey.frame === k.frame;
            return (
              <button
                type="button"
                key={k.frame}
                className={`tl-key${isSel ? ' selected' : ''}${k.interp === 'bezier' ? ' bezier' : ''}`}
                style={{ left: pct(k.frame, timeline.length) }}
                data-testid={`key-${t.bone}-${k.frame}`}
                title={`${t.bone} · 프레임 ${k.frame} · ${k.interp === 'bezier' ? '베지어' : '선형'}`}
                onPointerDown={h.keyDown(t.bone, k.frame)}
                onPointerMove={h.keyMove}
                onPointerUp={h.keyUp}
              />
            );
          })}
        </div>
      ))}
    </>
  );
});

/** Frame-based timeline: transport, scrubbing, per-bone keyframe tracks and the interpolation of the selected key. */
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

  const sel = p.selectedKey ? keyAt(timeline, p.camera, p.selectedKey.bone, p.selectedKey.frame) : undefined;
  const cameraSelected = p.selectedKey?.bone === CAMERA_TRACK;
  const hasKeyHere = findKey(timeline, p.bone, Math.round(frame)) !== undefined;

  return (
    <section className="card timeline" data-testid="timeline">
      <h2>타임라인</h2>
      <div className="row timeline-bar">
        <button type="button" aria-label="처음으로" data-testid="tl-first" onClick={() => p.onSeek(0)}>
          ⏮
        </button>
        <button type="button" data-testid="tl-play" aria-pressed={p.playing} onClick={p.onTogglePlay}>
          {p.playing ? '⏸ 일시정지' : '▶ 재생'}
        </button>
        <button type="button" aria-label="끝으로" onClick={() => p.onSeek(timeline.length)}>
          ⏭
        </button>
        <label className="toggle">
          <input type="checkbox" checked={p.loop} onChange={(e) => p.onLoop(e.target.checked)} />
          반복
        </label>
        <label>
          프레임{' '}
          <NumberField testId="tl-frame" min={0} max={timeline.length} value={Math.round(frame)} onCommit={p.onSeek} />{' '}
          /{' '}
          <NumberField
            label="길이(프레임)"
            testId="tl-length"
            min={1}
            max={MAX_LENGTH}
            value={timeline.length}
            onCommit={p.onLength}
          />
        </label>
        <label>
          FPS{' '}
          <NumberField label="FPS" testId="tl-fps" min={1} max={120} value={timeline.fps} onCommit={p.onFps} />
        </label>
        <span className="tl-sep" />
        <label className="toggle" title="슬라이더·기즈모로 본을 움직이면 현재 프레임에 키를 자동으로 만듭니다">
          <input type="checkbox" data-testid="tl-autokey" checked={p.autoKey} onChange={(e) => p.onAutoKey(e.target.checked)} />
          자동 키
        </label>
        <button type="button" data-testid="tl-add-key" disabled={!p.bone || p.playing} onClick={p.onAddKey}>
          ◆ 키 추가{hasKeyHere ? ' (갱신)' : ''}
        </button>
        <button type="button" data-testid="tl-del-key" disabled={!sel || p.playing} onClick={p.onDeleteKey}>
          키 삭제
        </button>
      </div>

      <div className="tl-body">
        <div className="tl-labels">
          <div className="tl-ruler-label">{(frame / timeline.fps).toFixed(2)}s</div>
          <div className="tl-label tl-camera-label" title="게임에서 F9를 누르면 플레이헤드 프레임에 카메라 키가 들어갑니다">
            🎥 카메라
          </div>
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
        <div className="tl-scroll">
          <div className="tl-area" ref={ruler}>
            <TrackRows timeline={timeline} camera={p.camera} bone={p.bone} selectedKey={p.selectedKey} h={h} />
            <div className="tl-playhead" data-testid="tl-playhead" style={{ left: pct(frame, timeline.length) }} />
          </div>
          {timeline.tracks.length === 0 && (
            <p className="muted small tl-empty">
              본을 움직이거나 “◆ 키 추가”를 누르면 트랙이 만들어집니다. 눈금자를 드래그해 프레임을 이동하세요.
            </p>
          )}
        </div>

        <div className="tl-key-panel">
          {sel && p.selectedKey ? (
            <>
              <h3 className="bone-title">
                {cameraSelected ? '🎥 카메라' : p.selectedKey.bone} · 프레임 {sel.frame}
              </h3>
              <div className="row">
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
              {sel.interp === 'bezier' ? (
                <BezierEditor handles={sel.bezier} onChange={(bezier) => p.onInterp({ bezier })} />
              ) : (
                <p className="muted small">
                  이 키에서 다음 키까지 일정한 속도로 움직입니다.{cameraSelected && ' 이동 경로 모양은 카메라 패널의 “부드러운 경로”로 정합니다.'}
                </p>
              )}
            </>
          ) : (
            <p className="muted small">키를 선택하면 다음 키까지의 보간 방식을 고를 수 있습니다.</p>
          )}
        </div>
      </div>
    </section>
  );
}
