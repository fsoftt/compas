import type { Pt } from './geometry';

/**
 * Hungarian algorithm (Kuhn-Munkres with potentials), O(n^3). `cost[i][j]` is the price of giving
 * column j to row i; rows <= columns. Returns, for every row, the column it gets.
 */
export function hungarian(cost: ArrayLike<ArrayLike<number>>): number[] {
  const n = cost.length;
  if (n === 0) return [];
  const m = cost[0].length;
  if (m < n) throw new Error('hungarian: more rows than columns');
  const u = new Float64Array(n + 1);
  const v = new Float64Array(m + 1);
  const p = new Int32Array(m + 1); // row matched to column j (1-based, 0 = free)
  const way = new Int32Array(m + 1);
  const minv = new Float64Array(m + 1);
  const used = new Uint8Array(m + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    minv.fill(Infinity);
    used.fill(0);
    do {
      used[j0] = 1;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      const row = cost[i0 - 1];
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = row[j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  const res = new Array<number>(n).fill(-1);
  for (let j = 1; j <= m; j++) if (p[j]) res[p[j] - 1] = j - 1;
  return res;
}

export type AssignMetric = 'total' | 'max';

export interface AssignOptions {
  /** total: least walking overall; max: nobody walks more than needed (then least overall). */
  metric?: AssignMetric;
  /** Section of every performer: each section gets one block of the target. */
  sections?: (string | undefined)[];
  /** After assigning, swap targets of paths that cross when that leaves fewer crossings. */
  avoidCrossings?: boolean;
  /** Start from the given order (performer i takes point i) instead of the optimal match. */
  identity?: boolean;
}

const d2 = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

function distMatrix(from: Pt[], to: Pt[]): number[][] {
  return from.map((a) => to.map((b) => d2(a, b)));
}

/** Largest distance in an assignment. */
export const maxTravel = (from: Pt[], to: Pt[], assign: number[]) =>
  assign.reduce((m, j, i) => Math.max(m, d2(from[i], to[j])), 0);
export const totalTravel = (from: Pt[], to: Pt[], assign: number[]) =>
  assign.reduce((s, j, i) => s + d2(from[i], to[j]), 0);

/** Smallest threshold for which every row can still get a column at most that far (bottleneck matching). */
function bottleneck(c: number[][]): number {
  const n = c.length;
  const vals = new Float64Array(n * n);
  c.forEach((row, i) => row.forEach((x, j) => (vals[i * n + j] = x)));
  vals.sort();
  const feasible = (thr: number) => {
    const matchCol = new Int32Array(n).fill(-1);
    const seen = new Int32Array(n);
    let stamp = 0;
    const tryRow = (i: number): boolean => {
      for (let j = 0; j < n; j++) {
        if (c[i][j] > thr || seen[j] === stamp) continue;
        seen[j] = stamp;
        if (matchCol[j] < 0 || tryRow(matchCol[j])) {
          matchCol[j] = i;
          return true;
        }
      }
      return false;
    };
    for (let i = 0; i < n; i++) {
      stamp++;
      if (!tryRow(i)) return false;
    }
    return true;
  };
  let lo = 0;
  let hi = vals.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (feasible(vals[mid])) hi = mid;
    else lo = mid + 1;
  }
  return vals[lo];
}

/** Optimal assignment of equal numbers of performers and target points; returns the target index of each performer. */
export function assignOptimal(from: Pt[], to: Pt[], metric: AssignMetric = 'total'): number[] {
  if (from.length !== to.length) throw new Error('assignOptimal: counts differ');
  const n = from.length;
  if (n === 0) return [];
  const c = distMatrix(from, to);
  if (metric === 'max' && n > 1) {
    const thr = bottleneck(c) + 1e-9;
    const big = 1e7;
    return hungarian(c.map((row) => row.map((x) => (x > thr ? x + big : x))));
  }
  return hungarian(c);
}

/**
 * Block assignment: target points are split into one block per section (along the main direction of the
 * target), blocks ordered like the sections currently are, then each section is assigned optimally inside
 * its block. Keeps every section together at the cost of some extra walking.
 */
export function assignBySection(
  from: Pt[],
  to: Pt[],
  sections: (string | undefined)[],
  metric: AssignMetric = 'total',
): number[] {
  const n = from.length;
  const groups = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const k = sections[i] ?? '';
    const g = groups.get(k);
    if (g) g.push(i);
    else groups.set(k, [i]);
  }
  if (groups.size < 2) return assignOptimal(from, to, metric);
  // main direction of the targets (PCA)
  const mx = to.reduce((s, p) => s + p.x, 0) / n;
  const my = to.reduce((s, p) => s + p.y, 0) / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of to) {
    sxx += (p.x - mx) ** 2;
    syy += (p.y - my) ** 2;
    sxy += (p.x - mx) * (p.y - my);
  }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const dir = { x: Math.cos(ang), y: Math.sin(ang) };
  const proj = (p: Pt) => (p.x - mx) * dir.x + (p.y - my) * dir.y;
  const order = to.map((_, j) => j).sort((a, b) => proj(to[a]) - proj(to[b]) || a - b);
  const keys = [...groups.keys()].sort((a, b) => {
    const ca = groups.get(a)!.reduce((s, i) => s + proj(from[i]), 0) / groups.get(a)!.length;
    const cb = groups.get(b)!.reduce((s, i) => s + proj(from[i]), 0) / groups.get(b)!.length;
    return ca - cb || a.localeCompare(b);
  });
  const result = new Array<number>(n).fill(-1);
  let at = 0;
  for (const k of keys) {
    const rows = groups.get(k)!;
    const block = order.slice(at, at + rows.length);
    at += rows.length;
    const sub = assignOptimal(
      rows.map((i) => from[i]),
      block.map((j) => to[j]),
      metric,
    );
    rows.forEach((i, r) => (result[i] = block[sub[r]]));
  }
  return result;
}

// ---- crossings ---------------------------------------------------------------------------------

const orient = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

/** Do segments ab and cd properly cross (not just touch at an end)? */
export function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const e = 1e-9;
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return ((o1 > e && o2 < -e) || (o1 < -e && o2 > e)) && ((o3 > e && o4 < -e) || (o3 < -e && o4 > e));
}

/** Number of pairs of straight paths (performer -> its target) that cross. */
export function countCrossings(from: Pt[], to: Pt[], assign: number[]): number {
  let n = 0;
  for (let i = 0; i < from.length; i++)
    for (let j = i + 1; j < from.length; j++)
      if (segmentsCross(from[i], to[assign[i]], from[j], to[assign[j]])) n++;
  return n;
}

/**
 * 2-opt: for two paths that cross, swapping their targets always uncrosses that pair; keep the swap when the
 * two paths end up crossing fewer paths overall. Repeats until nothing improves (or `maxPasses`).
 */
export function reduceCrossings(from: Pt[], to: Pt[], assign: number[], maxPasses = 12): number[] {
  const a = [...assign];
  const n = a.length;
  const local = (i: number, j: number) => {
    let c = 0;
    for (let k = 0; k < n; k++) {
      if (k === i || k === j) continue;
      if (segmentsCross(from[i], to[a[i]], from[k], to[a[k]])) c++;
      if (segmentsCross(from[j], to[a[j]], from[k], to[a[k]])) c++;
    }
    return c;
  };
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (!segmentsCross(from[i], to[a[i]], from[j], to[a[j]])) continue;
        const before = local(i, j) + 1;
        [a[i], a[j]] = [a[j], a[i]];
        const after = local(i, j) + (segmentsCross(from[i], to[a[i]], from[j], to[a[j]]) ? 1 : 0);
        if (after < before) changed = true;
        else [a[i], a[j]] = [a[j], a[i]];
      }
    }
    if (!changed) break;
  }
  return a;
}

/** The whole recipe. `from` and `to` have the same length; the result maps performer index -> target index. */
export function assign(from: Pt[], to: Pt[], o: AssignOptions = {}): number[] {
  const metric = o.metric ?? 'total';
  let a = o.identity
    ? from.map((_, i) => i)
    : o.sections
      ? assignBySection(from, to, o.sections, metric)
      : assignOptimal(from, to, metric);
  if (o.avoidCrossings) a = reduceCrossings(from, to, a);
  return a;
}
