import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { audioEngine } from '../../audio/audioEngine';
import type { Bone, CameraPose } from '../../protocol/packets';
import type {
  Actor,
  AudioTrackItem,
  BbsTrackChannel,
  CameraClip,
  EditorMode,
  GraphKeyMeta,
  SelectedKeyframeRef,
  TimelineClip,
  TimelineClipType,
} from '../../studio/types';
import type { Timeline as TimelineData } from '../../timeline/model';
import { IconTooltip } from '../ui/IconTooltip';
import { IconClips, IconDopeSheet, IconGraph, IconPlus, IconTrash } from '../ui/Icons';
import { ClipsView } from './ClipsView';
import { DopeSheetView } from './DopeSheetView';
import { GraphView } from './GraphView';
import { KEYFRAME_INTERP_PRESETS, type KeyframeInterpPreset } from './timelineOps';

export type TimelineViewTab = 'dope' | 'clips';

const MAX_TIMELINE_ZOOM = 20;
const MIN_VISIBLE_FRAMES = 8;

interface Props {
  editorMode: EditorMode;
  activeActor: Actor;
  timeline: TimelineData;
  cameraClips: readonly CameraClip[];
  activeClip: CameraClip;
  timelineClips: readonly TimelineClip[];
  audioTracks: readonly AudioTrackItem[];
  graphMeta: Record<string, GraphKeyMeta>;
  selectedBone: string;
  selectedKey?: SelectedKeyframeRef | null;
  frame: number;
  totalLength: number;
  playing: boolean;
  loop: boolean;
  onTogglePlay: () => void;
  onLoop: (on: boolean) => void;
  onSeek: (frame: number) => void;
  onLength: (frames: number) => void;
  onFps: (fps: number) => void;
  onAddKey: () => void;
  onDeleteKey: () => void;
  onSelectBone: (bone: string) => void;
  onSelectKey: (ref: SelectedKeyframeRef) => void;
  onMoveBoneKey: (bone: string, fromFrame: number, toFrame: number) => void;
  onMoveBbsKey: (channel: BbsTrackChannel, fromFrame: number, toFrame: number) => void;
  onDeleteBbsKey: (channel: BbsTrackChannel, frame: number) => void;
  selectedTimelineClipId?: string | null;
  onSelectTimelineClip?: (id: string | null) => void;
  onSelectCameraClip: (clipId: string) => void;
  onUpdateCameraClipTiming: (clipId: string, startFrame: number, duration: number) => void;
  onSplitCameraClip?: (clipId: string, splitFrame: number) => void;
  onDuplicateCameraClip?: (clipId: string) => void;
  onMoveCameraKey: (fromLocal: number, toLocal: number) => void;
  onUpdateCameraKeyValue: (localFrame: number, field: keyof CameraPose, value: number) => void;
  onUpdateBoneKeyValue: (bone: string, frame: number, field: keyof Bone, value: number) => void;
  onAddTimelineClip: (type: TimelineClipType, layer: number, startFrame: number) => void;
  onUpdateTimelineClip: (id: string, patch: Partial<TimelineClip>) => void;
  onBatchUpdateTimelineClips?: (updates: Array<{ id: string; patch: Partial<TimelineClip> }>) => void;
  onDeleteTimelineClip: (id: string) => void;
  onDeleteTimelineClips?: (ids: string[]) => void;
  onSplitTimelineClip?: (id: string, splitFrame: number) => void;
  onDuplicateTimelineClips?: (ids: string[], offsetFrames?: number, offsetLayer?: number) => void;
  onDeleteKeyRefs?: (refs: SelectedKeyframeRef[]) => void;
  onApplyInterpPreset?: (refs: SelectedKeyframeRef[], preset: KeyframeInterpPreset) => void;
  onAddAudioTrack: (track: AudioTrackItem) => void;
  onUpdateAudioTrack: (id: string, patch: Partial<AudioTrackItem>) => void;
  onDeleteAudioTrack: (id: string) => void;
  onUpdateGraphMeta: (key: string, meta: GraphKeyMeta) => void;
}

function tickStep(visibleSpan: number): number {
  for (const s of [1, 2, 5, 10, 15, 20, 30, 60, 120, 240]) {
    if (visibleSpan / s <= 14) return s;
  }
  return 240;
}

/**
 * Unified Bottom Timeline (default 240px):
 * - Top-left [Dope sheet] and [Clips] tabs; top-right Zoom controls, [+Key] [-Key] [Graph]
 * - Premiere-style navigation: Alt/Ctrl+Wheel zoom at cursor, Shift+Wheel & Middle-drag pan
 * - Zebra 2-tone rows, #0084FF vertical playhead, bottom-left `0/281` frame badge
 * - Synchronized Web Audio playback for dropped .mp3/.wav clips
 */
export function StudioTimeline({
  editorMode,
  activeActor,
  timeline,
  cameraClips,
  activeClip,
  timelineClips,
  audioTracks,
  graphMeta,
  selectedBone,
  selectedKey,
  frame,
  totalLength,
  playing,
  onSeek,
  onAddKey,
  onDeleteKey,
  onSelectBone,
  onSelectKey,
  onMoveBoneKey,
  onMoveBbsKey,
  onDeleteBbsKey,
  selectedTimelineClipId,
  onSelectTimelineClip,
  onSelectCameraClip,
  onUpdateCameraClipTiming,
  onSplitCameraClip,
  onDuplicateCameraClip,
  onMoveCameraKey,
  onUpdateCameraKeyValue,
  onUpdateBoneKeyValue,
  onAddTimelineClip,
  onUpdateTimelineClip,
  onBatchUpdateTimelineClips,
  onDeleteTimelineClip,
  onDeleteTimelineClips,
  onSplitTimelineClip,
  onDuplicateTimelineClips,
  onDeleteKeyRefs,
  onApplyInterpPreset,
  onAddAudioTrack,
  onUpdateAudioTrack,
  onDeleteAudioTrack,
  onUpdateGraphMeta,
}: Props) {
  const [viewTab, setViewTab] = useState<TimelineViewTab>('clips');
  const [graphOpen, setGraphOpen] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [viewStart, setViewStart] = useState(0);
  const [isPanning, setIsPanning] = useState(false);

  const sectionRef = useRef<HTMLElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  const scrollTrackRef = useRef<HTMLDivElement>(null);

  const safeLength = Math.max(10, totalLength);
  const minSpan = Math.min(MIN_VISIBLE_FRAMES, safeLength);
  const maxZoom = Math.max(1, Math.min(MAX_TIMELINE_ZOOM, safeLength / minSpan));
  const clampedZoom = Math.max(1, Math.min(maxZoom, zoom));
  const viewSpan = Math.max(minSpan, safeLength / clampedZoom);
  const maxStart = Math.max(0, safeLength - viewSpan);
  const clampedStart = Math.max(0, Math.min(maxStart, viewStart));

  // Keep refs fresh for non-passive wheel & custom shortcut event listeners
  const viewRef = useRef({
    safeLength,
    minSpan,
    maxZoom,
    zoom: clampedZoom,
    viewStart: clampedStart,
    viewSpan,
    frame,
  });
  viewRef.current = {
    safeLength,
    minSpan,
    maxZoom,
    zoom: clampedZoom,
    viewStart: clampedStart,
    viewSpan,
    frame,
  };

  const applyZoomAtRatio = useCallback((factor: number, anchorRatio: number) => {
    const v = viewRef.current;
    const nextZoom = Math.max(1, Math.min(v.maxZoom, v.zoom * factor));
    const nextSpan = Math.max(v.minSpan, v.safeLength / nextZoom);
    const anchorFrame = v.viewStart + anchorRatio * v.viewSpan;
    const nextMaxStart = Math.max(0, v.safeLength - nextSpan);
    const nextStart = Math.max(0, Math.min(nextMaxStart, anchorFrame - anchorRatio * nextSpan));
    setZoom(nextZoom);
    setViewStart(nextStart);
  }, []);

  const panByFrames = useCallback((deltaFrames: number) => {
    const v = viewRef.current;
    const nextMaxStart = Math.max(0, v.safeLength - v.viewSpan);
    setViewStart((prev) => Math.max(0, Math.min(nextMaxStart, prev + deltaFrames)));
  }, []);

  const fitTimeline = useCallback(() => {
    setZoom(1);
    setViewStart(0);
  }, []);

  // Listen for keyboard shortcut commands (`=`, `-`, `\`, `T`, `Shift+G`)
  useEffect(() => {
    const onCmd = (ev: Event) => {
      const cmd = (ev as CustomEvent<string>).detail;
      const v = viewRef.current;
      const playheadRatio =
        v.frame >= v.viewStart && v.frame <= v.viewStart + v.viewSpan
          ? (v.frame - v.viewStart) / Math.max(1, v.viewSpan)
          : 0.5;
      if (cmd === 'zoom-in') applyZoomAtRatio(1.25, playheadRatio);
      else if (cmd === 'zoom-out') applyZoomAtRatio(1 / 1.25, playheadRatio);
      else if (cmd === 'zoom-fit') fitTimeline();
      else if (cmd === 'toggle-snap') setSnapEnabled((prev) => !prev);
      else if (cmd === 'toggle-tab') {
        setGraphOpen(false);
        setViewTab((prev) => (prev === 'clips' ? 'dope' : 'clips'));
      } else if (cmd === 'toggle-graph') {
        setGraphOpen((prev) => !prev);
      }
    };
    window.addEventListener('mcstudio:timeline-cmd', onCmd);
    return () => window.removeEventListener('mcstudio:timeline-cmd', onCmd);
  }, [applyZoomAtRatio, fitTimeline]);

  // Premiere-style non-passive wheel listener:
  // - Alt + Wheel or Ctrl + Wheel: zoom centered at cursor
  // - Shift + Wheel or horizontal trackpad scroll: pan horizontally
  // - Plain Wheel when zoomed in on ruler or non-scrollable area: pan horizontally
  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const trackEl = laneRef.current ?? rulerRef.current;
      const rect = trackEl?.getBoundingClientRect();
      const v = viewRef.current;

      if (e.altKey || e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const ratio =
          rect && rect.width > 0
            ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
            : 0.5;
        const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX;
        const factor = delta < 0 ? 1.25 : 1 / 1.25;
        applyZoomAtRatio(factor, ratio);
        return;
      }

      if (e.shiftKey) {
        if (v.zoom > 1.001) {
          e.preventDefault();
          const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
          const stepFrames = (delta / 120) * v.viewSpan * 0.22;
          panByFrames(stepFrames);
        }
        return;
      }

      // Trackpad horizontal swipe
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 1 && v.zoom > 1.001) {
        e.preventDefault();
        const stepFrames = (e.deltaX / 120) * v.viewSpan * 0.22;
        panByFrames(stepFrames);
        return;
      }

      // Plain wheel on ruler or when timeline grid has no vertical overflow -> horizontal pan (Premiere feel)
      if (v.zoom > 1.001) {
        const target = e.target as HTMLElement | null;
        const gridEl = target?.closest('.bbs-tl-grid') as HTMLElement | null;
        const canScrollVert = Boolean(gridEl && gridEl.scrollHeight > gridEl.clientHeight + 2);
        const onRuler = Boolean(target?.closest('.bbs-tl-ruler-row'));
        if (onRuler || !canScrollVert) {
          e.preventDefault();
          const stepFrames = (e.deltaY / 120) * v.viewSpan * 0.22;
          panByFrames(stepFrames);
        }
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [applyZoomAtRatio, panByFrames]);

  // Middle-mouse drag to pan timeline horizontally (Premiere / Blender style)
  const startMiddlePan = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 1) return;
    if (clampedZoom <= 1.001) return;
    const rect = (laneRef.current ?? rulerRef.current)?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    e.preventDefault();
    setIsPanning(true);
    const startX = e.clientX;
    const origStart = clampedStart;
    const span = viewSpan;
    const maxS = maxStart;

    const onMove = (ev: PointerEvent) => {
      const df = -((ev.clientX - startX) / rect.width) * span;
      setViewStart(Math.max(0, Math.min(maxS, origStart + df)));
    };
    const onUp = () => {
      setIsPanning(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Drag horizontal viewport scrollbar thumb
  const startScrollbarDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const track = scrollTrackRef.current;
    if (!track) return;
    e.stopPropagation();
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;
    const startX = e.clientX;
    const origStart = clampedStart;
    const maxS = maxStart;

    const onMove = (ev: PointerEvent) => {
      const df = ((ev.clientX - startX) / rect.width) * safeLength;
      setViewStart(Math.max(0, Math.min(maxS, origStart + df)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const step = tickStep(viewSpan);
  const firstTick = Math.ceil(clampedStart / step) * step;
  const lastTick = Math.min(safeLength, clampedStart + viewSpan);
  const ticks: number[] = [];
  for (let f = firstTick; f <= lastTick; f += step) ticks.push(f);

  // Sync Web Audio Engine with playback state
  const playFrameRef = useRef(frame);
  playFrameRef.current = frame;
  useEffect(() => {
    if (playing) {
      audioEngine.startSynced(audioTracks, playFrameRef.current, timeline.fps);
    } else {
      audioEngine.stopAll();
    }
    return () => audioEngine.stopAll();
  }, [playing, audioTracks, timeline.fps]);

  const scrubRuler = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button === 1) {
      startMiddlePan(e);
      return;
    }
    if (e.button !== 0) return;
    const el = rulerRef.current;
    if (!el) return;
    el.setPointerCapture(e.pointerId);
    const seekAt = (clientX: number, shiftKey: boolean) => {
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const raw = Math.max(0, Math.min(safeLength, clampedStart + ratio * viewSpan));
      onSeek(shiftKey ? Math.round(raw * 10) / 10 : Math.round(raw));
    };
    seekAt(e.clientX, e.shiftKey);
    const onMove = (ev: PointerEvent) => seekAt(ev.clientX, ev.shiftKey);
    const onUp = () => {
      el.releasePointerCapture(e.pointerId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const displayFrame = Number.isInteger(frame) ? frame : Number(frame.toFixed(1));
  const playheadPct = `${((Math.max(0, Math.min(safeLength, frame)) - clampedStart) / viewSpan) * 100}%`;
  const thumbLeftPct = (clampedStart / safeLength) * 100;
  const thumbWidthPct = (viewSpan / safeLength) * 100;

  return (
    <section
      ref={sectionRef}
      className="bbs-pane bbs-pane-timeline"
      data-testid="studio-timeline"
      style={isPanning ? { cursor: 'grabbing' } : undefined}
      onPointerDown={startMiddlePan}
    >
      {/* Timeline Top Bar: [Dope sheet] [Clips] | right: [Zoom] [+Key] [-Key] [Graph] */}
      <div className="bbs-tl-header">
        <div className="bbs-tl-tab-group">
          <IconTooltip label="Dope sheet" shortcut="T">
            <button
              type="button"
              className={`bbs-tl-tab${!graphOpen && viewTab === 'dope' ? ' active' : ''}`}
              data-testid="tl-tab-dope"
              onClick={() => {
                setGraphOpen(false);
                setViewTab('dope');
              }}
            >
              <IconDopeSheet />
              <span>Dope sheet</span>
            </button>
          </IconTooltip>

          <IconTooltip label="Clips" shortcut="T">
            <button
              type="button"
              className={`bbs-tl-tab${!graphOpen && viewTab === 'clips' ? ' active' : ''}`}
              data-testid="tl-tab-clips"
              onClick={() => {
                setGraphOpen(false);
                setViewTab('clips');
              }}
            >
              <IconClips />
              <span>Clips</span>
            </button>
          </IconTooltip>
        </div>

        <div className="bbs-tl-tab-group">
          {!graphOpen && (
            <>
              <IconTooltip label={snapEnabled ? '스냅 켜짐 (클릭하여 끄기)' : '스냅 꺼짐 (클릭하여 켜기)'} shortcut="S">
                <button
                  type="button"
                  className={`bbs-tl-tab${snapEnabled ? ' active' : ''}`}
                  style={{ borderLeft: '1px solid var(--border-hairline)', padding: '0 7px', fontSize: 10 }}
                  data-testid="tl-toggle-snap"
                  onClick={() => setSnapEnabled((v) => !v)}
                >
                  SNAP
                </button>
              </IconTooltip>

              {viewTab === 'clips' ? (
                <>
                  <IconTooltip label="플레이헤드에서 클립 자르기 (Razor)" shortcut="Ctrl+K">
                    <button
                      type="button"
                      className="bbs-tl-tab"
                      style={{ padding: '0 7px', fontSize: 10 }}
                      data-testid="tl-split-clip"
                      onClick={() => window.dispatchEvent(new CustomEvent('mcstudio:timeline-cmd', { detail: 'split-clip' }))}
                    >
                      Cut
                    </button>
                  </IconTooltip>
                  <IconTooltip label="선택 클립 복제 (Alt+드래그 가능)" shortcut="Ctrl+D">
                    <button
                      type="button"
                      className="bbs-tl-tab"
                      style={{ padding: '0 7px', fontSize: 10 }}
                      data-testid="tl-dup-clip"
                      onClick={() => window.dispatchEvent(new CustomEvent('mcstudio:timeline-cmd', { detail: 'duplicate-selected' }))}
                    >
                      Dup
                    </button>
                  </IconTooltip>
                </>
              ) : (
                <div className="bbs-tl-zoom-bar" data-testid="tl-interp-presets">
                  {KEYFRAME_INTERP_PRESETS.slice(0, 5).map((preset) => (
                    <IconTooltip key={preset.id} label={`선택 키프레임 보간: ${preset.label}`}>
                      <button
                        type="button"
                        className="bbs-tl-zoom-label"
                        style={{ minWidth: 32, padding: '0 5px' }}
                        onClick={() =>
                          window.dispatchEvent(
                            new CustomEvent('mcstudio:timeline-cmd', {
                              detail: { type: 'apply-interp-preset', presetId: preset.id },
                            }),
                          )
                        }
                      >
                        {preset.shortLabel}
                      </button>
                    </IconTooltip>
                  ))}
                </div>
              )}

              <div className="bbs-tl-zoom-bar" data-testid="tl-zoom-bar">
              <IconTooltip label="타임라인 축소 (Alt/Ctrl + 휠)" shortcut="-">
                <button
                  type="button"
                  className="bbs-tl-zoom-btn"
                  data-testid="tl-zoom-out"
                  disabled={clampedZoom <= 1.001}
                  onClick={() => applyZoomAtRatio(1 / 1.25, 0.5)}
                >
                  −
                </button>
              </IconTooltip>
              <IconTooltip label="타임라인 전체 맞춤 (Fit)" shortcut="\">
                <button
                  type="button"
                  className="bbs-tl-zoom-label tabular"
                  data-testid="tl-zoom-fit"
                  onClick={fitTimeline}
                >
                  {Math.round(clampedZoom * 100)}%
                </button>
              </IconTooltip>
              <IconTooltip label="타임라인 확대 (Alt/Ctrl + 휠)" shortcut="=">
                <button
                  type="button"
                  className="bbs-tl-zoom-btn"
                  data-testid="tl-zoom-in"
                  disabled={clampedZoom >= maxZoom - 0.01}
                  onClick={() => applyZoomAtRatio(1.25, 0.5)}
                >
                  +
                </button>
              </IconTooltip>
            </div>
            </>
          )}

          <IconTooltip label="Add Keyframe" shortcut="I">
            <button type="button" className="ui-icon-btn" onClick={onAddKey}>
              <IconPlus />
            </button>
          </IconTooltip>
          <IconTooltip label="Delete Keyframe" shortcut="Del">
            <button type="button" className="ui-icon-btn" onClick={onDeleteKey}>
              <IconTrash />
            </button>
          </IconTooltip>
          <IconTooltip label="Graph Editor" shortcut="Shift+G">
            <button
              type="button"
              className={`bbs-tl-tab${graphOpen ? ' active' : ''}`}
              style={{ borderLeft: '1px solid var(--border-hairline)', borderRight: 'none' }}
              data-testid="tl-toggle-graph"
              onClick={() => setGraphOpen((v) => !v)}
            >
              <IconGraph />
              <span>Graph</span>
            </button>
          </IconTooltip>
        </div>
      </div>

      {/* Shared Frame Ruler */}
      <div className="bbs-tl-ruler-row">
        <div className="bbs-tl-ruler-corner">
          <span>{editorMode === 'camera' ? 'CAMERA' : 'MODEL'}</span>
          <span>{timeline.fps}fps</span>
        </div>
        <div
          ref={rulerRef}
          className="bbs-tl-ruler-track"
          style={{ overflow: 'hidden' }}
          onPointerDown={scrubRuler}
        >
          {ticks.map((t) => (
            <span
              key={t}
              className="bbs-tl-tick"
              style={{ left: `${((t - clampedStart) / viewSpan) * 100}%` }}
            >
              {t}
            </span>
          ))}
          <div className="bbs-tl-playhead" style={{ left: playheadPct }} />
        </div>
      </div>

      {/* Main Timeline Body */}
      <div className="bbs-tl-body">
        {graphOpen ? (
          <GraphView
            editorMode={editorMode}
            activeClip={activeClip}
            timeline={timeline}
            selectedBone={selectedBone}
            graphMeta={graphMeta}
            frame={frame}
            safeLength={safeLength}
            onUpdateCameraKeyValue={onUpdateCameraKeyValue}
            onUpdateBoneKeyValue={onUpdateBoneKeyValue}
            onUpdateGraphMeta={onUpdateGraphMeta}
          />
        ) : viewTab === 'clips' ? (
          <ClipsView
            cameraClips={cameraClips}
            activeClip={activeClip}
            timelineClips={timelineClips}
            audioTracks={audioTracks}
            fps={timeline.fps}
            safeLength={safeLength}
            viewStart={clampedStart}
            viewSpan={viewSpan}
            snapEnabled={snapEnabled}
            frame={frame}
            laneContainerRef={laneRef}
            selectedTimelineClipId={selectedTimelineClipId}
            onSelectTimelineClip={onSelectTimelineClip}
            onSelectCameraClip={onSelectCameraClip}
            onUpdateCameraClipTiming={onUpdateCameraClipTiming}
            onSplitCameraClip={onSplitCameraClip}
            onDuplicateCameraClip={onDuplicateCameraClip}
            onAddTimelineClip={onAddTimelineClip}
            onUpdateTimelineClip={onUpdateTimelineClip}
            onBatchUpdateTimelineClips={onBatchUpdateTimelineClips}
            onDeleteTimelineClip={onDeleteTimelineClip}
            onDeleteTimelineClips={onDeleteTimelineClips}
            onSplitTimelineClip={onSplitTimelineClip}
            onDuplicateTimelineClips={onDuplicateTimelineClips}
            onAddAudioTrack={onAddAudioTrack}
            onUpdateAudioTrack={onUpdateAudioTrack}
            onDeleteAudioTrack={onDeleteAudioTrack}
          />
        ) : (
          <DopeSheetView
            editorMode={editorMode}
            activeActor={activeActor}
            activeClip={activeClip}
            timeline={timeline}
            selectedBone={selectedBone}
            selectedKey={selectedKey}
            frame={frame}
            safeLength={safeLength}
            viewStart={clampedStart}
            viewSpan={viewSpan}
            snapEnabled={snapEnabled}
            laneContainerRef={laneRef}
            onSeek={onSeek}
            onSelectBone={onSelectBone}
            onSelectKey={onSelectKey}
            onMoveBoneKey={onMoveBoneKey}
            onMoveCameraKey={onMoveCameraKey}
            onMoveBbsKey={onMoveBbsKey}
            onDeleteBbsKey={onDeleteBbsKey}
            onDeleteKeyRefs={onDeleteKeyRefs}
            onApplyInterpPreset={onApplyInterpPreset}
          />
        )}

        {/* Horizontal Viewport Scrollbar (Premiere style, visible when zoomed in) */}
        {!graphOpen && clampedZoom > 1.001 && (
          <div className="bbs-tl-hscroll-row" data-testid="tl-hscroll">
            <div className="bbs-tl-hscroll-corner">
              <span>Alt+휠 줌 · Shift+휠 이동</span>
            </div>
            <div
              ref={scrollTrackRef}
              className="bbs-tl-hscroll-track"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                const rect = e.currentTarget.getBoundingClientRect();
                if (rect.width <= 0) return;
                const clickRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                const centerFrame = clickRatio * safeLength;
                setViewStart(Math.max(0, Math.min(maxStart, centerFrame - viewSpan / 2)));
              }}
            >
              <div
                className="bbs-tl-hscroll-thumb"
                style={{ left: `${thumbLeftPct}%`, width: `${Math.max(4, thumbWidthPct)}%` }}
                onPointerDown={startScrollbarDrag}
              />
            </div>
          </div>
        )}

        {/* Bottom-left Frame Badge (e.g. 0/281) */}
        <div
          className="bbs-frame-badge tabular"
          data-testid="timeline-frame-badge"
          style={!graphOpen && clampedZoom > 1.001 ? { bottom: 18 } : undefined}
        >
          {displayFrame}/{safeLength}
        </div>
      </div>
    </section>
  );
}
