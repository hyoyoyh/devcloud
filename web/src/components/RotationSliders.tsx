import type { Rotation } from '../hooks/useRotationLoop';
import { Target } from '../protocol/packets';

interface Props {
  rotation: Rotation;
  target: Target;
  sineMode: boolean;
  disabled: boolean;
  onRotation: (r: Rotation) => void;
  onTarget: (t: Target) => void;
  onSineMode: (on: boolean) => void;
}

const AXES: { key: keyof Rotation; label: string; hint: string }[] = [
  { key: 'x', label: 'X', hint: 'pitch' },
  { key: 'y', label: 'Y', hint: 'yaw' },
  { key: 'z', label: 'Z', hint: 'roll' },
];

export function RotationSliders({ rotation, target, sineMode, disabled, onRotation, onTarget, onSineMode }: Props) {
  return (
    <section className="card">
      <h2>머리 회전</h2>
      <div className="row">
        <label>
          대상{' '}
          <select value={target} onChange={(e) => onTarget(Number(e.target.value) as Target)}>
            <option value={Target.ARMOR_STAND}>갑옷 거치대 (X/Y/Z)</option>
            <option value={Target.PLAYER}>플레이어 (X/Y, Z 무시)</option>
          </select>
        </label>
        <label className="toggle">
          <input type="checkbox" checked={sineMode} onChange={(e) => onSineMode(e.target.checked)} />
          자동 사인파 테스트
        </label>
        <button type="button" disabled={sineMode} onClick={() => onRotation({ x: 0, y: 0, z: 0 })}>
          초기화
        </button>
      </div>
      {AXES.map(({ key, label, hint }) => {
        const ignored = target === Target.PLAYER && key === 'z';
        return (
          <div className={`axis${ignored ? ' ignored' : ''}`} key={key}>
            <span className="axis-label">
              {label} <span className="muted">{hint}</span>
            </span>
            <input
              type="range"
              aria-label={`${label} 회전`}
              data-testid={`slider-${key}`}
              min={-180}
              max={180}
              step={0.5}
              value={rotation[key]}
              disabled={disabled || sineMode}
              onChange={(e) => onRotation({ ...rotation, [key]: Number(e.target.value) })}
            />
            <span className="axis-value">{rotation[key].toFixed(1)}°</span>
          </div>
        );
      })}
      {disabled && <p className="muted">모드에 연결되면 슬라이더가 활성화됩니다.</p>}
    </section>
  );
}
