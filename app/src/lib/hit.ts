import { pointInRect, type Pt, type Rect } from './geometry';
import { worldToScreen, type View } from './viewport';

/** Id of the nearest dot within `radiusPx` screen pixels of (sx, sy). Works with rotated views. */
export function hitTest(
  positions: Record<string, Pt>,
  view: View,
  sx: number,
  sy: number,
  radiusPx: number,
  order?: string[],
): string | null {
  let best: string | null = null;
  let bestD = radiusPx;
  for (const id of order ?? Object.keys(positions)) {
    const p = positions[id];
    if (!p) continue;
    const s = worldToScreen(view, p.x, p.y);
    const d = Math.hypot(s.x - sx, s.y - sy);
    if (d <= bestD) {
      bestD = d;
      best = id;
    }
  }
  return best;
}

/** Ids whose position lies inside a world-space rect. */
export function idsInRect(positions: Record<string, Pt>, r: Rect): string[] {
  return Object.keys(positions).filter((id) => pointInRect(positions[id], r));
}

/** Ids inside a screen-space rect (so a marquee drawn on a rotated view selects what looks enclosed). */
export function idsInScreenRect(positions: Record<string, Pt>, view: View, r: Rect): string[] {
  return Object.keys(positions).filter((id) => {
    const s = worldToScreen(view, positions[id].x, positions[id].y);
    return pointInRect(s, r);
  });
}

/** Index of the nearest handle within radiusPx screen pixels, or -1. */
export function hitHandle(handles: Pt[], view: View, sx: number, sy: number, radiusPx: number): number {
  let best = -1;
  let bestD = radiusPx;
  handles.forEach((h, i) => {
    const s = worldToScreen(view, h.x, h.y);
    const d = Math.hypot(s.x - sx, s.y - sy);
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** Offsets in css px for the selection handles. */
export const ROT_HANDLE_OFFSET = 38;
export const SCALE_HANDLE_OFFSET = 16;

/** World positions of the rotate (above the box) and scale (bottom-right corner) handles. */
export function selectionHandles(r: Rect, view: View): { rotate: Pt; scale: Pt } {
  return {
    rotate: { x: r.x + r.w / 2, y: r.y - ROT_HANDLE_OFFSET / view.scale },
    scale: {
      x: r.x + r.w + SCALE_HANDLE_OFFSET / view.scale,
      y: r.y + r.h + SCALE_HANDLE_OFFSET / view.scale,
    },
  };
}
