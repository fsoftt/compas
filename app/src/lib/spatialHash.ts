/**
 * Uniform grid over points: finds every pair closer than `r` without comparing all pairs.
 * Cell size = r, so a pair within r always sits in the same or neighbouring cells.
 */
const K = 4194304; // 2^22
const OFF = 2097152; // 2^21

const cell = (v: number, r: number) => Math.max(-OFF + 1, Math.min(OFF - 2, Math.floor(v / r)));

/** The comparison every caller and the brute force check share: strictly closer than r (with a hair of slack). */
export const EPS_DIST = 1e-6;
export const isClose = (dx: number, dy: number, r: number) => Math.hypot(dx, dy) < r - EPS_DIST;

/** Index pairs (i < j) of points closer than r. `xs` / `ys` hold the coordinates; NaN points are skipped. */
export function pairsWithin(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  r: number,
  out: [number, number][] = [],
): [number, number][] {
  const n = xs.length;
  if (!(r > 0)) return out;
  const grid = new Map<number, number[]>();
  const cx = new Int32Array(n);
  const cy = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(xs[i]) || !Number.isFinite(ys[i])) continue;
    cx[i] = cell(xs[i], r);
    cy[i] = cell(ys[i], r);
    const key = (cx[i] + OFF) * K + (cy[i] + OFF);
    const l = grid.get(key);
    if (l) l.push(i);
    else grid.set(key, [i]);
  }
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(xs[i]) || !Number.isFinite(ys[i])) continue;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const l = grid.get((cx[i] + dx + OFF) * K + (cy[i] + dy + OFF));
        if (!l) continue;
        for (const j of l) {
          if (j > i && isClose(xs[i] - xs[j], ys[i] - ys[j], r)) out.push([i, j]);
        }
      }
    }
  }
  return out;
}

/** Same result by comparing every pair (reference for tests). */
export function pairsWithinBrute(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  r: number,
): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < xs.length; i++)
    for (let j = i + 1; j < xs.length; j++) if (isClose(xs[i] - xs[j], ys[i] - ys[j], r)) out.push([i, j]);
  return out;
}
