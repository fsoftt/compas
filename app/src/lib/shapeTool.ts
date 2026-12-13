import { dist, type Pt } from './geometry';
import type { SnapMode } from './model';
import { clampPoint, snapPoint } from './snap';
import {
  arcShape,
  autoGrid,
  circleShape,
  gridShape,
  lineEnd,
  lineShape,
  radiusForSpacing,
  spacingForRadius,
} from './shapes';

export type ShapeKind = 'line' | 'block' | 'arc' | 'circle';

export interface ShapeState {
  kind: ShapeKind;
  /** Control points: line [a,b]; block [center]; arc [a,mid,c]; circle [center, edge]. */
  pts: Pt[];
  rows: number;
  cols: number;
  spacing: number;
}

/** Initial shape centered on `c` for n performers. */
export function defaultShape(kind: ShapeKind, c: Pt, n: number, spacing = 2): ShapeState {
  const { rows, cols } = autoGrid(n);
  const half = (spacing * Math.max(1, n - 1)) / 2;
  switch (kind) {
    case 'line':
      return {
        kind,
        pts: [
          { x: c.x - half, y: c.y },
          { x: c.x + half, y: c.y },
        ],
        rows,
        cols,
        spacing,
      };
    case 'block':
      return { kind, pts: [c], rows, cols, spacing };
    case 'arc':
      return {
        kind,
        pts: [
          { x: c.x - half, y: c.y },
          { x: c.x, y: c.y - half * 0.4 },
          { x: c.x + half, y: c.y },
        ],
        rows,
        cols,
        spacing,
      };
    case 'circle': {
      const r = Math.max(spacing, radiusForSpacing(spacing, n));
      return { kind, pts: [c, { x: c.x, y: c.y - r }], rows, cols, spacing };
    }
  }
}

/** Target positions for n performers. */
export function shapePoints(s: ShapeState, n: number): Pt[] {
  switch (s.kind) {
    case 'line':
      return lineShape(s.pts[0], s.pts[1], n);
    case 'block':
      return gridShape(s.pts[0], s.rows, s.cols, s.spacing, n);
    case 'arc':
      return arcShape(s.pts[0], s.pts[1], s.pts[2], n);
    case 'circle': {
      const [c, e] = s.pts;
      return circleShape(c, dist(c, e), n, Math.atan2(e.y - c.y, e.x - c.x));
    }
  }
}

/** Draggable handles of the shape. */
export const controlPoints = (s: ShapeState): Pt[] => s.pts;

export function moveControl(s: ShapeState, idx: number, p: Pt): ShapeState {
  const pts = s.pts.map((q, i) => (i === idx ? { ...p } : q));
  return { ...s, pts };
}

/** Current spacing between neighbours, derived from geometry where the shape defines it. */
export function currentSpacing(s: ShapeState, n: number): number {
  switch (s.kind) {
    case 'line':
      return n < 2 ? s.spacing : dist(s.pts[0], s.pts[1]) / (n - 1);
    case 'circle':
      return spacingForRadius(dist(s.pts[0], s.pts[1]), n);
    default:
      return s.spacing;
  }
}

/** Change the interval between performers, keeping the shape's anchor. */
export function setSpacing(s: ShapeState, spacing: number, n: number): ShapeState {
  if (!(spacing > 0)) return s;
  switch (s.kind) {
    case 'line': {
      const [a, b] = s.pts;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      return { ...s, spacing, pts: [a, lineEnd(a, ang, spacing, n)] };
    }
    case 'circle': {
      const [c, e] = s.pts;
      const ang = Math.atan2(e.y - c.y, e.x - c.x);
      const r = radiusForSpacing(spacing, n);
      return { ...s, spacing, pts: [c, { x: c.x + Math.cos(ang) * r, y: c.y + Math.sin(ang) * r }] };
    }
    default:
      return { ...s, spacing };
  }
}

/** Shape positions as they will be applied: snapped to the grid when snap is on and kept inside the venue. */
export function shapeTargets(s: ShapeState, n: number, snap: SnapMode, w: number, h: number): Pt[] {
  return shapePoints(s, n).map((p) => clampPoint(snapPoint(p, snap), w, h));
}
