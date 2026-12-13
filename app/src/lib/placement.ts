import type { Pt } from './geometry';
import { autoGrid } from './shapes';

/**
 * Positions for n new performers as a block of `spacing` steps, as close to `center` as possible
 * without coming nearer than `minGap` to any of the `existing` points.
 */
export function placeBlock(n: number, center: Pt, existing: Pt[], spacing = 2, minGap = 1.5): Pt[] {
  const { rows, cols } = autoGrid(n);
  const cells = Array.from({ length: n }, (_, i) => ({
    x: (i % cols) * spacing - ((cols - 1) * spacing) / 2,
    y: Math.floor(i / cols) * spacing - ((rows - 1) * spacing) / 2,
  }));
  const bw = cols * spacing + spacing;
  const bh = rows * spacing + spacing;
  const free = (o: Pt) =>
    cells.every((c) => existing.every((e) => Math.hypot(e.x - (o.x + c.x), e.y - (o.y + c.y)) >= minGap));
  // spiral over block-sized offsets: (0,0), then rings of growing radius
  for (let ring = 0; ring < 60; ring++) {
    for (let gx = -ring; gx <= ring; gx++) {
      for (let gy = -ring; gy <= ring; gy++) {
        if (Math.max(Math.abs(gx), Math.abs(gy)) !== ring) continue;
        const o = { x: center.x + gx * bw, y: center.y + gy * bh };
        if (free(o)) return cells.map((c) => ({ x: o.x + c.x, y: o.y + c.y }));
      }
    }
  }
  return cells.map((c) => ({ x: center.x + c.x, y: center.y + c.y }));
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
