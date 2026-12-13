import { useCallback, useState, type PointerEvent } from 'react';

export interface PaneSizes {
  left: number;
  right: number;
  bottom: number;
}

const DEFAULTS: PaneSizes = { left: 240, right: 260, bottom: 240 };
const LIMITS = {
  left: [180, 420],
  right: [220, 440],
  bottom: [160, 420],
} as const;

const clamp = (v: number, [min, max]: readonly [number, number]) => Math.max(min, Math.min(max, v));

/** Pointer-drag resize state for the left sidebar (240px), right inspector (260px) and bottom timeline (240px). */
export function usePaneResize() {
  const [sizes, setSizes] = useState<PaneSizes>(DEFAULTS);

  const startResize = useCallback(
    (which: keyof PaneSizes) => (e: PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const target = e.currentTarget;
      target.setPointerCapture(e.pointerId);
      const startX = e.clientX;
      const startY = e.clientY;
      const initial = sizes[which];

      const onMove = (ev: globalThis.PointerEvent) => {
        setSizes((prev) => {
          if (which === 'left') return { ...prev, left: clamp(initial + (ev.clientX - startX), LIMITS.left) };
          if (which === 'right') return { ...prev, right: clamp(initial - (ev.clientX - startX), LIMITS.right) };
          return { ...prev, bottom: clamp(initial - (ev.clientY - startY), LIMITS.bottom) };
        });
      };
      const onUp = () => {
        target.releasePointerCapture(e.pointerId);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [sizes],
  );

  return { sizes, startResize };
}
