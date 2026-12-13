import type { Pt } from './geometry';
import type { Easing, DrillSet, Project, SetPosition } from './model';

/** Small tolerance when comparing counts (they are integers; time is fractional). */
const EPS = 1e-9;

export interface Timeline {
  /** Count at which each set is reached (first set at 0). */
  arrive: number[];
  /** Count at which the move into each set begins (= previous arrive + previous hold). */
  moveStart: number[];
  /** Counts of movement into each set (0 for the first). */
  counts: number[];
  hold: number[];
  /** End of the show: arrival at the last set plus its hold. */
  total: number;
}

const whole = (n: unknown, min: number) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.max(min, Math.round(n)) : min;

/**
 * Set i (i > 0) is reached `counts` after the previous set's hold ends; the first set sits at count 0.
 * `hold` counts of marking time in place follow every arrival.
 */
export function buildTimeline(sets: Pick<DrillSet, 'counts' | 'hold'>[]): Timeline {
  const arrive: number[] = [];
  const moveStart: number[] = [];
  const counts: number[] = [];
  const hold: number[] = [];
  let t = 0;
  sets.forEach((s, i) => {
    const h = whole(s.hold, 0);
    const c = i === 0 ? 0 : whole(s.counts, 1);
    const start = i === 0 ? 0 : arrive[i - 1] + hold[i - 1];
    moveStart.push(start);
    counts.push(c);
    hold.push(h);
    t = start + c;
    arrive.push(t);
  });
  const last = sets.length - 1;
  return { arrive, moveStart, counts, hold, total: last >= 0 ? arrive[last] + hold[last] : 0 };
}

export interface SetAt {
  /** Set being reached (during a move) or sitting on (arrived / holding). */
  setIndex: number;
  /** Counts into the move toward `setIndex` (counts when arrived; 0 for the first set). */
  countInSet: number;
  /** Counts spent marking time after arriving. */
  hold: number;
  /** True when every performer stands exactly on `setIndex`'s positions (arrived or holding). */
  onSet: boolean;
}

export function clampTime(tl: Timeline, t: number): number {
  return Math.min(tl.total, Math.max(0, Number.isFinite(t) ? t : 0));
}

export function setAt(tl: Timeline, t: number): SetAt {
  t = clampTime(tl, t);
  const n = tl.arrive.length;
  if (n === 0) return { setIndex: 0, countInSet: 0, hold: 0, onSet: true };
  // last set already reached
  let i = 0;
  while (i + 1 < n && tl.arrive[i + 1] <= t + EPS) i++;
  if (t <= tl.arrive[i] + tl.hold[i] + EPS) {
    return {
      setIndex: i,
      countInSet: tl.counts[i],
      hold: Math.max(0, t - tl.arrive[i]),
      onSet: true,
    };
  }
  const next = i + 1; // moving toward it
  return { setIndex: next, countInSet: t - tl.moveStart[next], hold: 0, onSet: false };
}

/** Next/previous whole count, clamped to the show. */
export const nextCount = (tl: Timeline, t: number) => clampTime(tl, Math.floor(t + EPS) + 1);
export const prevCount = (tl: Timeline, t: number) => clampTime(tl, Math.ceil(t - EPS) - 1);

/** Time of the next set arrival after t (or the end), and of the previous one (or 0). */
export function nextSetTime(tl: Timeline, t: number): number {
  return tl.arrive.find((a) => a > t + EPS) ?? tl.total;
}
export function prevSetTime(tl: Timeline, t: number): number {
  for (let i = tl.arrive.length - 1; i >= 0; i--) if (tl.arrive[i] < t - EPS) return tl.arrive[i];
  return 0;
}
/** Set arrival closest to t. */
export function nearestSet(tl: Timeline, t: number): number {
  let best = 0;
  tl.arrive.forEach((a, i) => {
    if (Math.abs(a - t) < Math.abs(tl.arrive[best] - t)) best = i;
  });
  return best;
}

// ---- paths ---------------------------------------------------------------------------------

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
export const smoothstep = (u: number) => u * u * (3 - 2 * u);

export function quad(a: Pt, c: Pt, b: Pt, u: number): Pt {
  const k = 1 - u;
  return {
    x: k * k * a.x + 2 * k * u * c.x + u * u * b.x,
    y: k * k * a.y + 2 * k * u * c.y + u * u * b.y,
  };
}

const SAMPLES = 24;

/** Arc length of the quadratic Bezier a-c-b (polyline approximation, error well under 0.1%). */
export function quadLength(a: Pt, c: Pt, b: Pt): number {
  let len = 0;
  let p = a;
  for (let i = 1; i <= SAMPLES; i++) {
    const q = quad(a, c, b, i / SAMPLES);
    len += Math.hypot(q.x - p.x, q.y - p.y);
    p = q;
  }
  return len;
}

/** Point at fraction `u` of the path's length (so a curve is walked at constant speed). */
export function pathPoint(a: Pt, b: Pt, ctrl: Pt | undefined, u: number): Pt {
  if (!ctrl) return { x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u) };
  if (u <= 0) return { ...a };
  if (u >= 1) return { ...b };
  const cum = [0];
  let p = a;
  for (let i = 1; i <= SAMPLES; i++) {
    const q = quad(a, ctrl, b, i / SAMPLES);
    cum.push(cum[i - 1] + Math.hypot(q.x - p.x, q.y - p.y));
    p = q;
  }
  const target = u * cum[SAMPLES];
  let k = 1;
  while (k < SAMPLES && cum[k] < target) k++;
  const seg = cum[k] - cum[k - 1];
  const f = seg > 0 ? (target - cum[k - 1]) / seg : 0;
  return quad(a, ctrl, b, (k - 1 + f) / SAMPLES);
}

/** The control point of a curved incoming path, when there is one. */
export const curveCtrl = (to: SetPosition | undefined): Pt | undefined =>
  to?.path === 'curve' && to.ctrl ? to.ctrl : undefined;

/** Where to start a curve: bowed to one side of the straight line, by a quarter of its length. */
export function defaultCtrl(a: Pt, b: Pt): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  if (len < 1e-6) return { x: mid.x, y: mid.y - 4 };
  const bow = Math.max(2, len * 0.25);
  return { x: mid.x + (dy / len) * bow, y: mid.y - (dx / len) * bow };
}

/**
 * Where a curve's control point goes when an end of its segment moves: it keeps its place relative to
 * the segment (along it and across it, in segment lengths), so a moved, rotated, scaled or flipped
 * group keeps its bows. `a0 -> b0` is the old segment, `a1 -> b1` the new one.
 */
export function followCtrl(c: Pt, a0: Pt, b0: Pt, a1: Pt, b1: Pt): Pt {
  const ex = b0.x - a0.x;
  const ey = b0.y - a0.y;
  const fx = b1.x - a1.x;
  const fy = b1.y - a1.y;
  const len2 = ex * ex + ey * ey;
  if (len2 < 1e-9 || fx * fx + fy * fy < 1e-9) {
    // a segment without direction has no frame: carry the control point with the midpoint
    return {
      x: c.x + (a1.x + b1.x - a0.x - b0.x) / 2,
      y: c.y + (a1.y + b1.y - a0.y - b0.y) / 2,
    };
  }
  const rx = c.x - a0.x;
  const ry = c.y - a0.y;
  const s = (rx * ex + ry * ey) / len2;
  const n = (-rx * ey + ry * ex) / len2;
  return { x: a1.x + s * fx - n * fy, y: a1.y + s * fy + n * fx };
}

export interface PositionOpts {
  easing?: Easing;
  tl?: Timeline;
}

/** Position of one performer between two sets at fraction u of the counts. */
export function lerpPosition(from: Pt, to: SetPosition, u: number, easing: Easing = 'none'): Pt {
  const k = easing === 'ease' ? smoothstep(Math.min(1, Math.max(0, u))) : u;
  return pathPoint(from, to, curveCtrl(to), k);
}

/** Where every performer is at (fractional) count t. */
export function positionAt(project: Project, t: number, opts: PositionOpts = {}): Record<string, Pt> {
  const tl = opts.tl ?? buildTimeline(project.sets);
  const easing = opts.easing ?? project.settings.easing ?? 'none';
  const at = setAt(tl, t);
  const out: Record<string, Pt> = {};
  const dest = project.sets[at.setIndex];
  if (!dest) return out;
  if (at.onSet) {
    for (const pf of project.performers) {
      const p = dest.positions[pf.id];
      if (p) out[pf.id] = { x: p.x, y: p.y };
    }
    return out;
  }
  const prev = project.sets[at.setIndex - 1];
  const u = at.countInSet / tl.counts[at.setIndex];
  for (const pf of project.performers) {
    const b = dest.positions[pf.id];
    const a = prev?.positions[pf.id];
    if (b && a) out[pf.id] = lerpPosition(a, b, u, easing);
    else if (b) out[pf.id] = { x: b.x, y: b.y };
  }
  return out;
}

/** The recent past of every performer: `n` samples, `dt` counts apart, oldest first, ending at t. */
export function trailsAt(
  project: Project,
  t: number,
  n: number,
  dt: number,
  opts: PositionOpts = {},
): Record<string, Pt[]> {
  const tl = opts.tl ?? buildTimeline(project.sets);
  const out: Record<string, Pt[]> = {};
  for (let k = n - 1; k >= 0; k--) {
    const pos = positionAt(project, Math.max(0, t - k * dt), { ...opts, tl });
    for (const [id, p] of Object.entries(pos)) (out[id] ??= []).push(p);
  }
  return out;
}

/** Samples along a curved transition kept by the trail cache. Straight paths need only their two ends. */
export const TRAIL_CURVE_SAMPLES = 16;

interface Transition {
  /** Interleaved x, y samples spaced evenly along the path's length, per performer. */
  paths: Map<string, Float64Array>;
}

/**
 * Trail positions without redoing path geometry every frame. The sampled polyline of each transition
 * (arc-length parametrised, so eased or constant speed are both just a lookup) is built once, the first
 * time a frame needs it, and reused until the project changes (make a new cache then).
 */
export class TrailCache {
  /** Transitions built so far (test hook: stays constant while playing through the same one). */
  builds = 0;
  private trans = new Map<number, Transition>();

  constructor(
    private project: Project,
    private tl: Timeline,
    private easing: Easing = 'none',
  ) {}

  private transition(i: number): Transition {
    let tr = this.trans.get(i);
    if (tr) return tr;
    this.builds++;
    const paths = new Map<string, Float64Array>();
    const prev = this.project.sets[i - 1];
    const dest = this.project.sets[i];
    if (prev && dest) {
      for (const pf of this.project.performers) {
        const a = prev.positions[pf.id];
        const b = dest.positions[pf.id];
        if (!a || !b) continue;
        const c = curveCtrl(b);
        if (!c) {
          paths.set(pf.id, Float64Array.of(a.x, a.y, b.x, b.y));
          continue;
        }
        const n = TRAIL_CURVE_SAMPLES;
        const pts = new Float64Array((n + 1) * 2);
        for (let k = 0; k <= n; k++) {
          const q = pathPoint(a, b, c, k / n);
          pts[k * 2] = q.x;
          pts[k * 2 + 1] = q.y;
        }
        paths.set(pf.id, pts);
      }
    }
    tr = { paths };
    this.trans.set(i, tr);
    return tr;
  }

  /** Where every performer is at count t (same result as positionAt, curves to within sampling error). */
  positionsAt(t: number): Record<string, Pt> {
    const at = setAt(this.tl, t);
    const out: Record<string, Pt> = {};
    const dest = this.project.sets[at.setIndex];
    if (!dest) return out;
    if (at.onSet) {
      for (const pf of this.project.performers) {
        const p = dest.positions[pf.id];
        if (p) out[pf.id] = { x: p.x, y: p.y };
      }
      return out;
    }
    const tr = this.transition(at.setIndex);
    let u = at.countInSet / this.tl.counts[at.setIndex];
    u = Math.min(1, Math.max(0, u));
    if (this.easing === 'ease') u = smoothstep(u);
    for (const pf of this.project.performers) {
      const pts = tr.paths.get(pf.id);
      if (pts) {
        const segs = pts.length / 2 - 1;
        const f = u * segs;
        const k = Math.min(segs - 1, Math.floor(f));
        const w = f - k;
        out[pf.id] = {
          x: pts[k * 2] + (pts[k * 2 + 2] - pts[k * 2]) * w,
          y: pts[k * 2 + 1] + (pts[k * 2 + 3] - pts[k * 2 + 1]) * w,
        };
      } else {
        const b = dest.positions[pf.id];
        if (b) out[pf.id] = { x: b.x, y: b.y };
      }
    }
    return out;
  }

  /** Same shape as `trailsAt`: n samples dt counts apart, oldest first, ending at t. */
  trailsAt(t: number, n: number, dt: number): Record<string, Pt[]> {
    const out: Record<string, Pt[]> = {};
    for (let k = n - 1; k >= 0; k--) {
      const pos = this.positionsAt(Math.max(0, t - k * dt));
      for (const id in pos) (out[id] ??= []).push(pos[id]);
    }
    return out;
  }
}

/** Trail samples that suit the zoom: a zoomed-out crowd needs fewer points per trail (always spans ~4 counts). */
export function trailSamples(scale: number): { n: number; dt: number } {
  const n = scale < 3 ? 3 : scale < 8 ? 5 : 9;
  return { n, dt: 4 / (n - 1) };
}

// ---- step size -----------------------------------------------------------------------------

/** Standard stride: 8 steps per 5 yards, i.e. one step per count. */
export const STANDARD_STRIDE = 1;
/** Largest comfortable stride: "6 to 5" = 8/6 steps per count. Beyond it the move is flagged. */
export const MAX_STRIDE = 8 / 6;

export type StepLevel = 'still' | 'ok' | 'fast' | 'over';

export interface StepInfo {
  /** Path length in steps. */
  distance: number;
  counts: number;
  /** Steps per count (1 = the standard 8 to 5). With easing it is the peak stride (1.5x the average). */
  stride: number;
  /** True when `stride` is the peak of an eased move rather than the constant stride. */
  peak: boolean;
  /** Step size as "x to 5" (x steps per 5 yards), null when standing still. */
  per5: number | null;
  /** still: no movement; ok: up to 8 to 5; fast: up to the max; over: faster than the max (warning). */
  level: StepLevel;
}

/** Fastest speed of the smoothstep ease, relative to a constant-speed move: d/du of 3u^2 - 2u^3 at u = 1/2. */
export const EASE_PEAK = 1.5;

export function stepInfo(
  from: Pt,
  to: SetPosition,
  counts: number,
  maxStride = MAX_STRIDE,
  easing: Easing = 'none',
): StepInfo {
  const c = curveCtrl(to);
  const distance = c ? quadLength(from, c, to) : Math.hypot(to.x - from.x, to.y - from.y);
  const n = Math.max(1, counts);
  const peak = easing === 'ease' && distance >= 1e-6;
  const stride = (distance / n) * (peak ? EASE_PEAK : 1);
  const level: StepLevel =
    distance < 1e-6
      ? 'still'
      : stride <= STANDARD_STRIDE + 1e-9
        ? 'ok'
        : stride <= maxStride + 1e-9
          ? 'fast'
          : 'over';
  return { distance, counts: n, stride, peak, per5: stride > 1e-9 ? 8 / stride : null, level };
}

/** Step size of every performer for the transition into set `i` (empty for the first set). */
export function stepInfos(project: Project, i: number, maxStride = MAX_STRIDE): Record<string, StepInfo> {
  const out: Record<string, StepInfo> = {};
  const prev = project.sets[i - 1];
  const dest = project.sets[i];
  if (!prev || !dest) return out;
  for (const pf of project.performers) {
    const a = prev.positions[pf.id];
    const b = dest.positions[pf.id];
    if (a && b) out[pf.id] = stepInfo(a, b, dest.counts, maxStride, project.settings.easing);
  }
  return out;
}

export const overMaxCount = (infos: Record<string, StepInfo>) =>
  Object.values(infos).filter((s) => s.level === 'over').length;

type T = (key: string, params?: Record<string, string | number>) => string;

const r1 = (n: number) => String(Math.round(n * 10) / 10);

/** "8 to 5 (1 step per count)", "mark time" ... using keys `anim.step.*`. */
export function formatStep(s: StepInfo, t: T): string {
  if (s.per5 === null) return t('anim.step.still');
  const v = t('anim.step.value', { per5: r1(s.per5), stride: r1(s.stride) });
  return s.peak ? `${v} ${t('anim.step.peak')}` : v;
}

/** Readout "Set 3 · count 5/16" (or "Set 3 · hold 2/4", "Set 1 · start"). */
export function formatPosition(a: SetAt, tl: Timeline, name: string, t: T): string {
  if (a.setIndex === 0 && a.hold === 0) return t('anim.readout.start', { name });
  if (a.hold > 0)
    return t('anim.readout.hold', { name, n: Math.ceil(a.hold - EPS), of: tl.hold[a.setIndex] });
  return t('anim.readout.count', { name, n: Math.ceil(a.countInSet - EPS), of: tl.counts[a.setIndex] });
}
