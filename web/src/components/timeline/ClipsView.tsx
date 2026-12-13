import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { audioEngine } from '../../audio/audioEngine';
import type { AudioTrackItem, CameraClip, TimelineClip, TimelineClipType } from '../../studio/types';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu';
import { AudioWaveformClip } from './AudioWaveformClip';
import { snapClipRange, snapFrame } from './timelineOps';

const CLIP_MENU_ITEMS: ReadonlyArray<{ type: TimelineClipType; label: string; color: string }> = [
  { type: 'movement', label: 'Movement', color: '#FF8800' },
  { type: 'shake', label: 'Shake', color: '#00B894' },
  { type: 'tracker', label: 'Tracker', color: '#8E44AD' },
  { type: 'zoom', label: 'Zoom', color: '#00A8FF' },
];

const ROW_HEIGHT = 22;

interface MarqueeRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface AltGhost {
  clip: TimelineClip;
  startFrame: number;
  layer: number;
}

interface Props {
  cameraClips: readonly CameraClip[];
  activeClip: CameraClip;
  timelineClips: readonly TimelineClip[];
  audioTracks: readonly AudioTrackItem[];
  fps: number;
  safeLength: number;
  viewStart?: number;
  viewSpan?: number;
  snapEnabled?: boolean;
  frame: number;
  laneContainerRef: RefObject<HTMLDivElement | null>;
  selectedTimelineClipId?: string | null;
  onSelectTimelineClip?: (id: string | null) => void;
  onSelectCameraClip: (clipId: string) => void;
  onUpdateCameraClipTiming: (clipId: string, startFrame: number, duration: number) => void;
  onSplitCameraClip?: (clipId: string, splitFrame: number) => void;
  onDuplicateCameraClip?: (clipId: string) => void;
  onAddTimelineClip: (type: TimelineClipType, layer: number, startFrame: number) => void;
  onUpdateTimelineClip: (id: string, patch: Partial<TimelineClip>) => void;
  onBatchUpdateTimelineClips?: (updates: Array<{ id: string; patch: Partial<TimelineClip> }>) => void;
  onDeleteTimelineClip: (id: string) => void;
  onDeleteTimelineClips?: (ids: string[]) => void;
  onSplitTimelineClip?: (id: string, splitFrame: number) => void;
  onDuplicateTimelineClips?: (ids: string[], offsetFrames?: number, offsetLayer?: number) => void;
  onAddAudioTrack: (track: AudioTrackItem) => void;
  onUpdateAudioTrack: (id: string, patch: Partial<AudioTrackItem>) => void;
  onDeleteAudioTrack: (id: string) => void;
}

/**
 * Premiere Pro style Multi-Layer Clips View:
 * - Magnetic Snap (S) to playhead & clip edges with live guide line
 * - Box Select (marquee) & Shift+Click multi-select for batch move/delete
 * - Razor Cut (Ctrl+K) & Duplicate (Ctrl+D or Alt+Drag)
 * - Right-click empty area -> Add clips; Right-click clip -> Split / Duplicate / Delete
 * - .mp3 / .wav drag-and-drop -> creates #2ECC71 waveform clip synced with Web Audio API
 */
export function ClipsView({
  cameraClips,
  activeClip,
  timelineClips,
  audioTracks,
  fps,
  safeLength,
  viewStart = 0,
  viewSpan = safeLength,
  snapEnabled = true,
  frame,
  laneContainerRef,
  selectedTimelineClipId,
  onSelectTimelineClip,
  onSelectCameraClip,
  onUpdateCameraClipTiming,
  onSplitCameraClip,
  onDuplicateCameraClip,
  onAddTimelineClip,
  onUpdateTimelineClip,
  onBatchUpdateTimelineClips,
  onDeleteTimelineClip,
  onDeleteTimelineClips,
  onSplitTimelineClip,
  onDuplicateTimelineClips,
  onAddAudioTrack,
  onUpdateAudioTrack,
  onDeleteAudioTrack,
}: Props) {
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([]);

  useEffect(() => {
    onSelectTimelineClip?.(selectedClipIds.length > 0 ? selectedClipIds[selectedClipIds.length - 1] : null);
  }, [selectedClipIds, onSelectTimelineClip]);

  useEffect(() => {
    if (selectedTimelineClipId === null && selectedClipIds.length > 0) {
      setSelectedClipIds([]);
    }
  }, [selectedTimelineClipId]);
  const [audioDragOver, setAudioDragOver] = useState(false);
  const [snapGuideFrame, setSnapGuideFrame] = useState<number | null>(null);
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);
  const [altGhost, setAltGhost] = useState<AltGhost | null>(null);
  const [ctxMenu, setCtxMenu] = useState<
    | { kind: 'lane'; x: number; y: number; layer: number; startFrame: number }
    | { kind: 'fx'; x: number; y: number; clip: TimelineClip }
    | { kind: 'camera'; x: number; y: number; clip: CameraClip }
    | null
  >(null);

  const selectedSet = useMemo(() => new Set(selectedClipIds), [selectedClipIds]);
  const maxLayer = Math.max(3, ...timelineClips.map((c) => c.layer + 1));
  const layers = Array.from({ length: maxLayer + 1 }, (_, i) => i);

  const span = Math.max(1, viewSpan);
  const frameToPct = (f: number) => ((f - viewStart) / span) * 100;
  const durToPct = (d: number) => (d / span) * 100;

  // Keep fresh refs for keyboard commands (split / duplicate / delete)
  const stateRef = useRef({
    selectedClipIds,
    timelineClips,
    activeClip,
    frame,
    onSplitTimelineClip,
    onSplitCameraClip,
    onDuplicateTimelineClips,
    onDuplicateCameraClip,
    onDeleteTimelineClips,
    onDeleteTimelineClip,
  });
  stateRef.current = {
    selectedClipIds,
    timelineClips,
    activeClip,
    frame,
    onSplitTimelineClip,
    onSplitCameraClip,
    onDuplicateTimelineClips,
    onDuplicateCameraClip,
    onDeleteTimelineClips,
    onDeleteTimelineClip,
  };

  useEffect(() => {
    const onCmd = (ev: Event) => {
      const cmd = (ev as CustomEvent<string>).detail;
      const st = stateRef.current;
      if (cmd === 'split-clip') {
        const cutFrame = Math.round(st.frame);
        const selFx = st.timelineClips.filter((c) => st.selectedClipIds.includes(c.id));
        const targetFx = selFx.find((c) => cutFrame > c.startFrame && cutFrame < c.startFrame + c.duration);
        if (targetFx && st.onSplitTimelineClip) {
          st.onSplitTimelineClip(targetFx.id, cutFrame);
          return;
        }
        if (
          st.onSplitCameraClip &&
          cutFrame > st.activeClip.startFrame &&
          cutFrame < st.activeClip.startFrame + st.activeClip.duration
        ) {
          st.onSplitCameraClip(st.activeClip.id, cutFrame);
        }
      } else if (cmd === 'duplicate-selected') {
        if (st.selectedClipIds.length > 0 && st.onDuplicateTimelineClips) {
          st.onDuplicateTimelineClips(st.selectedClipIds, 10, 0);
        } else if (st.onDuplicateCameraClip) {
          st.onDuplicateCameraClip(st.activeClip.id);
        }
      } else if (cmd === 'delete-selected') {
        if (st.selectedClipIds.length > 0) {
          if (st.onDeleteTimelineClips) st.onDeleteTimelineClips(st.selectedClipIds);
          else st.selectedClipIds.forEach((id) => st.onDeleteTimelineClip(id));
          setSelectedClipIds([]);
        }
      }
    };
    window.addEventListener('mcstudio:timeline-cmd', onCmd);
    return () => window.removeEventListener('mcstudio:timeline-cmd', onCmd);
  }, []);

  const collectSnapTargets = (excludeIds: ReadonlySet<string>): number[] => {
    const targets = new Set<number>([0, Math.round(frame), safeLength]);
    for (const c of cameraClips) {
      if (excludeIds.has(c.id)) continue;
      targets.add(c.startFrame);
      targets.add(c.startFrame + c.duration);
    }
    for (const c of timelineClips) {
      if (excludeIds.has(c.id)) continue;
      targets.add(c.startFrame);
      targets.add(c.startFrame + c.duration);
    }
    for (const a of audioTracks) {
      if (excludeIds.has(a.id)) continue;
      targets.add(a.startFrame);
      targets.add(a.startFrame + Math.max(4, Math.round(a.durationSec * Math.max(1, fps))));
    }
    return Array.from(targets);
  };

  const frameFromClientX = (clientX: number): number => {
    const rect = laneContainerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.max(0, Math.min(safeLength, Math.round(viewStart + ratio * span)));
  };

  const dragFxClip = (
    e: ReactPointerEvent<HTMLDivElement>,
    clip: TimelineClip,
    mode: 'move' | 'left' | 'right',
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();

    // Shift+Click toggles multi-selection
    let activeIds: string[];
    if (e.shiftKey && mode === 'move') {
      const next = selectedSet.has(clip.id)
        ? selectedClipIds.filter((id) => id !== clip.id)
        : [...selectedClipIds, clip.id];
      setSelectedClipIds(next);
      activeIds = next;
    } else if (!selectedSet.has(clip.id)) {
      setSelectedClipIds([clip.id]);
      activeIds = [clip.id];
    } else {
      activeIds = selectedClipIds;
    }

    const rect = laneContainerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;

    const snapThreshold = snapEnabled ? Math.max(1, (8 / rect.width) * span) : 0;
    const startX = e.clientX;
    const startY = e.clientY;
    const origStart = clip.startFrame;
    const origDur = clip.duration;
    const origLayer = clip.layer;

    // Alt + Drag duplicates the clip on drop with a live ghost preview
    if (e.altKey && mode === 'move' && onDuplicateTimelineClips) {
      const targets = collectSnapTargets(new Set());
      let ghostStart = origStart;
      let ghostLayer = origLayer;
      setAltGhost({ clip, startFrame: origStart, layer: origLayer });

      const onMove = (ev: PointerEvent) => {
        const rawDf = Math.round(((ev.clientX - startX) / rect.width) * span);
        const dl = Math.round((ev.clientY - startY) / ROW_HEIGHT);
        let nextStart = Math.max(0, Math.min(safeLength - 4, origStart + rawDf));
        if (snapThreshold > 0) {
          const snapped = snapClipRange(nextStart, origDur, targets, snapThreshold);
          nextStart = Math.max(0, Math.min(safeLength - 4, snapped.frame));
          setSnapGuideFrame(snapped.snappedTo);
        } else {
          setSnapGuideFrame(null);
        }
        ghostStart = nextStart;
        ghostLayer = Math.max(0, Math.min(maxLayer + 1, origLayer + dl));
        setAltGhost({ clip, startFrame: ghostStart, layer: ghostLayer });
      };
      const onUp = () => {
        setAltGhost(null);
        setSnapGuideFrame(null);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (ghostStart !== origStart || ghostLayer !== origLayer) {
          onDuplicateTimelineClips([clip.id], ghostStart - origStart, ghostLayer - origLayer);
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    const movingIds = mode === 'move' && activeIds.length > 1 ? activeIds : [clip.id];
    const movingClips = timelineClips.filter((c) => movingIds.includes(c.id));
    const origMap = new Map(movingClips.map((c) => [c.id, { start: c.startFrame, layer: c.layer }]));
    const targets = collectSnapTargets(new Set(movingIds));

    const onMove = (ev: PointerEvent) => {
      const rawDf = Math.round(((ev.clientX - startX) / rect.width) * span);
      if (mode === 'move') {
        const dl = Math.round((ev.clientY - startY) / ROW_HEIGHT);
        let primaryNextStart = Math.max(0, Math.min(safeLength - 4, origStart + rawDf));
        if (snapThreshold > 0) {
          const snapped = snapClipRange(primaryNextStart, origDur, targets, snapThreshold);
          primaryNextStart = Math.max(0, Math.min(safeLength - 4, snapped.frame));
          setSnapGuideFrame(snapped.snappedTo);
        } else {
          setSnapGuideFrame(null);
        }
        const effectiveDf = primaryNextStart - origStart;
        if (movingIds.length > 1 && onBatchUpdateTimelineClips) {
          onBatchUpdateTimelineClips(
            movingIds.map((id) => {
              const orig = origMap.get(id)!;
              return {
                id,
                patch: {
                  startFrame: Math.max(0, Math.min(safeLength - 4, orig.start + effectiveDf)),
                  layer: Math.max(0, Math.min(maxLayer + 1, orig.layer + dl)),
                },
              };
            }),
          );
        } else {
          const nextLayer = Math.max(0, Math.min(maxLayer + 1, origLayer + dl));
          onUpdateTimelineClip(clip.id, { startFrame: primaryNextStart, layer: nextLayer });
        }
      } else if (mode === 'left') {
        let nextStart = Math.max(0, Math.min(origStart + origDur - 4, origStart + rawDf));
        if (snapThreshold > 0) {
          const snapped = snapFrame(nextStart, targets, snapThreshold);
          nextStart = Math.max(0, Math.min(origStart + origDur - 4, snapped.frame));
          setSnapGuideFrame(snapped.snappedTo);
        } else {
          setSnapGuideFrame(null);
        }
        onUpdateTimelineClip(clip.id, {
          startFrame: nextStart,
          duration: origDur + (origStart - nextStart),
        });
      } else {
        let nextEnd = Math.max(origStart + 4, Math.min(safeLength, origStart + origDur + rawDf));
        if (snapThreshold > 0) {
          const snapped = snapFrame(nextEnd, targets, snapThreshold);
          nextEnd = Math.max(origStart + 4, Math.min(safeLength, snapped.frame));
          setSnapGuideFrame(snapped.snappedTo);
        } else {
          setSnapGuideFrame(null);
        }
        onUpdateTimelineClip(clip.id, { duration: nextEnd - origStart });
      }
    };

    const onUp = () => {
      setSnapGuideFrame(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const dragCameraClip = (
    e: ReactPointerEvent<HTMLDivElement>,
    clip: CameraClip,
    mode: 'move' | 'left' | 'right',
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    onSelectCameraClip(clip.id);
    const rect = laneContainerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const snapThreshold = snapEnabled ? Math.max(1, (8 / rect.width) * span) : 0;
    const targets = collectSnapTargets(new Set([clip.id]));
    const startX = e.clientX;
    const origStart = clip.startFrame;
    const origDur = clip.duration;

    const onMove = (ev: PointerEvent) => {
      const df = Math.round(((ev.clientX - startX) / rect.width) * span);
      if (mode === 'move') {
        let nextStart = Math.max(0, origStart + df);
        if (snapThreshold > 0) {
          const snapped = snapClipRange(nextStart, origDur, targets, snapThreshold);
          nextStart = Math.max(0, snapped.frame);
          setSnapGuideFrame(snapped.snappedTo);
        } else {
          setSnapGuideFrame(null);
        }
        onUpdateCameraClipTiming(clip.id, nextStart, origDur);
      } else if (mode === 'left') {
        let nextStart = Math.max(0, Math.min(origStart + origDur - 5, origStart + df));
        if (snapThreshold > 0) {
          const snapped = snapFrame(nextStart, targets, snapThreshold);
          nextStart = Math.max(0, Math.min(origStart + origDur - 5, snapped.frame));
          setSnapGuideFrame(snapped.snappedTo);
        } else {
          setSnapGuideFrame(null);
        }
        onUpdateCameraClipTiming(clip.id, nextStart, origDur + (origStart - nextStart));
      } else {
        let nextEnd = Math.max(origStart + 5, origStart + origDur + df);
        if (snapThreshold > 0) {
          const snapped = snapFrame(nextEnd, targets, snapThreshold);
          nextEnd = Math.max(origStart + 5, snapped.frame);
          setSnapGuideFrame(snapped.snappedTo);
        } else {
          setSnapGuideFrame(null);
        }
        onUpdateCameraClipTiming(clip.id, origStart, nextEnd - origStart);
      }
    };
    const onUp = () => {
      setSnapGuideFrame(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const dragAudioClip = (e: ReactPointerEvent<HTMLDivElement>, track: AudioTrackItem) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const rect = laneContainerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const snapThreshold = snapEnabled ? Math.max(1, (8 / rect.width) * span) : 0;
    const targets = collectSnapTargets(new Set([track.id]));
    const durFrames = Math.max(4, Math.round(track.durationSec * Math.max(1, fps)));
    const startX = e.clientX;
    const origStart = track.startFrame;

    const onMove = (ev: PointerEvent) => {
      const df = Math.round(((ev.clientX - startX) / rect.width) * span);
      let nextStart = Math.max(0, origStart + df);
      if (snapThreshold > 0) {
        const snapped = snapClipRange(nextStart, durFrames, targets, snapThreshold);
        nextStart = Math.max(0, snapped.frame);
        setSnapGuideFrame(snapped.snappedTo);
      } else {
        setSnapGuideFrame(null);
      }
      onUpdateAudioTrack(track.id, { startFrame: nextStart });
    };
    const onUp = () => {
      setSnapGuideFrame(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Box Select (Marquee) on empty lane background
  const startMarquee = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const rect = laneContainerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const x1 = e.clientX - rect.left;
    const y1 = e.clientY - rect.top;
    if (!e.shiftKey) setSelectedClipIds([]);
    const baseSelection = e.shiftKey ? new Set(selectedClipIds) : new Set<string>();
    setMarquee({ x1, y1, x2: x1, y2: y1 });

    const onMove = (ev: PointerEvent) => {
      const x2 = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
      const y2 = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
      setMarquee({ x1, y1, x2, y2 });

      const minX = Math.min(x1, x2);
      const maxX = Math.max(x1, x2);
      const minY = Math.min(y1, y2);
      const maxY = Math.max(y1, y2);
      const fStart = viewStart + (minX / rect.width) * span;
      const fEnd = viewStart + (maxX / rect.width) * span;

      const hit = new Set(baseSelection);
      for (const c of timelineClips) {
        // Row 0 is Camera Cuts, FX layers start at row index (c.layer + 1)
        const rowTop = (c.layer + 1) * ROW_HEIGHT;
        const rowBot = rowTop + ROW_HEIGHT;
        const overlapsY = rowBot >= minY && rowTop <= maxY;
        const overlapsX = c.startFrame + c.duration >= fStart && c.startFrame <= fEnd;
        if (overlapsX && overlapsY) hit.add(c.id);
      }
      setSelectedClipIds(Array.from(hit));
    };
    const onUp = () => {
      setMarquee(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleAudioDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setAudioDragOver(false);
    const dropped = Array.from(e.dataTransfer.files).find((f) => /\.(mp3|wav|ogg|m4a)$/i.test(f.name));
    if (!dropped) return;
    const id = `audio-${Date.now().toString(36)}`;
    const startFrame = frameFromClientX(e.clientX);
    try {
      const decoded = await audioEngine.decodeFile(id, dropped);
      onAddAudioTrack({
        id,
        name: dropped.name,
        layer: 0,
        startFrame,
        durationSec: decoded.durationSec,
        peaks: decoded.peaks,
        volume: 1,
        muted: false,
      });
    } catch {
      onAddAudioTrack({
        id,
        name: dropped.name,
        layer: 0,
        startFrame,
        durationSec: 4,
        peaks: Array.from({ length: 64 }, (_, i) => 0.25 + 0.55 * Math.abs(Math.sin(i * 0.35))),
        volume: 1,
        muted: false,
      });
    }
  };

  const openLaneContext = (e: ReactMouseEvent<HTMLDivElement>, layer: number) => {
    e.preventDefault();
    setCtxMenu({
      kind: 'lane',
      x: e.clientX,
      y: e.clientY,
      layer,
      startFrame: frameFromClientX(e.clientX),
    });
  };

  const openFxContext = (e: ReactMouseEvent<HTMLDivElement>, clip: TimelineClip) => {
    e.preventDefault();
    e.stopPropagation();
    if (!selectedSet.has(clip.id)) setSelectedClipIds([clip.id]);
    setCtxMenu({ kind: 'fx', x: e.clientX, y: e.clientY, clip });
  };

  const openCameraContext = (e: ReactMouseEvent<HTMLDivElement>, clip: CameraClip) => {
    e.preventDefault();
    e.stopPropagation();
    onSelectCameraClip(clip.id);
    setCtxMenu({ kind: 'camera', x: e.clientX, y: e.clientY, clip });
  };

  const playheadPct = `${frameToPct(Math.max(0, Math.min(safeLength, frame)))}%`;

  const contextMenuItems: ContextMenuItem[] = useMemo(() => {
    if (!ctxMenu) return [];
    const cutFrame = Math.round(frame);
    if (ctxMenu.kind === 'lane') {
      return CLIP_MENU_ITEMS.map((item) => ({
        id: item.type,
        label: item.label,
        swatch: item.color,
        onClick: () => onAddTimelineClip(item.type, ctxMenu.layer, ctxMenu.startFrame),
      }));
    }
    if (ctxMenu.kind === 'fx') {
      const c = ctxMenu.clip;
      const canCut = Boolean(onSplitTimelineClip && cutFrame >= c.startFrame + 4 && cutFrame <= c.startFrame + c.duration - 4);
      const targetIds = selectedSet.has(c.id) && selectedClipIds.length > 1 ? selectedClipIds : [c.id];
      return [
        {
          id: 'split',
          label: `플레이헤드(${cutFrame}f)에서 자르기 (Ctrl+K)`,
          disabled: !canCut,
          onClick: () => onSplitTimelineClip?.(c.id, cutFrame),
        },
        {
          id: 'dup',
          label: targetIds.length > 1 ? `선택 클립 ${targetIds.length}개 복제 (Ctrl+D)` : '클립 복제 (Ctrl+D / Alt+드래그)',
          onClick: () => onDuplicateTimelineClips?.(targetIds, 10, 0),
        },
        {
          id: 'del',
          label: targetIds.length > 1 ? `선택 클립 ${targetIds.length}개 삭제` : '클립 삭제',
          swatch: '#ef4444',
          onClick: () => {
            if (onDeleteTimelineClips) onDeleteTimelineClips(targetIds);
            else targetIds.forEach((id) => onDeleteTimelineClip(id));
            setSelectedClipIds([]);
          },
        },
      ];
    }
    const cam = ctxMenu.clip;
    const canCutCam = Boolean(onSplitCameraClip && cutFrame >= cam.startFrame + 5 && cutFrame <= cam.startFrame + cam.duration - 5);
    return [
      {
        id: 'split-cam',
        label: `카메라 컷 분할 @${cutFrame}f (Ctrl+K)`,
        disabled: !canCutCam,
        onClick: () => onSplitCameraClip?.(cam.id, cutFrame),
      },
      {
        id: 'dup-cam',
        label: '카메라 컷 복제 (Ctrl+D)',
        onClick: () => onDuplicateCameraClip?.(cam.id),
      },
    ];
  }, [
    ctxMenu,
    frame,
    onAddTimelineClip,
    onSplitTimelineClip,
    onDuplicateTimelineClips,
    onDeleteTimelineClips,
    onDeleteTimelineClip,
    onSplitCameraClip,
    onDuplicateCameraClip,
    selectedClipIds,
    selectedSet,
  ]);

  return (
    <div
      className="bbs-tl-grid"
      data-testid="timeline-clips-view"
      onDragOver={(e) => {
        e.preventDefault();
        setAudioDragOver(true);
      }}
      onDragLeave={() => setAudioDragOver(false)}
      onDrop={(e) => void handleAudioDrop(e)}
      style={audioDragOver ? { outline: '1px solid var(--clip-audio)', outlineOffset: -1 } : undefined}
    >
      {/* Left Labels Column */}
      <div>
        <div className="bbs-tl-row-label">
          <span>Camera Cuts</span>
          <span style={{ fontSize: 10, color: 'var(--text-meta)' }}>{cameraClips.length}</span>
        </div>

        {layers.map((layerIdx) => (
          <div
            key={layerIdx}
            className={`bbs-tl-row-label${(layerIdx + 1) % 2 === 1 ? ' odd' : ''}`}
          >
            <span>Layer {layerIdx + 1}</span>
            <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>FX</span>
          </div>
        ))}

        <div className={`bbs-tl-row-label${(layers.length + 1) % 2 === 1 ? ' odd' : ''}`}>
          <span style={{ color: 'var(--clip-audio)' }}>Audio (.mp3/.wav)</span>
          <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{audioTracks.length}</span>
        </div>
      </div>

      {/* Right Lanes Column */}
      <div
        ref={laneContainerRef}
        style={{ position: 'relative', minWidth: 0, overflow: 'hidden' }}
        onPointerDown={startMarquee}
      >
        {/* Camera Cuts Lane */}
        <div className="bbs-tl-row-lane" onContextMenu={(e) => openLaneContext(e, 0)}>
          {cameraClips.map((c) => {
            const left = `${frameToPct(c.startFrame)}%`;
            const width = `${Math.max(1.5, durToPct(c.duration))}%`;
            return (
              <div
                key={c.id}
                className={`bbs-clip-block bbs-clip-camera${c.id === activeClip.id ? ' active' : ''}`}
                style={{ left, width }}
                onPointerDown={(e) => dragCameraClip(e, c, 'move')}
                onContextMenu={(e) => openCameraContext(e, c)}
              >
                <div className="bbs-clip-handle bbs-clip-handle-l" onPointerDown={(e) => dragCameraClip(e, c, 'left')} />
                <span className="truncate">{c.name}</span>
                <div className="bbs-clip-handle bbs-clip-handle-r" onPointerDown={(e) => dragCameraClip(e, c, 'right')} />
              </div>
            );
          })}
        </div>

        {/* Multi-Layer Effect Clip Lanes (Vertical Drag Layer Stacking + Multi-select + Alt-Drag Copy) */}
        {layers.map((layerIdx) => {
          const clipsInLayer = timelineClips.filter((c) => c.layer === layerIdx);
          return (
            <div
              key={layerIdx}
              className={`bbs-tl-row-lane${(layerIdx + 1) % 2 === 1 ? ' odd' : ''}`}
              data-testid={`clip-layer-${layerIdx}`}
              onContextMenu={(e) => openLaneContext(e, layerIdx)}
            >
              {clipsInLayer.map((clip) => {
                const left = `${frameToPct(clip.startFrame)}%`;
                const width = `${Math.max(1.5, durToPct(clip.duration))}%`;
                const isSelected = selectedSet.has(clip.id);
                return (
                  <div
                    key={clip.id}
                    className={`bbs-clip-block bbs-clip-${clip.type}${isSelected ? ' active' : ''}`}
                    style={{ left, width }}
                    data-testid={`fx-clip-${clip.id}`}
                    title={`${clip.name} (${clip.startFrame}f..${clip.startFrame + clip.duration}f) · Alt+드래그 복제 · 우클릭 분할`}
                    onPointerDown={(e) => dragFxClip(e, clip, 'move')}
                    onContextMenu={(e) => openFxContext(e, clip)}
                  >
                    <div className="bbs-clip-handle bbs-clip-handle-l" onPointerDown={(e) => dragFxClip(e, clip, 'left')} />
                    <span className="truncate flex-1">{clip.name}</span>
                    <button
                      type="button"
                      className="bbs-tab-close"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteTimelineClip(clip.id);
                        setSelectedClipIds((prev) => prev.filter((id) => id !== clip.id));
                      }}
                    >
                      x
                    </button>
                    <div className="bbs-clip-handle bbs-clip-handle-r" onPointerDown={(e) => dragFxClip(e, clip, 'right')} />
                  </div>
                );
              })}

              {/* Alt+Drag duplicate ghost preview */}
              {altGhost && altGhost.layer === layerIdx && (
                <div
                  className={`bbs-clip-block bbs-clip-${altGhost.clip.type}`}
                  style={{
                    left: `${frameToPct(altGhost.startFrame)}%`,
                    width: `${Math.max(1.5, durToPct(altGhost.clip.duration))}%`,
                    opacity: 0.65,
                    border: '1px dashed #ffffff',
                    pointerEvents: 'none',
                  }}
                >
                  <span className="truncate flex-1">+ {altGhost.clip.name}</span>
                </div>
              )}
            </div>
          );
        })}

        {/* Audio Waveform Track Lane */}
        <div
          className={`bbs-tl-row-lane${(layers.length + 1) % 2 === 1 ? ' odd' : ''}`}
          data-testid="audio-drop-lane"
        >
          {audioTracks.length === 0 ? (
            <span style={{ paddingLeft: 8, lineHeight: '22px', fontSize: 10, color: 'var(--text-muted)' }}>
              .mp3 / .wav 파일을 여기에 드래그 앤 드롭하세요
            </span>
          ) : (
            audioTracks.map((tr) => (
              <AudioWaveformClip
                key={tr.id}
                track={tr}
                fps={fps}
                safeLength={safeLength}
                viewStart={viewStart}
                viewSpan={span}
                onStartDrag={dragAudioClip}
                onToggleMute={(id, muted) => onUpdateAudioTrack(id, { muted })}
                onDelete={onDeleteAudioTrack}
              />
            ))
          )}
        </div>

        {/* Snap magnetic guide line */}
        {snapGuideFrame !== null && (
          <div className="bbs-tl-snap-line" style={{ left: `${frameToPct(snapGuideFrame)}%` }} />
        )}

        {/* Box Select Marquee */}
        {marquee && (
          <div
            className="bbs-tl-marquee"
            style={{
              left: Math.min(marquee.x1, marquee.x2),
              top: Math.min(marquee.y1, marquee.y2),
              width: Math.abs(marquee.x2 - marquee.x1),
              height: Math.abs(marquee.y2 - marquee.y1),
            }}
          />
        )}

        {/* Playhead */}
        <div className="bbs-tl-playhead" style={{ left: playheadPct }} />
      </div>

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          title={
            ctxMenu.kind === 'lane'
              ? `Add clips (L${ctxMenu.layer + 1} @${ctxMenu.startFrame}f)`
              : ctxMenu.kind === 'fx'
                ? `Clip: ${ctxMenu.clip.name}`
                : `Camera: ${ctxMenu.clip.name}`
          }
          data-testid="clips-ctx-menu"
          items={contextMenuItems}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </div>
  );
}
