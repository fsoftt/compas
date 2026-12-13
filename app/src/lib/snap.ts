import type { Pt } from './geometry';
import type { SnapMode } from './model';

export const snapSize = (mode: SnapMode): number => (mode === 'step' ? 1 : mode === 'half' ? 0.5 : 0);

export function snapValue(v: number, size: number): number {
  if (!size) return v;
  const r = Math.round(v / size) * size;
  return Object.is(r, -0) ? 0 : r;
}

export const snapPoint = (p: Pt, mode: SnapMode): Pt => {
  const s = snapSize(mode);
  return s ? { x: snapValue(p.x, s), y: snapValue(p.y, s) } : p;
};

/** Delta to apply to a group so that its anchor lands on the grid. */
export function snapDelta(anchor: Pt, dx: number, dy: number, mode: SnapMode): Pt {
  const s = snapSize(mode);
  if (!s) return { x: dx, y: dy };
  return { x: snapValue(anchor.x + dx, s) - anchor.x, y: snapValue(anchor.y + dy, s) - anchor.y };
}

/** Clamp to venue bounds. */
export const clampPoint = (p: Pt, w: number, h: number): Pt => ({
  x: Math.min(w, Math.max(0, p.x)),
  y: Math.min(h, Math.max(0, p.y)),
});
