import { useRef } from 'react';
import { BEZIER_PRESETS, type BezierHandles } from '../timeline/model';

interface Props {
  handles: BezierHandles;
  onChange: (h: BezierHandles) => void;
}

// Plot: x 0..1 -> 20..140, value 0..1 -> 150..50. The viewBox has room above and below for overshoot (y in -0.5..1.5).
const X = (x: number) => 20 + 120 * x;
const Y = (y: number) => 150 - 100 * y;
const WIDTH = 160;
const HEIGHT = 200;

/** Drag the two control points of the easing curve (CSS cubic-bezier). x stays in 0..1, y may overshoot. */
export function BezierEditor({ handles, onChange }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const [x1, y1, x2, y2] = handles;

  const drag = (which: 0 | 1) => (e: React.PointerEvent<SVGCircleElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const rect = svg.current?.getBoundingClientRect();
      if (!rect) return;
      const px = ((ev.clientX - rect.left) / rect.width) * WIDTH;
      const py = ((ev.clientY - rect.top) / rect.height) * HEIGHT;
      const x = Math.min(1, Math.max(0, (px - 20) / 120));
      const y = Math.min(1.5, Math.max(-0.5, (150 - py) / 100));
      const r = (v: number) => Math.round(v * 100) / 100;
      onChange(which === 0 ? [r(x), r(y), x2, y2] : [x1, y1, r(x), r(y)]);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className="bezier">
      <svg ref={svg} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width={WIDTH} height={HEIGHT} data-testid="bezier-editor">
        <rect x={X(0)} y={Y(1)} width={120} height={100} className="bezier-box" />
        <line x1={X(0)} y1={Y(0)} x2={X(1)} y2={Y(1)} className="bezier-diagonal" />
        <line x1={X(0)} y1={Y(0)} x2={X(x1)} y2={Y(y1)} className="bezier-arm" />
        <line x1={X(1)} y1={Y(1)} x2={X(x2)} y2={Y(y2)} className="bezier-arm" />
        <path
          d={`M${X(0)} ${Y(0)} C${X(x1)} ${Y(y1)} ${X(x2)} ${Y(y2)} ${X(1)} ${Y(1)}`}
          className="bezier-curve"
        />
        <circle cx={X(x1)} cy={Y(y1)} r={6} className="bezier-handle" data-testid="bezier-h1" onPointerDown={drag(0)} />
        <circle cx={X(x2)} cy={Y(y2)} r={6} className="bezier-handle" data-testid="bezier-h2" onPointerDown={drag(1)} />
      </svg>
      <div className="bezier-presets">
        {BEZIER_PRESETS.map((p) => (
          <button type="button" key={p.label} onClick={() => onChange(p.handles)}>
            {p.label}
          </button>
        ))}
        <code>
          {handles.map((v) => v.toFixed(2)).join(', ')}
        </code>
      </div>
    </div>
  );
}
