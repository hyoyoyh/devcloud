import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Bone, CameraPose } from '../../protocol/packets';
import { applyCurveEasing } from '../../studio/bbsEvaluator';
import type { CameraClip, EditorMode, GraphCurveMode, GraphKeyMeta } from '../../studio/types';
import type { Timeline as TimelineData } from '../../timeline/model';

const CURVE_MODES: ReadonlyArray<{ value: GraphCurveMode; label: string }> = [
  { value: 'constant', label: 'Constant' },
  { value: 'linear', label: 'Linear' },
  { value: 'auto_bezier', label: 'Auto-Bezier' },
  { value: 'free_bezier', label: 'Free-Bezier' },
  { value: 'ease_in', label: 'Ease-In' },
  { value: 'ease_out', label: 'Ease-Out' },
  { value: 'ease_in_out', label: 'Ease-In/Out' },
];

const CAMERA_CHANNELS: ReadonlyArray<{ key: keyof CameraPose; label: string; color: string }> = [
  { key: 'x', label: 'Pos X', color: '#E05252' },
  { key: 'y', label: 'Pos Y', color: '#4CAF50' },
  { key: 'z', label: 'Pos Z', color: '#3B82F6' },
  { key: 'yaw', label: 'Yaw', color: '#FF8800' },
  { key: 'pitch', label: 'Pitch', color: '#00B894' },
  { key: 'roll', label: 'Roll', color: '#8E44AD' },
  { key: 'fov', label: 'FOV', color: '#00A8FF' },
];

const BONE_CHANNELS: ReadonlyArray<{ key: keyof Bone; label: string; color: string }> = [
  { key: 'rx', label: 'Rot X', color: '#E05252' },
  { key: 'ry', label: 'Rot Y', color: '#4CAF50' },
  { key: 'rz', label: 'Rot Z', color: '#3B82F6' },
  { key: 'px', label: 'Pos X', color: '#FF8800' },
  { key: 'py', label: 'Pos Y', color: '#00B894' },
  { key: 'pz', label: 'Pos Z', color: '#00A8FF' },
];

interface Point {
  frame: number;
  value: number;
  metaKey: string;
}

interface Props {
  editorMode: EditorMode;
  activeClip: CameraClip;
  timeline: TimelineData;
  selectedBone: string;
  graphMeta: Record<string, GraphKeyMeta>;
  frame: number;
  safeLength: number;
  onUpdateCameraKeyValue: (localFrame: number, field: keyof CameraPose, value: number) => void;
  onUpdateBoneKeyValue: (bone: string, frame: number, field: keyof Bone, value: number) => void;
  onUpdateGraphMeta: (key: string, meta: GraphKeyMeta) => void;
}

/**
 * Interactive SVG Graph Editor:
 * Renders Constant, Linear, Auto-Bezier, Free-Bezier, Ease-In, Ease-Out, Ease-In/Out curves
 * with draggable keyframe points and Bezier tangent handles.
 */
export function GraphView({
  editorMode,
  activeClip,
  timeline,
  selectedBone,
  graphMeta,
  frame,
  safeLength,
  onUpdateCameraKeyValue,
  onUpdateBoneKeyValue,
  onUpdateGraphMeta,
}: Props) {
  const channels = editorMode === 'camera' ? CAMERA_CHANNELS : BONE_CHANNELS;
  const [channel, setChannel] = useState<string>(channels[0].key);
  const [selectedMetaKey, setSelectedMetaKey] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!channels.some((c) => c.key === channel)) {
      setChannel(channels[0].key);
    }
  }, [channels, channel]);

  const activeCh = channels.find((c) => c.key === channel) ?? channels[0];

  const points: Point[] = useMemo(() => {
    if (editorMode === 'camera') {
      return activeClip.transformTrack.keys.map((k) => ({
        frame: activeClip.startFrame + k.frame,
        value: k.pose[activeCh.key as keyof CameraPose],
        metaKey: `cam:${activeCh.key}@${k.frame}`,
      }));
    }
    const tr = timeline.tracks.find((t) => t.bone === selectedBone);
    if (!tr) return [];
    return tr.keys.map((k) => ({
      frame: k.frame,
      value: k.value[activeCh.key as keyof Bone],
      metaKey: `bone:${selectedBone}:${activeCh.key}@${k.frame}`,
    }));
  }, [editorMode, activeClip, timeline.tracks, selectedBone, activeCh.key]);

  const { minV, maxV } = useMemo(() => {
    if (points.length === 0) return { minV: -90, maxV: 90 };
    let lo = Math.min(...points.map((p) => p.value));
    let hi = Math.max(...points.map((p) => p.value));
    if (hi - lo < 10) {
      lo -= 10;
      hi += 10;
    } else {
      const pad = (hi - lo) * 0.18;
      lo -= pad;
      hi += pad;
    }
    return { minV: lo, maxV: hi };
  }, [points]);

  const W = 600;
  const H = 160;
  const toX = (f: number) => (Math.max(0, Math.min(safeLength, f)) / safeLength) * W;
  const toY = (v: number) => H - ((v - minV) / Math.max(0.001, maxV - minV)) * (H - 16) - 8;
  const fromY = (py: number) => minV + ((H - 8 - py) / (H - 16)) * (maxV - minV);

  const getMeta = (mk: string): GraphKeyMeta =>
    graphMeta[mk] ?? { mode: 'auto_bezier', inTangent: [-8, 0], outTangent: [8, 0] };

  const activeKey = selectedMetaKey ?? points[0]?.metaKey ?? null;
  const activeMeta = activeKey ? getMeta(activeKey) : null;

  // Build SVG path across all segments
  const pathD = useMemo(() => {
    if (points.length === 0) return '';
    if (points.length === 1) return `M 0 ${toY(points[0].value)} L ${W} ${toY(points[0].value)}`;
    const segs: string[] = [`M ${toX(points[0].frame)} ${toY(points[0].value)}`];
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      const ma = getMeta(a.metaKey);
      const mb = getMeta(b.metaKey);
      const ay = toY(a.value);
      const bx = toX(b.frame);
      const by = toY(b.value);

      if (ma.mode === 'constant') {
        segs.push(`L ${bx} ${ay} L ${bx} ${by}`);
      } else if (ma.mode === 'linear') {
        segs.push(`L ${bx} ${by}`);
      } else if (ma.mode === 'free_bezier') {
        const c1x = toX(a.frame + ma.outTangent[0]);
        const c1y = toY(a.value + ma.outTangent[1]);
        const c2x = toX(b.frame + mb.inTangent[0]);
        const c2y = toY(b.value + mb.inTangent[1]);
        segs.push(`C ${c1x} ${c1y}, ${c2x} ${c2y}, ${bx} ${by}`);
      } else {
        // Sample easing curve smoothly (auto_bezier, ease_in, ease_out, ease_in_out)
        const steps = 16;
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const e = applyCurveEasing(t, ma.mode);
          const fx = a.frame + (b.frame - a.frame) * t;
          const vy = a.value + (b.value - a.value) * e;
          segs.push(`L ${toX(fx)} ${toY(vy)}`);
        }
      }
    }
    return segs.join(' ');
  }, [points, graphMeta, safeLength, minV, maxV]);

  const dragPointValue = (e: ReactPointerEvent<SVGRectElement>, pt: Point) => {
    e.stopPropagation();
    setSelectedMetaKey(pt.metaKey);
    const svg = svgRef.current;
    if (!svg) return;

    const onMove = (ev: PointerEvent) => {
      const rect = svg.getBoundingClientRect();
      const relY = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * H;
      const nextVal = Number(fromY(relY).toFixed(2));
      if (editorMode === 'camera') {
        onUpdateCameraKeyValue(Math.max(0, pt.frame - activeClip.startFrame), activeCh.key as keyof CameraPose, nextVal);
      } else {
        onUpdateBoneKeyValue(selectedBone, pt.frame, activeCh.key as keyof Bone, nextVal);
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const dragTangent = (e: ReactPointerEvent<SVGRectElement>, pt: Point, side: 'in' | 'out') => {
    e.stopPropagation();
    const svg = svgRef.current;
    if (!svg) return;
    const cur = getMeta(pt.metaKey);

    const onMove = (ev: PointerEvent) => {
      const rect = svg.getBoundingClientRect();
      const relX = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * W;
      const relY = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * H;
      const targetFrame = (relX / W) * safeLength;
      const targetVal = fromY(relY);
      const dt = Number((targetFrame - pt.frame).toFixed(2));
      const dv = Number((targetVal - pt.value).toFixed(2));
      onUpdateGraphMeta(pt.metaKey, {
        ...cur,
        mode: 'free_bezier',
        inTangent: side === 'in' ? [Math.min(-1, dt), dv] : cur.inTangent,
        outTangent: side === 'out' ? [Math.max(1, dt), dv] : cur.outTangent,
      });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '152px minmax(0, 1fr)', background: 'var(--bg-base)' }}
      data-testid="timeline-graph-view"
    >
      {/* Left Channel + Curve Mode Sidebar */}
      <div style={{ borderRight: '1px solid var(--border-hairline)', background: 'var(--bg-panel)', display: 'flex', flexDirection: 'column', overflowY: 'auto' }}>
        {channels.map((ch) => (
          <button
            key={ch.key}
            type="button"
            className={`bbs-list-row${ch.key === activeCh.key ? ' active' : ''}`}
            style={{ width: '100%', border: 'none', borderBottom: '1px solid var(--border-hairline)', textAlign: 'left' }}
            onClick={() => setChannel(ch.key)}
          >
            <span style={{ width: 8, height: 8, background: ch.color, flexShrink: 0 }} />
            <span className="truncate">{ch.label}</span>
          </button>
        ))}

        <div className="bbs-section-title">Curve Mode</div>
        <div style={{ padding: 4 }}>
          <select
            className="bbs-select"
            data-testid="graph-curve-mode"
            disabled={!activeKey}
            value={activeMeta?.mode ?? 'auto_bezier'}
            onChange={(e) => {
              if (!activeKey || !activeMeta) return;
              onUpdateGraphMeta(activeKey, { ...activeMeta, mode: e.target.value as GraphCurveMode });
            }}
          >
            {CURVE_MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Right Interactive SVG Graph */}
      <div style={{ position: 'relative', minWidth: 0, minHeight: 0, overflow: 'hidden' }}>
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ width: '100%', height: '100%', display: 'block' }}>
          {/* Grid lines */}
          {[0.25, 0.5, 0.75].map((r) => (
            <line key={r} x1={0} y1={H * r} x2={W} y2={H * r} stroke="#262B33" strokeWidth="1" />
          ))}

          {/* Playhead */}
          <line x1={toX(frame)} y1={0} x2={toX(frame)} y2={H} stroke="#0084FF" strokeWidth="1.5" />

          {/* Curve */}
          {pathD ? <path d={pathD} fill="none" stroke={activeCh.color} strokeWidth="2" /> : null}

          {/* Bezier tangent handles + Key nodes */}
          {points.map((pt) => {
            const px = toX(pt.frame);
            const py = toY(pt.value);
            const isSel = pt.metaKey === activeKey;
            const meta = getMeta(pt.metaKey);
            const inX = toX(pt.frame + meta.inTangent[0]);
            const inY = toY(pt.value + meta.inTangent[1]);
            const outX = toX(pt.frame + meta.outTangent[0]);
            const outY = toY(pt.value + meta.outTangent[1]);
            return (
              <g key={pt.metaKey}>
                {isSel && (
                  <>
                    <line x1={px} y1={py} x2={inX} y2={inY} stroke="#6C7582" strokeWidth="1" />
                    <line x1={px} y1={py} x2={outX} y2={outY} stroke="#6C7582" strokeWidth="1" />
                    <rect
                      x={inX - 3}
                      y={inY - 3}
                      width={6}
                      height={6}
                      fill="#FFFFFF"
                      stroke="#0084FF"
                      style={{ cursor: 'move' }}
                      onPointerDown={(e) => dragTangent(e, pt, 'in')}
                    />
                    <rect
                      x={outX - 3}
                      y={outY - 3}
                      width={6}
                      height={6}
                      fill="#FFFFFF"
                      stroke="#0084FF"
                      style={{ cursor: 'move' }}
                      onPointerDown={(e) => dragTangent(e, pt, 'out')}
                    />
                  </>
                )}
                <rect
                  x={px - 4}
                  y={py - 4}
                  width={8}
                  height={8}
                  fill={isSel ? '#0084FF' : '#FFFFFF'}
                  stroke="#080A0D"
                  style={{ cursor: 'ns-resize' }}
                  onPointerDown={(e) => dragPointValue(e, pt)}
                />
              </g>
            );
          })}
        </svg>

        {points.length === 0 && (
          <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: 'var(--text-muted)', pointerEvents: 'none' }}>
            선택된 트랙에 키프레임이 없습니다.
          </div>
        )}
      </div>
    </div>
  );
}
