import { useEffect } from 'react';

export interface ContextMenuItem {
  id: string;
  label: string;
  swatch?: string;
  disabled?: boolean;
  separatorBefore?: boolean;
  onClick: () => void;
}

interface Props {
  x: number;
  y: number;
  title?: string;
  items: readonly ContextMenuItem[];
  onClose: () => void;
  'data-testid'?: string;
}

/**
 * UI_SPEC.md ContextMenu:
 * #14171B bg, 1px #262B33 border, 22px item height, #0084FF hover bg, 0px radius.
 */
export function ContextMenu({ x, y, title, items, onClose, 'data-testid': testId }: Props) {
  useEffect(() => {
    const onDown = () => onClose();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const clampedX = Math.min(x, Math.max(8, window.innerWidth - 180));
  const clampedY = Math.min(y, Math.max(8, window.innerHeight - (items.length * 22 + 32)));

  return (
    <div
      className="ui-ctx-menu"
      style={{ left: clampedX, top: clampedY }}
      data-testid={testId}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {title ? <div className="ui-ctx-title">{title}</div> : null}
      {items.map((item) => (
        <div key={item.id}>
          {item.separatorBefore ? <div className="ui-ctx-sep" /> : null}
          <button
            type="button"
            className="ui-ctx-item"
            disabled={item.disabled}
            onClick={() => {
              item.onClick();
              onClose();
            }}
          >
            {item.swatch ? <span className="ui-ctx-swatch" style={{ background: item.swatch }} /> : null}
            <span>{item.label}</span>
          </button>
        </div>
      ))}
    </div>
  );
}
