import { useRef } from 'react';
import { BEZIER_PRESETS, type BezierHandles } from '../timeline/model';

interface Props {
  handles: BezierHandles;
  onChange: (h: BezierHandles) => void;
}

// Plot: x 0..1 -> 16..136, value 0..1 -> 90..22 (room above/below for overshoot).
const X = (x: number) => 16 + 120 * x;
const Y = (y: number) => 90 - 68 * y;
const WIDTH = 152;
const HEIGHT = 112;

/** Compact cubic-bezier easing curve editor fitted for the docked timeline inspector. */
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
      const x = Math.min(1, Math.max(0, (px - 16) / 120));
      const y = Math.min(1.5, Math.max(-0.5, (90 - py) / 68));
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
        <rect x={X(0)} y={Y(1)} width={120} height={68} className="bezier-box" />
        <line x1={X(0)} y1={Y(0)} x2={X(1)} y2={Y(1)} className="bezier-diagonal" />
        <line x1={X(0)} y1={Y(0)} x2={X(x1)} y2={Y(y1)} className="bezier-arm" />
        <line x1={X(1)} y1={Y(1)} x2={X(x2)} y2={Y(y2)} className="bezier-arm" />
        <path
          d={`M${X(0)} ${Y(0)} C${X(x1)} ${Y(y1)} ${X(x2)} ${Y(y2)} ${X(1)} ${Y(1)}`}
          className="bezier-curve"
        />
        <circle cx={X(x1)} cy={Y(y1)} r={5} className="bezier-handle" data-testid="bezier-h1" onPointerDown={drag(0)} />
        <circle cx={X(x2)} cy={Y(y2)} r={5} className="bezier-handle" data-testid="bezier-h2" onPointerDown={drag(1)} />
      </svg>
      <div className="bezier-presets">
        {BEZIER_PRESETS.map((p) => (
          <button type="button" className="btn btn-xs" key={p.label} onClick={() => onChange(p.handles)}>
            {p.label}
          </button>
        ))}
      </div>
    </div>
  );
}
