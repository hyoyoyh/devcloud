import { useRef } from 'react';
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

/** Frame-based timeline: transport, scrubbing, per-bone keyframe tracks and the interpolation of the selected key. */
export function Timeline(p: Props) {
  const { timeline, frame } = p;
  const ruler = useRef<HTMLDivElement>(null);
  const keyDrag = useRef<KeyRef | null>(null);

  const frameAt = (clientX: number): number => {
    const rect = ruler.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return Math.round(((clientX - rect.left) / rect.width) * timeline.length);
  };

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
    // Never drop a key on top of another one: that would silently delete it.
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
  const ticks: number[] = [];
  const step = timeline.length > 600 ? 100 : timeline.length > 240 ? 30 : timeline.length > 60 ? 10 : 5;
  for (let f = 0; f <= timeline.length; f += step) ticks.push(f);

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
          <input
            className="num"
            type="number"
            data-testid="tl-frame"
            min={0}
            max={timeline.length}
            value={Math.round(frame)}
            onChange={(e) => p.onSeek(Number(e.target.value))}
          />{' '}
          /{' '}
          <input
            className="num"
            type="number"
            aria-label="길이(프레임)"
            data-testid="tl-length"
            min={1}
            max={MAX_LENGTH}
            value={timeline.length}
            onChange={(e) => p.onLength(Number(e.target.value))}
          />
        </label>
        <label>
          FPS{' '}
          <input
            className="num"
            type="number"
            aria-label="FPS"
            data-testid="tl-fps"
            min={1}
            max={120}
            value={timeline.fps}
            onChange={(e) => p.onFps(Number(e.target.value))}
          />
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
                    title={`카메라 · 프레임 ${k.frame} · FOV ${k.pose.fov.toFixed(0)}° · ${k.interp === 'bezier' ? '베지어' : '선형'}`}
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
                      title={`${t.bone} · 프레임 ${k.frame} · ${k.interp === 'bezier' ? '베지어' : '선형'}`}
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
