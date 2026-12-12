import { useState } from 'react';
import { HUMANOID_BONES, type PoseMap } from '../hooks/usePoseLoop';
import { BONE_NAME, IDENTITY_BONE, Target, type Bone } from '../protocol/packets';

interface Props {
  pose: PoseMap;
  /** Bone being edited (chosen in the outliner, or with the chips when no model is loaded). */
  bone: string;
  /** Show the humanoid / custom-name chips; hidden while the outliner lists the bones of a loaded model. */
  showChips: boolean;
  target: Target;
  sineMode: boolean;
  /** Timeline playback drives the pose: manual editing is locked. */
  playing: boolean;
  disabled: boolean;
  onPose: (p: PoseMap) => void;
  onBone: (bone: string) => void;
  onTarget: (t: Target) => void;
  onSineMode: (on: boolean) => void;
  onReset: () => void;
}

type Field = keyof Bone;
const ROTATION: { key: Field; label: string }[] = [
  { key: 'rx', label: '회전 X' },
  { key: 'ry', label: '회전 Y' },
  { key: 'rz', label: '회전 Z' },
];
const POSITION: { key: Field; label: string }[] = [
  { key: 'px', label: '위치 X' },
  { key: 'py', label: '위치 Y' },
  { key: 'pz', label: '위치 Z' },
];

export function PoseEditor({
  pose,
  bone,
  showChips,
  target,
  sineMode,
  playing,
  disabled,
  onPose,
  onBone,
  onTarget,
  onSineMode,
  onReset,
}: Props) {
  const [customBones, setCustomBones] = useState<string[]>([]);
  const [newBone, setNewBone] = useState('');
  const current = pose[bone] ?? IDENTITY_BONE;
  const locked = disabled || sineMode || playing || !bone;

  const setField = (patch: Partial<Bone>) => onPose({ ...pose, [bone]: { ...current, ...patch } });
  const addBone = () => {
    const name = newBone.trim();
    if (!BONE_NAME.test(name)) return;
    if (!customBones.includes(name) && !(HUMANOID_BONES as readonly string[]).includes(name)) {
      setCustomBones([...customBones, name]);
    }
    onBone(name);
    setNewBone('');
  };

  const slider = (key: Field, label: string, min: number, max: number, step: number, unit: string) => (
    <div className="axis" key={key}>
      <span className="axis-label">{label}</span>
      <input
        type="range"
        aria-label={`${bone} ${label}`}
        data-testid={`slider-${key}`}
        min={min}
        max={max}
        step={step}
        value={current[key]}
        disabled={locked}
        onChange={(e) => setField({ [key]: Number(e.target.value) })}
      />
      <span className="axis-value">
        {current[key].toFixed(step < 0.5 ? 2 : 1)}
        {unit}
      </span>
    </div>
  );

  return (
    <section className="card">
      <h2>본 포즈</h2>
      <div className="row">
        <label>
          대상{' '}
          <select data-testid="target-select" value={target} onChange={(e) => onTarget(Number(e.target.value) as Target)}>
            <option value={Target.SELECTED}>선택된 엔티티 (/mcsb select)</option>
            <option value={Target.PLAYER}>내 플레이어</option>
          </select>
        </label>
        <label className="toggle">
          <input type="checkbox" checked={sineMode} onChange={(e) => onSineMode(e.target.checked)} />
          자동 사인파 테스트
        </label>
        <button type="button" disabled={disabled} onClick={onReset}>
          포즈 리셋
        </button>
      </div>

      <h3 className="bone-title">
        {bone || '본을 선택하세요'}
      </h3>
      {showChips && (
      <div className="chips" role="tablist" aria-label="본 선택">
        {[...HUMANOID_BONES, ...customBones].map((name) => (
          <button
            type="button"
            role="tab"
            key={name}
            aria-selected={bone === name}
            className={`chip${bone === name ? ' active' : ''}${pose[name] ? ' edited' : ''}`}
            onClick={() => onBone(name)}
          >
            {name}
          </button>
        ))}
        <span className="chip-add">
          <input
            placeholder="bbmodel 본 이름"
            value={newBone}
            onChange={(e) => setNewBone(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addBone()}
          />
          <button type="button" onClick={addBone} disabled={!BONE_NAME.test(newBone.trim())}>
            추가
          </button>
        </span>
      </div>
      )}

      {ROTATION.map(({ key, label }) => slider(key, label, -180, 180, 0.5, '°'))}
      {POSITION.map(({ key, label }) => slider(key, label, -16, 16, 0.25, 'px'))}
      <div className="axis">
        <span className="axis-label">스케일</span>
        <input
          type="range"
          aria-label={`${bone} 스케일`}
          data-testid="slider-scale"
          min={0.1}
          max={3}
          step={0.05}
          value={current.sx}
          disabled={locked}
          onChange={(e) => {
            const s = Number(e.target.value);
            setField({ sx: s, sy: s, sz: s });
          }}
        />
        <span className="axis-value">×{current.sx.toFixed(2)}</span>
      </div>
      {disabled && <p className="muted">모드에 연결되면 편집할 수 있습니다.</p>}
    </section>
  );
}
