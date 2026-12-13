import type { ReactNode } from 'react';

interface Props {
  label: string;
  shortcut?: string;
  placement?: 'top' | 'bottom';
  children: ReactNode;
}

/**
 * UI_SPEC.md IconTooltip:
 * Renders NeoDunggeunmo 11px tooltip (#080A0D bg, 1px #262B33 border)
 * directly above (or below) the wrapped icon button on hover/focus.
 */
export function IconTooltip({ label, shortcut, placement = 'top', children }: Props) {
  return (
    <span className={`icon-tip-wrap${placement === 'bottom' ? ' tip-bottom' : ''}`}>
      {children}
      <span className="icon-tip-bubble pixel-font" role="tooltip">
        <span>{label}</span>
        {shortcut ? <span className="icon-tip-key">{shortcut}</span> : null}
      </span>
    </span>
  );
}
