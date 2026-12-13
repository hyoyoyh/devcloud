import { useEffect, useState, type PointerEvent as ReactPointerEvent } from 'react';

interface Props {
  value: number;
  onChange: (next: number) => void;
  prefix?: string;
  axis?: 'x' | 'y' | 'z';
  step?: number;
  min?: number;
  max?: number;
  precision?: number;
  disabled?: boolean;
  'data-testid'?: string;
}

/**
 * UI_SPEC.md NumericInput:
 * - 20px height, #0C0E11 bg, 1px #262B33 border, tabular-nums
 * - Supports horizontal mouse drag-scrubbing (Shift for 0.1x precision)
 * - XYZ 3-column inputs use R/G/B text colors (--axis-x / --axis-y / --axis-z)
 */
export function NumericInput({
  value,
  onChange,
  prefix,
  axis,
  step = 0.1,
  min = -Infinity,
  max = Infinity,
  precision = 2,
  disabled = false,
  'data-testid': testId,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(Number(value.toFixed(precision))));

  useEffect(() => {
    if (!editing) {
      setDraft(String(Number(value.toFixed(precision))));
    }
  }, [value, precision, editing]);

  const clamp = (n: number) => Math.max(min, Math.min(max, n));

  const commitDraft = (raw: string) => {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      onChange(clamp(parsed));
    } else {
      setDraft(String(Number(value.toFixed(precision))));
    }
  };

  const startScrub = (e: ReactPointerEvent<HTMLElement>) => {
    if (disabled || editing || e.button !== 0) return;
    const startX = e.clientX;
    const startVal = value;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!moved && Math.abs(dx) < 3) return;
      moved = true;
      const mult = ev.shiftKey ? 0.1 : ev.ctrlKey ? 5 : 1;
      const next = clamp(Number((startVal + dx * step * mult).toFixed(precision)));
      onChange(next);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const axisClass = axis ? ` ui-num-axis-${axis}` : '';

  return (
    <div className={`ui-num-wrap${axisClass}`}>
      {prefix ? (
        <span className="ui-num-prefix" onPointerDown={startScrub}>
          {prefix}
        </span>
      ) : null}
      <input
        type="text"
        inputMode="decimal"
        className="ui-num-input tabular"
        data-testid={testId}
        disabled={disabled}
        value={editing ? draft : String(Number(value.toFixed(precision)))}
        onPointerDown={startScrub}
        onFocus={(e) => {
          setEditing(true);
          setDraft(String(Number(value.toFixed(precision))));
          e.currentTarget.select();
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setEditing(false);
          commitDraft(draft);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commitDraft(draft);
            setEditing(false);
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setDraft(String(Number(value.toFixed(precision))));
            setEditing(false);
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}
