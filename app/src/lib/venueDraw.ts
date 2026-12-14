import type { Pt, Rect } from './geometry';
import { STEPS_PER_YARD, venueSize, type Venue } from './model';
import { HASH_BACK, HASH_FRONT } from './coords';

/** Drawing primitives of a venue in world units (steps), shared by the on-screen SVG and the PDF writer. */
export type Prim =
  | { k: 'rect'; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; sw?: number }
  | { k: 'line'; x1: number; y1: number; x2: number; y2: number; stroke: string; sw: number; dash?: number[] }
  | { k: 'text'; x: number; y: number; s: string; size: number; fill: string; flip?: boolean };

/** Print friendly colors (light background, dark ink). */
export const INK = '#1b1b24';
const EZ = 10 * STEPS_PER_YARD;

/** Venue floor: lines and marks, in print colors. `window` limits what is emitted (long streets). */
export function venuePrims(venue: Venue, window?: Rect, simple = false, frontLabel?: string): Prim[] {
  const { w, h } = venueSize(venue);
  const x0 = window ? Math.max(0, Math.floor(window.x)) : 0;
  const x1 = window ? Math.min(w, Math.ceil(window.x + window.w)) : w;
  const out: Prim[] = [];
  if (venue.type === 'street') {
    out.push({ k: 'rect', x: x0, y: 0, w: x1 - x0, h, fill: '#e6e6ec' });
    out.push({ k: 'rect', x: x0, y: -1.2, w: x1 - x0, h: 1.2, fill: '#9a9aaa' });
    out.push({ k: 'rect', x: x0, y: h, w: x1 - x0, h: 1.2, fill: '#9a9aaa' });
    out.push({ k: 'line', x1: x0, y1: h / 2, x2: x1, y2: h / 2, stroke: '#c58b00', sw: 0.5, dash: [4, 4] });
    for (let x = Math.ceil(x0 / 8) * 8; x <= x1 && !simple; x += 8)
      out.push({ k: 'line', x1: x, y1: 0, x2: x, y2: h, stroke: '#b4b4c2', sw: 0.15 });
  } else if (venue.type === 'field') {
    out.push({ k: 'rect', x: 0, y: 0, w, h, fill: '#d9ecdc' });
    out.push({ k: 'rect', x: 0, y: 0, w: EZ, h, fill: '#c3dcc8' });
    out.push({ k: 'rect', x: w - EZ, y: 0, w: EZ, h, fill: '#c3dcc8' });
    for (let yd = 0; yd <= 100; yd += simple ? 10 : 5) {
      const x = EZ + yd * STEPS_PER_YARD;
      out.push({ k: 'line', x1: x, y1: 0, x2: x, y2: h, stroke: '#5f8f69', sw: yd % 10 === 0 ? 0.5 : 0.25 });
    }
    const tick = STEPS_PER_YARD;
    for (let yd = 0; yd <= 100 && !simple; yd++) {
      const x = EZ + yd * STEPS_PER_YARD;
      for (const y of [h * HASH_BACK, h * HASH_FRONT])
        out.push({ k: 'line', x1: x, y1: y - tick / 2, x2: x, y2: y + tick / 2, stroke: '#5f8f69', sw: 0.2 });
    }
    const inset = 9 * STEPS_PER_YARD;
    for (let yd = 10; yd <= 90 && !simple; yd += 10) {
      const s = String(50 - Math.abs(50 - yd));
      const x = EZ + yd * STEPS_PER_YARD;
      out.push({ k: 'text', x, y: h - inset, s, size: 5, fill: '#3f6e49' });
      out.push({ k: 'text', x, y: inset, s, size: 5, fill: '#3f6e49', flip: true });
    }
    out.push({ k: 'rect', x: 0, y: 0, w, h, stroke: '#3f6e49', sw: 0.6 });
  } else {
    out.push({ k: 'rect', x: 0, y: 0, w, h, fill: '#f1eefc' });
    for (let x = 0; x <= w; x += 8)
      out.push({ k: 'line', x1: x, y1: 0, x2: x, y2: h, stroke: '#c9c2e6', sw: 0.2 });
    for (let y = 0; y <= h; y += 8)
      out.push({ k: 'line', x1: 0, y1: y, x2: w, y2: y, stroke: '#c9c2e6', sw: 0.2 });
    out.push({ k: 'line', x1: w / 2, y1: 0, x2: w / 2, y2: h, stroke: '#8d82c4', sw: 0.3, dash: [3, 3] });
    out.push({ k: 'line', x1: 0, y1: h / 2, x2: w, y2: h / 2, stroke: '#8d82c4', sw: 0.3, dash: [3, 3] });
    out.push({ k: 'rect', x: 0, y: 0, w, h, stroke: '#6b5fb0', sw: 0.6 });
    // the audience sits at the bottom (y grows toward it): a thick front edge and its name
    out.push({ k: 'rect', x: 0, y: h - 0.9, w, h: 0.9, fill: '#8d82c4' });
    if (frontLabel) {
      const size = Math.max(1.6, Math.min(3.2, w / 14));
      out.push({ k: 'text', x: w / 2, y: h - 0.9 - size * 0.75, s: frontLabel, size, fill: '#4b3f94' });
    }
  }
  return out;
}

/**
 * The part of the venue to draw so dots stay readable: all of a field or stage, and for a long street the
 * stretch that holds `pts` (at least `minLen` steps long).
 */
export function drawWindow(venue: Venue, pts: Pt[], minLen = 48): Rect {
  const { w, h } = venueSize(venue);
  if (venue.type !== 'street' || pts.length === 0) {
    return venue.type === 'street' ? { x: 0, y: -1.2, w, h: h + 2.4 } : { x: 0, y: 0, w, h };
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of pts) {
    lo = Math.min(lo, p.x);
    hi = Math.max(hi, p.x);
  }
  const pad = 6;
  lo -= pad;
  hi += pad;
  if (hi - lo < minLen) {
    const c = (hi + lo) / 2;
    lo = c - minLen / 2;
    hi = c + minLen / 2;
  }
  const len = Math.min(w, hi - lo);
  lo = Math.max(0, Math.min(w - len, lo));
  return { x: lo, y: -1.2, w: len, h: h + 2.4 };
}

/** Pixel-free help for dot radius in world units: about 1.1 steps, readable at the usual diagram sizes. */
export const DOT_R = 1.6;

/** Arrow head at `tip`, seen from `prev` (world units): the "x,y x,y x,y" points of a triangle. */
export function arrowHead(prev: Pt, tip: Pt, size: number): string {
  const dx = tip.x - prev.x;
  const dy = tip.y - prev.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return '';
  const ux = dx / len;
  const uy = dy / len;
  const bx = tip.x - ux * size;
  const by = tip.y - uy * size;
  const px = -uy * size * 0.5;
  const py = ux * size * 0.5;
  return `${tip.x},${tip.y} ${bx + px},${by + py} ${bx - px},${by - py}`;
}
