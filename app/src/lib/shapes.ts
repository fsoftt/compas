import { dist, type Pt } from './geometry';

const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** n points evenly spaced from a to b (inclusive). One point goes to the midpoint. */
export function lineShape(a: Pt, b: Pt, n: number): Pt[] {
  if (n <= 0) return [];
  if (n === 1) return [lerp(a, b, 0.5)];
  return Array.from({ length: n }, (_, i) => lerp(a, b, i / (n - 1)));
}

/** End point of a line that starts at a, has direction of angle and n points separated by spacing. */
export function lineEnd(a: Pt, angle: number, spacing: number, n: number): Pt {
  const len = spacing * Math.max(0, n - 1);
  return { x: a.x + Math.cos(angle) * len, y: a.y + Math.sin(angle) * len };
}

/** Rows x cols block centered on `c`, filled row by row; only the first n cells are used. Optionally rotated. */
export function gridShape(c: Pt, rows: number, cols: number, spacing: number, n: number, angle = 0): Pt[] {
  const out: Pt[] = [];
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const w = (cols - 1) * spacing;
  const h = (rows - 1) * spacing;
  for (let i = 0; i < n && i < rows * cols; i++) {
    const dx = (i % cols) * spacing - w / 2;
    const dy = Math.floor(i / cols) * spacing - h / 2;
    out.push({ x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos });
  }
  return out;
}

/** Circle through three points, or null when they are collinear. */
export function circumcircle(a: Pt, b: Pt, c: Pt): { c: Pt; r: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-9) return null;
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const ux = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const uy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  const cc = { x: ux, y: uy };
  return { c: cc, r: dist(cc, a) };
}

/** n points evenly spaced along the arc that goes from a through b to c. Falls back to a line if collinear. */
export function arcShape(a: Pt, b: Pt, c: Pt, n: number): Pt[] {
  const cc = circumcircle(a, b, c);
  if (!cc) return lineShape(a, c, n);
  const ang = (p: Pt) => Math.atan2(p.y - cc.c.y, p.x - cc.c.x);
  const a0 = ang(a);
  let d1 = ang(b) - a0;
  let d2 = ang(c) - a0;
  const TAU = Math.PI * 2;
  d1 = ((d1 % TAU) + TAU) % TAU;
  d2 = ((d2 % TAU) + TAU) % TAU;
  // b must lie between a and c: if going counter-clockwise (+) misses b, go the other way
  const sweep = d1 <= d2 ? d2 : d2 - TAU;
  if (n <= 0) return [];
  if (n === 1)
    return [{ x: cc.c.x + cc.r * Math.cos(a0 + sweep / 2), y: cc.c.y + cc.r * Math.sin(a0 + sweep / 2) }];
  return Array.from({ length: n }, (_, i) => {
    const t = a0 + (sweep * i) / (n - 1);
    return { x: cc.c.x + cc.r * Math.cos(t), y: cc.c.y + cc.r * Math.sin(t) };
  });
}

/** Arc from center, radius, start angle and sweep (radians); n points inclusive of both ends. */
export function arcByCenter(c: Pt, r: number, start: number, sweep: number, n: number): Pt[] {
  if (n <= 0) return [];
  if (n === 1)
    return [{ x: c.x + r * Math.cos(start + sweep / 2), y: c.y + r * Math.sin(start + sweep / 2) }];
  return Array.from({ length: n }, (_, i) => {
    const t = start + (sweep * i) / (n - 1);
    return { x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) };
  });
}

/** n points evenly around a full circle, the first one at angle `start`. */
export function circleShape(c: Pt, r: number, n: number, start = -Math.PI / 2): Pt[] {
  return Array.from({ length: n }, (_, i) => {
    const t = start + (Math.PI * 2 * i) / n;
    return { x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) };
  });
}

/** Radius that gives the requested spacing between neighbours on a circle of n points. */
export const radiusForSpacing = (spacing: number, n: number) =>
  n < 2 ? 0 : spacing / (2 * Math.sin(Math.PI / n));

export const spacingForRadius = (r: number, n: number) => (n < 2 ? 0 : 2 * r * Math.sin(Math.PI / n));

/** Default grid dimensions for n performers: roughly square. */
export function autoGrid(n: number): { rows: number; cols: number } {
  const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
  return { cols, rows: Math.max(1, Math.ceil(n / cols)) };
}
