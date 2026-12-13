export interface Pt {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const DEG = Math.PI / 180;

export function bounds(pts: Pt[]): Rect | null {
  if (!pts.length) return null;
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const center = (r: Rect): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

export function rotatePoint(p: Pt, c: Pt, angle: number): Pt {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos };
}
export const rotatePoints = (pts: Pt[], c: Pt, angle: number) => pts.map((p) => rotatePoint(p, c, angle));

export const scalePoints = (pts: Pt[], c: Pt, sx: number, sy = sx): Pt[] =>
  pts.map((p) => ({ x: c.x + (p.x - c.x) * sx, y: c.y + (p.y - c.y) * sy }));

/** Mirror across the vertical axis through c.x (flip horizontally) or horizontal axis through c.y. */
export function flipPoints(pts: Pt[], c: Pt, axis: 'h' | 'v'): Pt[] {
  return pts.map((p) => (axis === 'h' ? { x: 2 * c.x - p.x, y: p.y } : { x: p.x, y: 2 * c.y - p.y }));
}

export type AlignKind = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

export function alignPoints(pts: Pt[], kind: AlignKind): Pt[] {
  const b = bounds(pts);
  if (!b) return [];
  return pts.map((p) => {
    switch (kind) {
      case 'left':
        return { x: b.x, y: p.y };
      case 'right':
        return { x: b.x + b.w, y: p.y };
      case 'center':
        return { x: b.x + b.w / 2, y: p.y };
      case 'top':
        return { x: p.x, y: b.y };
      case 'bottom':
        return { x: p.x, y: b.y + b.h };
      case 'middle':
        return { x: p.x, y: b.y + b.h / 2 };
    }
  });
}

/** Even spacing along an axis between the two outermost points, keeping their order. Needs >= 3 points. */
export function distributePoints(pts: Pt[], axis: 'h' | 'v'): Pt[] {
  const k = axis === 'h' ? 'x' : 'y';
  const out = pts.map((p) => ({ ...p }));
  if (pts.length < 3) return out;
  const order = pts.map((_, i) => i).sort((a, b) => pts[a][k] - pts[b][k]);
  const lo = pts[order[0]][k];
  const hi = pts[order[order.length - 1]][k];
  order.forEach((idx, n) => {
    out[idx][k] = lo + ((hi - lo) * n) / (order.length - 1);
  });
  return out;
}

export function translatePoints(pts: Pt[], dx: number, dy: number): Pt[] {
  return pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

export function pointInRect(p: Pt, r: Rect): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

export function normRect(a: Pt, b: Pt): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}
