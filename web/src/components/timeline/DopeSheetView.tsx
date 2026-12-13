import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { BBS_CHANNEL_META } from '../../studio/bbsEvaluator';
import type {
  Actor,
  BbsTrackChannel,
  CameraClip,
  EditorMode,
  SelectedKeyframeRef,
} from '../../studio/types';
import type { Timeline as TimelineData } from '../../timeline/model';
import { ContextMenu } from '../ui/ContextMenu';
import { KEYFRAME_INTERP_PRESETS, snapFrame, type KeyframeInterpPreset } from './timelineOps';

const ROW_HEIGHT = 22;

interface MarqueeRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface Props {
  editorMode: EditorMode;
  activeActor: Actor;
  activeClip: CameraClip;
  timeline: TimelineData;
  selectedBone: string;
  selectedKey?: SelectedKeyframeRef | null;
  frame: number;
  safeLength: number;
  viewStart?: number;
  viewSpan?: number;
  snapEnabled?: boolean;
  laneContainerRef: RefObject<HTMLDivElement | null>;
  onSeek: (frame: number) => void;
  onSelectBone: (bone: string) => void;
  onSelectKey: (ref: SelectedKeyframeRef) => void;
  onMoveBoneKey: (bone: string, fromFrame: number, toFrame: number) => void;
  onMoveCameraKey: (fromLocal: number, toLocal: number) => void;
  onMoveBbsKey: (channel: BbsTrackChannel, fromFrame: number, toFrame: number) => void;
  onDeleteBbsKey: (channel: BbsTrackChannel, frame: number) => void;
  onDeleteKeyRefs?: (refs: SelectedKeyframeRef[]) => void;
  onApplyInterpPreset?: (refs: SelectedKeyframeRef[], preset: KeyframeInterpPreset) => void;
}

interface TrackRow {
  id: string;
  label: string;
  scope: 'camera' | 'bone' | 'bbs';
  trackKey: string;
  frames: number[];
}

function refId(ref: SelectedKeyframeRef): string {
  return `${ref.scope}:${ref.trackKey}:${ref.frame}`;
}

/**
 * Dope Sheet View:
 * - Lists all keyframe tracks of the selected camera or model (bones + BBS property channels)
 * - Magnetic snap (S) to playhead & other keyframes, Shift-drag for 0.1f sub-tick precision
 * - Box Select (marquee) & Shift+Click multi-select for batch move / delete / interpolation preset
 * - Right-click any keyframe -> quick interpolation preset (Linear / Ease In-Out / Ease In / Ease Out / Overshoot / Step)
 */
export function DopeSheetView({
  editorMode,
  activeActor,
  activeClip,
  timeline,
  selectedBone,
  selectedKey,
  frame,
  safeLength,
  viewStart = 0,
  viewSpan = safeLength,
  snapEnabled = true,
  laneContainerRef,
  onSeek,
  onSelectBone,
  onSelectKey,
  onMoveBoneKey,
  onMoveCameraKey,
  onMoveBbsKey,
  onDeleteBbsKey,
  onDeleteKeyRefs,
  onApplyInterpPreset,
}: Props) {
  const [selectedRefs, setSelectedRefs] = useState<SelectedKeyframeRef[]>([]);
  const [snapGuideFrame, setSnapGuideFrame] = useState<number | null>(null);
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; targets: SelectedKeyframeRef[] } | null>(null);

  const selectedIdSet = useMemo(() => new Set(selectedRefs.map(refId)), [selectedRefs]);

  const rows: TrackRow[] = useMemo(() => {
    const out: TrackRow[] = [];
    if (editorMode === 'camera') {
      const camFrames = activeClip.transformTrack.keys.map((k) => activeClip.startFrame + k.frame);
      out.push(
        { id: 'cam-pos', label: 'Camera Position', scope: 'camera', trackKey: 'camera', frames: camFrames },
        { id: 'cam-rot', label: 'Camera Angle', scope: 'camera', trackKey: 'camera', frames: camFrames },
        { id: 'cam-fov', label: 'Camera FOV', scope: 'camera', trackKey: 'camera', frames: camFrames },
      );
    } else {
      const boneNames = new Set(timeline.tracks.map((t) => t.bone));
      if (selectedBone) boneNames.add(selectedBone);
      for (const bName of boneNames) {
        const tr = timeline.tracks.find((t) => t.bone === bName);
        out.push({
          id: `bone-${bName}`,
          label: `bone.${bName}`,
          scope: 'bone',
          trackKey: bName,
          frames: tr ? tr.keys.map((k) => k.frame) : [],
        });
      }

      const propTracks = activeActor.propertyTracks ?? {};
      for (const meta of BBS_CHANNEL_META) {
        const list = propTracks[meta.channel];
        const alwaysShow = ['x', 'y', 'z', 'yaw', 'action_clip', 'visible'].includes(meta.channel);
        if (!alwaysShow && (!list || list.length === 0)) continue;
        out.push({
          id: `bbs-${meta.channel}`,
          label: meta.label,
          scope: 'bbs',
          trackKey: meta.channel,
          frames: list ? list.map((k) => k.frame) : [],
        });
      }
    }
    return out;
  }, [editorMode, activeClip, timeline.tracks, selectedBone, activeActor.propertyTracks]);

  const span = Math.max(1, viewSpan);
  const frameToPct = (f: number) => ((f - viewStart) / span) * 100;

  // Listen for batch delete / interp preset commands from timeline toolbar or shortcuts
  const cmdRef = useRef({ selectedRefs, selectedKey, onDeleteKeyRefs, onDeleteBbsKey, onApplyInterpPreset });
  cmdRef.current = { selectedRefs, selectedKey, onDeleteKeyRefs, onDeleteBbsKey, onApplyInterpPreset };

  useEffect(() => {
    const onCmd = (ev: Event) => {
      const detail = (ev as CustomEvent<string | { type: string; presetId?: string }>).detail;
      const st = cmdRef.current;
      if (detail === 'delete-selected' && st.selectedRefs.length > 0) {
        if (st.onDeleteKeyRefs) {
          st.onDeleteKeyRefs(st.selectedRefs);
        } else {
          for (const r of st.selectedRefs) {
            if (r.scope === 'bbs') st.onDeleteBbsKey(r.trackKey as BbsTrackChannel, r.frame);
          }
        }
        setSelectedRefs([]);
      } else if (typeof detail === 'object' && detail.type === 'apply-interp-preset' && detail.presetId) {
        const preset = KEYFRAME_INTERP_PRESETS.find((p) => p.id === detail.presetId);
        if (!preset || !st.onApplyInterpPreset) return;
        const targets = st.selectedRefs.length > 0 ? st.selectedRefs : st.selectedKey ? [st.selectedKey] : [];
        if (targets.length > 0) st.onApplyInterpPreset(targets, preset);
      }
    };
    window.addEventListener('mcstudio:timeline-cmd', onCmd);
    return () => window.removeEventListener('mcstudio:timeline-cmd', onCmd);
  }, []);

  const collectSnapTargets = (excludeFrames: ReadonlySet<number>): number[] => {
    const targets = new Set<number>([0, Math.round(frame), safeLength]);
    for (const r of rows) {
      for (const f of r.frames) {
        if (!excludeFrames.has(f)) targets.add(f);
      }
    }
    return Array.from(targets);
  };

  const startKeyDrag = (
    e: ReactPointerEvent<HTMLButtonElement>,
    row: TrackRow,
    origFrame: number,
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const rect = laneContainerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;

    const clickedRef: SelectedKeyframeRef = { scope: row.scope, trackKey: row.trackKey, frame: origFrame };
    const clickedKey = refId(clickedRef);

    let activeSelection: SelectedKeyframeRef[];
    if (e.shiftKey) {
      const next = selectedIdSet.has(clickedKey)
        ? selectedRefs.filter((r) => refId(r) !== clickedKey)
        : [...selectedRefs, clickedRef];
      setSelectedRefs(next);
      activeSelection = next;
    } else if (!selectedIdSet.has(clickedKey)) {
      setSelectedRefs([clickedRef]);
      activeSelection = [clickedRef];
    } else {
      activeSelection = selectedRefs;
    }

    onSeek(origFrame);
    if (row.scope === 'bone') onSelectBone(row.trackKey);
    onSelectKey(clickedRef);

    // Deduplicate camera rows (all 3 camera rows share the same camera track)
    const dedupedMoving: SelectedKeyframeRef[] = [];
    const seen = new Set<string>();
    for (const r of activeSelection.length > 0 ? activeSelection : [clickedRef]) {
      const k = refId(r);
      if (!seen.has(k)) {
        seen.add(k);
        dedupedMoving.push({ ...r });
      }
    }

    const snapThreshold = snapEnabled ? Math.max(1, (7 / rect.width) * span) : 0;
    const snapTargets = collectSnapTargets(new Set(dedupedMoving.map((r) => r.frame)));
    let currentDelta = 0;

    const onMove = (ev: PointerEvent) => {
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const raw = Math.max(0, Math.min(safeLength, viewStart + ratio * span));
      let nextPrimary: number;
      if (ev.shiftKey) {
        // Shift-drag enables 0.1f sub-tick precision without snap
        nextPrimary = Math.round(raw * 10) / 10;
        setSnapGuideFrame(null);
      } else {
        const rounded = Math.round(raw);
        if (snapThreshold > 0) {
          const snapped = snapFrame(rounded, snapTargets, snapThreshold);
          nextPrimary = snapped.frame;
          setSnapGuideFrame(snapped.snappedTo);
        } else {
          nextPrimary = rounded;
          setSnapGuideFrame(null);
        }
      }

      const nextDelta = nextPrimary - origFrame;
      const stepDelta = nextDelta - currentDelta;
      if (Math.abs(stepDelta) < 0.05) return;

      // Sort order avoids overwriting neighboring selected keys during batch shift
      const ordered = [...dedupedMoving].sort((a, b) => (stepDelta > 0 ? b.frame - a.frame : a.frame - b.frame));
      for (const item of ordered) {
        const fromF = item.frame;
        const toF = Math.max(0, Math.min(safeLength, Number((fromF + stepDelta).toFixed(1))));
        if (Math.abs(toF - fromF) < 0.05) continue;
        if (item.scope === 'camera') {
          const fromLocal = Math.max(0, fromF - activeClip.startFrame);
          const toLocal = Math.max(0, toF - activeClip.startFrame);
          onMoveCameraKey(fromLocal, toLocal);
        } else if (item.scope === 'bone') {
          onMoveBoneKey(item.trackKey, fromF, toF);
        } else {
          onMoveBbsKey(item.trackKey as BbsTrackChannel, fromF, toF);
        }
        item.frame = toF;
      }

      currentDelta = nextDelta;
      setSelectedRefs(dedupedMoving.map((r) => ({ ...r })));
      onSeek(nextPrimary);
      onSelectKey({ scope: row.scope, trackKey: row.trackKey, frame: nextPrimary });
    };

    const onUp = () => {
      setSnapGuideFrame(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Box Select (Marquee) on empty dope sheet lanes
  const startMarquee = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const rect = laneContainerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const x1 = e.clientX - rect.left;
    const y1 = e.clientY - rect.top;
    if (!e.shiftKey) setSelectedRefs([]);
    const baseMap = new Map<string, SelectedKeyframeRef>(
      e.shiftKey ? selectedRefs.map((r) => [refId(r), r]) : [],
    );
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

      const hit = new Map(baseMap);
      rows.forEach((row, idx) => {
        const rowTop = idx * ROW_HEIGHT;
        const rowBot = rowTop + ROW_HEIGHT;
        if (rowBot < minY || rowTop > maxY) return;
        for (const kf of row.frames) {
          if (kf >= fStart && kf <= fEnd) {
            const ref: SelectedKeyframeRef = { scope: row.scope, trackKey: row.trackKey, frame: kf };
            hit.set(refId(ref), ref);
          }
        }
      });
      setSelectedRefs(Array.from(hit.values()));
    };
    const onUp = () => {
      setMarquee(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const openKeyContext = (e: ReactMouseEvent<HTMLButtonElement>, row: TrackRow, kf: number) => {
    e.preventDefault();
    e.stopPropagation();
    const clicked: SelectedKeyframeRef = { scope: row.scope, trackKey: row.trackKey, frame: kf };
    const targets = selectedIdSet.has(refId(clicked)) && selectedRefs.length > 0 ? selectedRefs : [clicked];
    if (!selectedIdSet.has(refId(clicked))) {
      setSelectedRefs([clicked]);
      onSelectKey(clicked);
    }
    setCtxMenu({ x: e.clientX, y: e.clientY, targets });
  };

  const playheadPct = `${frameToPct(Math.max(0, Math.min(safeLength, frame)))}%`;

  return (
    <div className="bbs-tl-grid" data-testid="timeline-dopesheet-view">
      {/* Track Labels */}
      <div>
        {rows.map((row, idx) => {
          const isSelected =
            (row.scope === 'bone' && row.trackKey === selectedBone) ||
            (selectedKey?.scope === row.scope && selectedKey.trackKey === row.trackKey);
          return (
            <div
              key={row.id}
              className={`bbs-tl-row-label${idx % 2 === 1 ? ' odd' : ''}${isSelected ? ' selected' : ''}`}
              onClick={() => {
                if (row.scope === 'bone') onSelectBone(row.trackKey);
                onSelectKey({ scope: row.scope, trackKey: row.trackKey, frame });
              }}
            >
              <span className="truncate">{row.label}</span>
              <span className="tabular" style={{ fontSize: 10, opacity: 0.75 }}>
                {row.frames.length}
              </span>
            </div>
          );
        })}
      </div>

      {/* Keyframe Lanes */}
      <div
        ref={laneContainerRef}
        style={{ position: 'relative', minWidth: 0, overflow: 'hidden' }}
        onPointerDown={startMarquee}
      >
        {rows.map((row, idx) => (
          <div key={row.id} className={`bbs-tl-row-lane${idx % 2 === 1 ? ' odd' : ''}`}>
            {row.frames.map((kf) => {
              const left = `${frameToPct(Math.max(0, Math.min(safeLength, kf)))}%`;
              const ref: SelectedKeyframeRef = { scope: row.scope, trackKey: row.trackKey, frame: kf };
              const active =
                selectedIdSet.has(refId(ref)) ||
                (selectedKey?.scope === row.scope &&
                  selectedKey.trackKey === row.trackKey &&
                  Math.abs(selectedKey.frame - kf) < 0.05);
              return (
                <button
                  key={`${row.id}-${kf}`}
                  type="button"
                  title={`${row.label} @ ${kf}f (우클릭: 보간 프리셋 · Shift+드래그: 0.1f)`}
                  className={`bbs-key-diamond${active ? ' selected' : ''}`}
                  style={{ left }}
                  onPointerDown={(e) => startKeyDrag(e, row, kf)}
                  onContextMenu={(e) => openKeyContext(e, row, kf)}
                />
              );
            })}
          </div>
        ))}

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
            ctxMenu.targets.length > 1
              ? `보간 프리셋 (${ctxMenu.targets.length}개 키프레임)`
              : `보간 프리셋 (@${ctxMenu.targets[0]?.frame ?? 0}f)`
          }
          data-testid="dopesheet-ctx-menu"
          items={[
            ...KEYFRAME_INTERP_PRESETS.map((preset) => ({
              id: preset.id,
              label: preset.label,
              onClick: () => onApplyInterpPreset?.(ctxMenu.targets, preset),
            })),
            {
              id: 'delete-keys',
              label:
                ctxMenu.targets.length > 1
                  ? `선택 키프레임 ${ctxMenu.targets.length}개 삭제`
                  : '키프레임 삭제',
              swatch: '#ef4444',
              onClick: () => {
                if (onDeleteKeyRefs) onDeleteKeyRefs(ctxMenu.targets);
                setSelectedRefs([]);
              },
            },
          ]}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </div>
  );
}
