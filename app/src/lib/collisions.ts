import { buildTimeline, lerpPosition, MAX_STRIDE, stepInfo } from './animation';
import type { Pt } from './geometry';
import { venueSize, type DrillSet, type Project, type SetPosition } from './model';
import { isClose, pairsWithin, EPS_DIST } from './spatialHash';

/** Default minimum distance between two performers, in steps. */
export const DEFAULT_MIN_DIST = 1.0;
export const MIN_DIST_RANGE = { min: 0.25, max: 6 } as const;
export const STRIDE_RANGE = { min: 0.5, max: 4 } as const;

export type IssueKind = 'proximity' | 'overlap' | 'stride' | 'venue';
export const ISSUE_KINDS: IssueKind[] = ['proximity', 'overlap', 'stride', 'venue'];

export interface CollideSettings {
  /** Closer than this (steps) is a problem. */
  minDist: number;
  /** Steps per count above this is a problem (8 to 5 = 1, 6 to 5 = 1.33). */
  maxStride: number;
  /** Pairs allowed to get close (a guard flag passing through on purpose), as `pairKey`s. */
  ignore: ReadonlySet<string>;
}

export interface Issue {
  /** Unique: kind + phase + set + performers. */
  key: string;
  kind: IssueKind;
  /** Index of the set the issue belongs to (the one being reached, for moves). */
  setIndex: number;
  setId: string;
  /** `set`: performers standing in the set; `move`: walking into it. */
  phase: 'set' | 'move';
  a: string;
  b?: string;
  /** Absolute counts of the show where it starts, is worst, and ends. */
  t0: number;
  tAt: number;
  t1: number;
  /** proximity / overlap: smallest distance (steps); stride: steps per count; venue: how far outside (steps). */
  value: number;
  /** Where it happens (the middle of the pair at its worst moment). */
  x: number;
  y: number;
}

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

const num = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;

/** Collision settings stored in the project (with safe defaults and ranges). */
export function collideSettingsOf(p: Pick<Project, 'settings'>): CollideSettings {
  const s = p.settings as Record<string, unknown>;
  const ign = Array.isArray(s.collideIgnore) ? s.collideIgnore.filter((x) => typeof x === 'string') : [];
  return {
    minDist: num(s.collideMin, MIN_DIST_RANGE.min, MIN_DIST_RANGE.max, DEFAULT_MIN_DIST),
    maxStride: num(s.collideMaxStride, STRIDE_RANGE.min, STRIDE_RANGE.max, MAX_STRIDE),
    ignore: new Set(ign as string[]),
  };
}

/** Samples per count along a move. Relative speed is at most ~3 steps/count: 0.25 count keeps the error small. */
export const SUB = 4;
/** Pairs this close (beyond minDist) at a sample are checked again between samples. */
const CAND_MARGIN = 0.5;
const REFINE = 8;

type RelIssue = Omit<Issue, 'setIndex' | 'setId' | 'key'>;

const inside = (p: Pt, w: number, h: number) =>
  p.x >= -EPS_DIST && p.y >= -EPS_DIST && p.x <= w + EPS_DIST && p.y <= h + EPS_DIST;
const outsideBy = (p: Pt, w: number, h: number) => Math.max(0, -p.x, -p.y, p.x - w, p.y - h);

function staticPairs(set: DrillSet, ids: string[], r: number): [number, number][] {
  const xs = ids.map((id) => set.positions[id]?.x ?? NaN);
  const ys = ids.map((id) => set.positions[id]?.y ?? NaN);
  return pairsWithin(xs, ys, r);
}

/** Everything wrong in set `i` (performers standing) and in the move into it, with counts relative to each phase. */
function analyzeUnit(
  project: Project,
  i: number,
  cfg: CollideSettings,
  /** Hold of this set, for the length of a static overlap. */
  hold: number,
): RelIssue[] {
  const sets = project.sets;
  const set = sets[i];
  const prev = sets[i - 1];
  const { w, h } = venueSize(project.venue);
  const ids = project.performers.map((p) => p.id);
  const out: RelIssue[] = [];
  const easing = project.settings.easing ?? 'none';
  const r = cfg.minDist;

  // static: overlaps and positions outside the venue
  const staticSet = new Set<string>();
  for (const [x, y] of staticPairs(set, ids, r)) {
    const a = ids[x];
    const b = ids[y];
    const k = pairKey(a, b);
    staticSet.add(k);
    if (cfg.ignore.has(k)) continue;
    const pa = set.positions[a];
    const pb = set.positions[b];
    out.push({
      kind: 'overlap',
      phase: 'set',
      a,
      b,
      t0: 0,
      tAt: 0,
      t1: hold,
      value: Math.hypot(pa.x - pb.x, pa.y - pb.y),
      x: (pa.x + pb.x) / 2,
      y: (pa.y + pb.y) / 2,
    });
  }
  for (const id of ids) {
    const p = set.positions[id];
    if (p && !inside(p, w, h))
      out.push({
        kind: 'venue',
        phase: 'set',
        a: id,
        t0: 0,
        tAt: 0,
        t1: hold,
        value: outsideBy(p, w, h),
        x: p.x,
        y: p.y,
      });
  }
  if (!prev) return out;

  // the move into the set
  const C = Math.max(1, Math.round(set.counts));
  const prevStatic = new Set<string>();
  for (const [x, y] of staticPairs(prev, ids, r)) prevStatic.add(pairKey(ids[x], ids[y]));
  const movers: { id: string; a: SetPosition; b: SetPosition }[] = [];
  for (const id of ids) {
    const a = prev.positions[id];
    const b = set.positions[id];
    if (a && b) movers.push({ id, a, b });
  }
  const at = (m: (typeof movers)[number], u: number): Pt => lerpPosition(m.a, m.b, u, easing);

  // step size
  for (const m of movers) {
    const info = stepInfo(m.a, m.b, C, cfg.maxStride, easing);
    if (info.level === 'over')
      out.push({
        kind: 'stride',
        phase: 'move',
        a: m.id,
        t0: 0,
        // the middle of the walk: a jump lands inside the move into this set, not on the previous one
        tAt: C / 2,
        t1: C,
        value: info.stride,
        x: (m.a.x + m.b.x) / 2,
        y: (m.a.y + m.b.y) / 2,
      });
  }

  // sampled positions: proximity candidates and the venue edge
  const K = C * SUB;
  const xs = new Float64Array(movers.length);
  const ys = new Float64Array(movers.length);
  const cand = new Map<string, { i: number; j: number; k0: number; k1: number }>();
  const leaves = new Map<string, { k0: number; k1: number; over: number; at: Pt }>();
  for (let k = 1; k < K; k++) {
    const u = k / K;
    for (let m = 0; m < movers.length; m++) {
      const p = at(movers[m], u);
      xs[m] = p.x;
      ys[m] = p.y;
      if (!inside(p, w, h)) {
        const id = movers[m].id;
        const over = outsideBy(p, w, h);
        const l = leaves.get(id);
        if (!l) leaves.set(id, { k0: k, k1: k, over, at: p });
        else {
          l.k1 = k;
          if (over > l.over) {
            l.over = over;
            l.at = p;
          }
        }
      }
    }
    for (const [x, y] of pairsWithin(xs, ys, r + CAND_MARGIN)) {
      const key = pairKey(movers[x].id, movers[y].id);
      const c = cand.get(key);
      if (c) c.k1 = k;
      else cand.set(key, { i: x, j: y, k0: k, k1: k });
    }
  }
  for (const [id, l] of leaves) {
    const startsOut = !inside(prev.positions[id], w, h);
    const endsOut = !inside(set.positions[id], w, h);
    // standing outside at either end is already reported for that set: one entry per dot, not one more for the walk
    if (startsOut || endsOut) continue;
    out.push({
      kind: 'venue',
      phase: 'move',
      a: id,
      t0: l.k0 / SUB,
      tAt: (l.k0 + l.k1) / 2 / SUB,
      t1: l.k1 / SUB,
      value: l.over,
      x: l.at.x,
      y: l.at.y,
    });
  }

  // refine candidates between the samples: exact enough minimum, start and end
  for (const [key, c] of cand) {
    if (cfg.ignore.has(key) || staticSet.has(key) || prevStatic.has(key)) continue;
    const ma = movers[c.i];
    const mb = movers[c.j];
    const lo = Math.max(0, (c.k0 - 1) / K);
    const hi = Math.min(1, (c.k1 + 1) / K);
    const steps = Math.max(2, Math.ceil((hi - lo) * K * REFINE));
    let min = Infinity;
    let uMin = lo;
    let first = -1;
    let last = -1;
    for (let s = 0; s <= steps; s++) {
      const u = lo + ((hi - lo) * s) / steps;
      const pa = at(ma, u);
      const pb = at(mb, u);
      const d = Math.hypot(pa.x - pb.x, pa.y - pb.y);
      if (d < min) {
        min = d;
        uMin = u;
      }
      if (isClose(pa.x - pb.x, pa.y - pb.y, r)) {
        if (first < 0) first = u;
        last = u;
      }
    }
    if (first < 0) continue; // a near miss: stays above the minimum
    const pa = at(ma, uMin);
    const pb = at(mb, uMin);
    out.push({
      kind: 'proximity',
      phase: 'move',
      a: ma.id,
      b: mb.id,
      t0: first * C,
      tAt: uMin * C,
      t1: last * C,
      value: min,
      x: (pa.x + pb.x) / 2,
      y: (pa.y + pb.y) / 2,
    });
  }
  return out;
}

/** Fingerprint of everything that decides the issues of one unit (set i and the move into it). */
function fingerprint(project: Project, i: number, cfg: CollideSettings): string {
  const set = project.sets[i];
  const prev = project.sets[i - 1];
  const parts: (string | number)[] = [
    i > 0 ? 1 : 0,
    Math.round(set.counts),
    Math.round(set.hold),
    project.settings.easing ?? 'none',
    cfg.minDist,
    cfg.maxStride,
    [...cfg.ignore].sort().join(','),
    JSON.stringify(project.venue),
  ];
  for (const pf of project.performers) {
    parts.push(pf.id);
    for (const s of prev ? [prev, set] : [set]) {
      const p = s.positions[pf.id];
      if (!p) parts.push('-');
      else parts.push(p.x, p.y, p.path === 'curve' && p.ctrl ? `${p.ctrl.x},${p.ctrl.y}` : '');
    }
  }
  return parts.join(';');
}

/**
 * Incremental analysis: each set (with the move into it) is analysed once and kept until its own inputs
 * change, so an edit re-checks only the sets it touches. Times are relative inside the cache and made
 * absolute when the timeline is known.
 */
export class CollisionAnalyzer {
  private cache: { fp: string; issues: RelIssue[] }[] = [];
  /** Sets analysed by the last `update` (the rest came from the cache). */
  recomputed = 0;

  update(project: Project, force = false): Issue[] {
    const cfg = collideSettingsOf(project);
    const tl = buildTimeline(project.sets);
    const all: Issue[] = [];
    this.recomputed = 0;
    if (force) this.cache = [];
    this.cache.length = Math.min(this.cache.length, project.sets.length);
    project.sets.forEach((set, i) => {
      const fp = fingerprint(project, i, cfg);
      let c = this.cache[i];
      if (!c || c.fp !== fp) {
        c = { fp, issues: analyzeUnit(project, i, cfg, tl.hold[i]) };
        this.cache[i] = c;
        this.recomputed++;
      }
      for (const r of c.issues) {
        const base = r.phase === 'set' ? tl.arrive[i] : tl.moveStart[i];
        all.push({
          ...r,
          setIndex: i,
          setId: set.id,
          key: `${r.kind}|${r.phase}|${set.id}|${r.a}|${r.b ?? ''}`,
          t0: base + r.t0,
          tAt: base + r.tAt,
          t1: base + r.t1,
        });
      }
    });
    return all.sort((x, y) => x.t0 - y.t0 || x.kind.localeCompare(y.kind));
  }
}

/** One-shot analysis of a whole project. */
export function analyzeProject(project: Project): Issue[] {
  return new CollisionAnalyzer().update(project);
}

export function countByKind(issues: Issue[]): Record<IssueKind, number> {
  const c: Record<IssueKind, number> = { proximity: 0, overlap: 0, stride: 0, venue: 0 };
  for (const i of issues) c[i.kind]++;
  return c;
}

export function countBySet(issues: Issue[], sets: number): number[] {
  const c = new Array<number>(sets).fill(0);
  for (const i of issues) if (i.setIndex < sets) c[i.setIndex]++;
  return c;
}

/** Issues in force at count `t` (proximity and overlap only): used to ring the dots during playback. */
export function activeAt(issues: Issue[], t: number): Issue[] {
  return issues.filter(
    (i) => (i.kind === 'proximity' || i.kind === 'overlap') && i.t0 - 1e-6 <= t && t <= i.t1 + 1e-6,
  );
}

// ---- suggested fix ----------------------------------------------------------------------------------

export interface FixSuggestion {
  setIndex: number;
  /** Performer whose path gets the bow. */
  id: string;
  ctrl: Pt;
  /** Closest the pair gets with the fix. */
  minDist: number;
}

/**
 * Best effort: bow one of the two performers' paths sideways until the pair clears the minimum distance, without
 * bringing the bowed path closer than the minimum to anyone else, out of the venue or over the maximum step size.
 * Tries the smallest bows first. Returns null when nothing simple works (or the issue is not a crossing).
 */
export function suggestFix(project: Project, issue: Issue): FixSuggestion | null {
  if (issue.kind !== 'proximity' || !issue.b) return null;
  const set = project.sets[issue.setIndex];
  const prev = project.sets[issue.setIndex - 1];
  if (!set || !prev) return null;
  const cfg = collideSettingsOf(project);
  const easing = project.settings.easing ?? 'none';
  const { w, h } = venueSize(project.venue);
  const C = Math.max(1, Math.round(set.counts));
  const K = C * SUB;
  const ids = project.performers.map((p) => p.id);
  const movers = ids.filter((id) => prev.positions[id] && set.positions[id]);
  // the others, sampled once
  const others = movers.map((id) => {
    const a = prev.positions[id];
    const b = set.positions[id];
    const pts: Pt[] = [];
    for (let k = 1; k < K; k++) pts.push(lerpPosition(a, b, k / K, easing));
    return { id, pts };
  });
  const dmin = (pts: Pt[], skip: string, only?: string) => {
    let min = Infinity;
    const bad = new Set<string>();
    for (const o of others) {
      if (o.id === skip || (only && o.id !== only) || cfg.ignore.has(pairKey(skip, o.id))) continue;
      for (let k = 0; k < pts.length; k++) {
        const d = Math.hypot(pts[k].x - o.pts[k].x, pts[k].y - o.pts[k].y);
        if (d < min && only) min = d;
        if (d < cfg.minDist - EPS_DIST) bad.add(o.id);
      }
    }
    return { min, bad };
  };
  const bowAmounts = [1.5, 2, 3, 4, 6, 8, 11, 15, 20];
  let best: FixSuggestion | null = null;
  let bestCost = Infinity;
  for (const who of [issue.a, issue.b]) {
    const partner = who === issue.a ? issue.b : issue.a;
    const a = prev.positions[who];
    const b = set.positions[who];
    if (!a || !b) continue;
    const baseline = dmin(others.find((o) => o.id === who)!.pts, who).bad;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const nx = dy / len;
    const ny = -dx / len;
    for (const bow of bowAmounts) {
      for (const sign of [1, -1]) {
        const ctrl = { x: mid.x + nx * bow * 2 * sign, y: mid.y + ny * bow * 2 * sign };
        const cand: SetPosition = { x: b.x, y: b.y, path: 'curve', ctrl };
        const pts: Pt[] = [];
        let ok = true;
        for (let k = 1; k < K; k++) {
          const p = lerpPosition(a, cand, k / K, easing);
          if (!inside(p, w, h)) {
            ok = false;
            break;
          }
          pts.push(p);
        }
        if (!ok) continue;
        if (
          stepInfo(a, cand, C, cfg.maxStride, easing).level === 'over' &&
          stepInfo(a, b, C, cfg.maxStride, easing).level !== 'over'
        )
          continue;
        const withAll = dmin(pts, who);
        const withPartner = dmin(pts, who, partner);
        if (withPartner.min < cfg.minDist + 0.2) continue;
        let fresh = false;
        for (const id of withAll.bad) if (!baseline.has(id) && id !== partner) fresh = true;
        if (fresh) continue;
        if (bow < bestCost) {
          bestCost = bow;
          best = { setIndex: issue.setIndex, id: who, ctrl, minDist: withPartner.min };
        }
      }
    }
  }
  return best;
}
