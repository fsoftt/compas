import { dist, type Pt } from './geometry';
import type { SnapMode } from './model';
import { clampPoint, snapPoint, snapSize } from './snap';
import { placeTemplate, suggestWidth, templatePoints, type Template } from './templates';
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

export type ShapeKind = 'line' | 'block' | 'arc' | 'circle' | 'template';

export interface ShapeState {
  kind: ShapeKind;
  /** Control points: line [a,b]; block [center]; arc [a,mid,c]; circle [center, edge]. */
  pts: Pt[];
  rows: number;
  cols: number;
  spacing: number;
  /** template: the shape; `pts` are [center, edge] where the edge sets width (2 x distance) and rotation. */
  tpl?: Template;
  /** template: fill the outline with a grid instead of walking along it. */
  fill?: boolean;
}

/** A template placed around `c`, sized for n performers about `spacing` apart. */
export function defaultTemplateShape(tpl: Template, c: Pt, n: number, fill = false, spacing = 2): ShapeState {
  const width = suggestWidth(tpl, Math.max(2, n), fill, spacing);
  return {
    kind: 'template',
    pts: [c, { x: c.x + width / 2, y: c.y }],
    rows: 1,
    cols: 1,
    spacing,
    tpl,
    fill,
  };
}

let lastNorm: { tpl: Template; n: number; fill: boolean; pts: Pt[] } | null = null;
/** Template points in the template's box, remembered for the last request (the canvas asks every frame). */
function normPoints(tpl: Template, n: number, fill: boolean): Pt[] {
  if (lastNorm && lastNorm.tpl === tpl && lastNorm.n === n && lastNorm.fill === fill) return lastNorm.pts;
  const pts = templatePoints(tpl, n, fill);
  lastNorm = { tpl, n, fill, pts };
  return pts;
}

/** Width (steps) and rotation (radians) of a placed template. */
export function templateFrame(s: ShapeState): { width: number; angle: number } {
  const [c, e] = s.pts;
  return { width: 2 * dist(c, e), angle: Math.atan2(e.y - c.y, e.x - c.x) };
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
    case 'template':
      return defaultShape('line', c, n, spacing); // templates start from defaultTemplateShape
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
    case 'template': {
      if (!s.tpl) return [];
      const { width, angle } = templateFrame(s);
      return placeTemplate(normPoints(s.tpl, n, !!s.fill), s.pts[0], width, angle);
    }
  }
}

/** Draggable handles of the shape. */
export const controlPoints = (s: ShapeState): Pt[] => s.pts;

export function moveControl(s: ShapeState, idx: number, p: Pt): ShapeState {
  if (s.kind === 'template') {
    // the center drags the whole template; the edge handle scales and rotates it
    const [c, e] = s.pts;
    if (idx === 0) return { ...s, pts: [{ ...p }, { x: e.x + p.x - c.x, y: e.y + p.y - c.y }] };
    if (dist(c, p) < 1) return s;
    return { ...s, pts: [c, { ...p }] };
  }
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

/**
 * Snapping can drop two points of a tight shape on the same grid cell: the later one moves to the nearest free
 * cell inside the venue (nearest to where the shape wanted it), so nobody ends up exactly on top of someone else.
 */
function separate(raw: Pt[], snapped: Pt[], g: number, w: number, h: number): Pt[] {
  const key = (x: number, y: number) => `${Math.round(x / g)},${Math.round(y / g)}`;
  const taken = new Set<string>();
  const maxX = Math.floor(w / g + 1e-9);
  const maxY = Math.floor(h / g + 1e-9);
  const room = (maxX + 1) * (maxY + 1);
  return snapped.map((p, i) => {
    const k = key(p.x, p.y);
    if (!taken.has(k) || taken.size >= room) {
      taken.add(k);
      return p;
    }
    const cx = Math.round(p.x / g);
    const cy = Math.round(p.y / g);
    let best: Pt | null = null;
    let bestD = Infinity;
    for (
      let r = 1;
      r <= Math.max(maxX, maxY) && (!best || r <= Math.ceil((Math.sqrt(2) * bestD) / g) + 1);
      r++
    ) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = cx + dx;
          const y = cy + dy;
          if (x < 0 || y < 0 || x > maxX || y > maxY || taken.has(`${x},${y}`)) continue;
          const d = Math.hypot(x * g - raw[i].x, y * g - raw[i].y);
          if (d < bestD) {
            bestD = d;
            best = { x: x * g, y: y * g };
          }
        }
      }
    }
    const q = best ?? p;
    taken.add(key(q.x, q.y));
    return q;
  });
}

/** Shape positions as they will be applied: snapped to the grid when snap is on and kept inside the venue. */
export function shapeTargets(s: ShapeState, n: number, snap: SnapMode, w: number, h: number): Pt[] {
  const raw = shapePoints(s, n);
  const snapped = raw.map((p) => clampPoint(snapPoint(p, snap), w, h));
  const g = snapSize(snap);
  return g ? separate(raw, snapped, g, w, h) : snapped;
}
