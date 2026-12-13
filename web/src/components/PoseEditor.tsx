import type { PoseMap } from '../hooks/usePoseLoop';
import { IDENTITY_BONE, type Bone } from '../protocol/packets';

interface Props {
  pose: PoseMap;
  bone: string;
  sineMode: boolean;
  playing: boolean;
  disabled: boolean;
  onPose: (p: PoseMap) => void;
  onSineMode: (on: boolean) => void;
  onReset: () => void;
}

type Field = keyof Bone;
const ROTATION: { key: Field; axis: string; cls: string }[] = [
  { key: 'rx', axis: 'X', cls: 'ax-x' },
  { key: 'ry', axis: 'Y', cls: 'ax-y' },
  { key: 'rz', axis: 'Z', cls: 'ax-z' },
];
const POSITION: { key: Field; axis: string; cls: string }[] = [
  { key: 'px', axis: 'X', cls: 'ax-x' },
  { key: 'py', axis: 'Y', cls: 'ax-y' },
  { key: 'pz', axis: 'Z', cls: 'ax-z' },
];

/** Compact bone transform editor: label + slider + direct number input on a single row. */
export function PoseEditor({ pose, bone, sineMode, playing, disabled, onPose, onSineMode, onReset }: Props) {
  const current = pose[bone] ?? IDENTITY_BONE;
  const locked = disabled || sineMode || playing || !bone;

  const setField = (patch: Partial<Bone>) => {
    if (!bone) return;
    onPose({ ...pose, [bone]: { ...current, ...patch } });
  };

  const row = (key: Field, axis: string, cls: string, min: number, max: number, step: number) => {
    const val = current[key];
    return (
      <div className="axis" key={key}>
        <span className={`axis-label ${cls}`}>{axis}</span>
        <input
          type="range"
          aria-label={`${bone} ${key}`}
          data-testid={`slider-${key}`}
          min={min}
          max={max}
          step={step}
          value={Math.max(min, Math.min(max, val))}
          disabled={locked}
          onChange={(e) => setField({ [key]: Number(e.target.value) })}
        />
        <input
          type="number"
          className="input axis-num"
          aria-label={`${bone} ${key} 입력`}
          step={step}
          value={Number(val.toFixed(step < 0.5 ? 2 : 1))}
          disabled={locked}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n)) setField({ [key]: n });
          }}
        />
      </div>
    );
  };

  return (
    <div className="pane-section">
      <div className="pane-header">
        <span className="truncate">{bone || '본 미선택'}</span>
        <div className="header-actions">
          <label className="toggle compact-toggle" title="자동 사인파 테스트">
            <input type="checkbox" checked={sineMode} onChange={(e) => onSineMode(e.target.checked)} />
            사인파
          </label>
          <button type="button" className="btn btn-xs" disabled={disabled} onClick={onReset}>
            리셋
          </button>
        </div>
      </div>

      <div className="pane-body">
        <div className="prop-group-title">회전 (°)</div>
        {ROTATION.map(({ key, axis, cls }) => row(key, axis, cls, -180, 180, 0.5))}

        <div className="prop-group-title">위치 (px)</div>
        {POSITION.map(({ key, axis, cls }) => row(key, axis, cls, -16, 16, 0.25))}

        <div className="prop-group-title">스케일 (×)</div>
        <div className="axis">
          <span className="axis-label">S</span>
          <input
            type="range"
            aria-label={`${bone} 스케일`}
            data-testid="slider-scale"
            min={0.1}
            max={3}
            step={0.05}
            value={Math.max(0.1, Math.min(3, current.sx))}
            disabled={locked}
            onChange={(e) => {
              const s = Number(e.target.value);
              setField({ sx: s, sy: s, sz: s });
            }}
          />
          <input
            type="number"
            className="input axis-num"
            aria-label={`${bone} 스케일 입력`}
            min={0.01}
            step={0.05}
            value={Number(current.sx.toFixed(2))}
            disabled={locked}
            onChange={(e) => {
              const s = Number(e.target.value);
              if (Number.isFinite(s) && s > 0) setField({ sx: s, sy: s, sz: s });
            }}
          />
        </div>
      </div>
    </div>
  );
}
