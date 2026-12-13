import type { Pt } from './geometry';
import { autoGrid } from './shapes';

/**
 * Positions for n new performers as a block of `spacing` steps, as close to `center` as possible
 * without coming nearer than `minGap` (default: the spacing, 2 steps) to any of the `existing` points.
 * With `venue`, the block is squeezed into the venue (street: wide and shallow) and kept inside it.
 */
export function placeBlock(
  n: number,
  center: Pt,
  existing: Pt[],
  spacing = 2,
  minGap = spacing,
  venue?: { w: number; h: number },
): Pt[] {
  let { rows, cols } = autoGrid(n);
  if (venue) {
    const maxRows = Math.max(1, Math.floor(Math.max(0, venue.h - 2) / spacing) + 1);
    if (rows > maxRows) {
      rows = maxRows;
      cols = Math.ceil(n / rows);
    }
  }
  const cells = Array.from({ length: n }, (_, i) => ({
    x: (i % cols) * spacing - ((cols - 1) * spacing) / 2,
    y: Math.floor(i / cols) * spacing - ((rows - 1) * spacing) / 2,
  }));
  const bw = cols * spacing + spacing;
  const bh = rows * spacing + spacing;
  const inside = (p: Pt) => !venue || (p.x >= 0 && p.y >= 0 && p.x <= venue.w && p.y <= venue.h);
  const free = (o: Pt) =>
    cells.every(
      (c) =>
        inside({ x: o.x + c.x, y: o.y + c.y }) &&
        existing.every((e) => Math.hypot(e.x - (o.x + c.x), e.y - (o.y + c.y)) >= minGap),
    );
  // keep the block's own extent inside the venue even when nothing else is in the way
  const clampC = (c: Pt): Pt =>
    venue
      ? {
          x: Math.min(
            Math.max(c.x, ((cols - 1) * spacing) / 2),
            Math.max(((cols - 1) * spacing) / 2, venue.w - ((cols - 1) * spacing) / 2),
          ),
          y: Math.min(
            Math.max(c.y, ((rows - 1) * spacing) / 2),
            Math.max(((rows - 1) * spacing) / 2, venue.h - ((rows - 1) * spacing) / 2),
          ),
        }
      : c;
  const c0 = clampC(center);
  // spiral over block-sized offsets: (0,0), then rings of growing radius
  for (let ring = 0; ring < 80; ring++) {
    for (let gx = -ring; gx <= ring; gx++) {
      for (let gy = -ring; gy <= ring; gy++) {
        if (Math.max(Math.abs(gx), Math.abs(gy)) !== ring) continue;
        const o = { x: c0.x + gx * bw, y: c0.y + gy * bh };
        if (free(o)) return cells.map((c) => ({ x: o.x + c.x, y: o.y + c.y }));
      }
    }
  }
  return cells.map((c) => ({ x: c0.x + c.x, y: c0.y + c.y }));
}

/** Next label number for a prefix: one more than the highest existing "<prefix><number>". */
export function nextLabelNumber(labels: string[], prefix: string): number {
  let max = 0;
  for (const l of labels) {
    if (l.startsWith(prefix)) {
      const n = Number(l.slice(prefix.length));
      if (Number.isInteger(n) && n > max) max = n;
    }
  }
  return max + 1;
}
