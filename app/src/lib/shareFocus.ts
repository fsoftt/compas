import { deflateSync } from 'fflate';
import {
  applyCurves,
  buildPerformers,
  buildSections,
  buildSets,
  commonHeader,
  finishProject,
  FOCUS_FORMAT,
  FOCUS_QUANT,
  MAX_CELLS,
  MAX_COORD_FOCUS,
  MAX_PERFORMERS,
  MAX_SETS,
  packShare,
  performerRow,
  ShareError,
  venueFrom,
  Writer,
  type Header,
  type Reader,
  type ShareOptions,
  type SharedShow,
} from './shareBits';
import { venueSize, type Project } from './model';

/**
 * Per-performer link (format 2). The performer the link is for travels at full precision (every set, counts, holds,
 * anchors, curves, tempo map, name, label, instrument: their sheet is exactly the director's). The rest of the band
 * is simplified: positions rounded to whole steps, no curves, no names, and as many of the nearest performers as the
 * size budget allows.
 *   [2][varint header length][header JSON (format 1 header, `f[0]` is the performer, plus `fc` and `fq`)]
 *   [performer: zigzag varints x,y per set in 1/1000 step, delta against the previous set]
 *   [others: per set all x deltas then all y deltas in 1/fq step]
 */
export const FOCUS_BUDGET = 720;
/** The others' positions are multiples of 1/QUANTS step: the finest that fits is used. */
const OTHER_QUANTS = [4, 2, 1];

const qf = (v: number) => Math.round((Number.isFinite(v) ? v : 0) * FOCUS_QUANT);
const deflate = (b: Uint8Array) => deflateSync(b, { level: 9, mem: 12 });

export interface FocusOptions extends ShareOptions {
  /** Most characters of the data part (default FOCUS_BUDGET: a whole link then stays under about 800). */
  budget?: number;
}

class FocusEncoder {
  private readonly names: boolean;
  private readonly base: Header;
  private readonly venueW: number;
  private readonly venueH: number;
  /** Other performers, nearest to the focus first. */
  readonly order: number[];

  constructor(
    private readonly p: Project,
    private readonly index: number,
    private readonly opts: FocusOptions,
  ) {
    this.names = opts.names !== false;
    this.base = commonHeader(p, this.names, opts.lang);
    const { w, h } = venueSize(p.venue);
    this.venueW = w;
    this.venueH = h;
    const me = p.performers[index];
    const dist = new Map<number, number>();
    p.performers.forEach((pf, i) => {
      if (i === index) return;
      let sum = 0;
      for (const s of p.sets) {
        const a = s.positions[me.id];
        const b = s.positions[pf.id];
        if (a && b) sum += Math.hypot(a.x - b.x, a.y - b.y);
      }
      dist.set(i, sum);
    });
    this.order = [...dist.keys()].sort((a, b) => dist.get(a)! - dist.get(b)! || a - b);
  }

  build(count: number, quant: number): string {
    const { p } = this;
    const me = p.performers[this.index];
    const incl = this.order.slice(0, count).sort((a, b) => a - b);
    const h: Header = { ...this.base };
    h.f = [
      performerRow(p, me, true, this.names),
      ...incl.map((i) => performerRow(p, p.performers[i], this.names, false)),
    ];
    h.fc = p.performers.length;
    if (quant !== 1) h.fq = quant;
    const k: NonNullable<Header['k']> = [];
    const w = new Writer();
    // the performer, exactly
    let px = 0;
    let py = 0;
    p.sets.forEach((s, si) => {
      const pos = s.positions[me.id];
      const x = pos ? qf(pos.x) : si === 0 ? qf(this.venueW / 2) : px;
      const y = pos ? qf(pos.y) : si === 0 ? qf(this.venueH / 2) : py;
      w.svar(x - px);
      w.svar(y - py);
      px = x;
      py = y;
      if (si > 0 && pos?.path === 'curve' && pos.ctrl) k.push([si, 0, qf(pos.ctrl.x), qf(pos.ctrl.y)]);
    });
    if (k.length) h.k = k;
    // the others, roughly
    const prev = incl.map(() => ({ x: 0, y: 0 }));
    const qo = (v: number) => Math.round(v * quant);
    p.sets.forEach((s) => {
      const cur = incl.map((i, n) => {
        const pos = s.positions[p.performers[i].id];
        return pos ? { x: qo(pos.x), y: qo(pos.y) } : prev[n];
      });
      for (const axis of ['x', 'y'] as const) cur.forEach((c, n) => w.svar(c[axis] - prev[n][axis]));
      cur.forEach((c, n) => (prev[n] = c));
    });
    return packShare(FOCUS_FORMAT, h, Uint8Array.from(w.bytes), deflate);
  }

  best(budget: number): string {
    const all = this.order.length;
    // everybody fits: use the finest resolution that still does
    for (const q of OTHER_QUANTS) {
      const d = this.build(all, q);
      if (d.length <= budget) return d;
    }
    let lo = 0;
    let hi = all;
    let best = this.build(0, 1);
    if (best.length > budget) return best;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      const d = this.build(mid, 1);
      if (d.length <= budget) {
        best = d;
        lo = mid;
      } else hi = mid - 1;
    }
    return best;
  }
}

/** Data (the part after `#/v/`) of the per-performer link of performer number `index`. */
export function encodeFocusShare(p: Project, index: number, opts: FocusOptions = {}): string {
  if (!p.performers[index]) throw new ShareError('schema');
  return new FocusEncoder(p, index, opts).best(opts.budget ?? FOCUS_BUDGET);
}

/** All the per-performer links (index order), in small slices so the screen stays responsive. */
export async function encodeAllFocusShares(
  p: Project,
  opts: FocusOptions = {},
  onProgress?: (done: number, total: number) => void,
  cancelled?: () => boolean,
): Promise<string[]> {
  const out: string[] = [];
  let slice = performance.now();
  for (let i = 0; i < p.performers.length; i++) {
    if (cancelled?.()) break;
    out.push(encodeFocusShare(p, i, opts));
    onProgress?.(i + 1, p.performers.length);
    if (performance.now() - slice > 12) {
      await new Promise((r) => setTimeout(r, 0));
      slice = performance.now();
    }
  }
  return out;
}

/** Text for a group chat: one line per person, "T1 · Ana: <link>". */
export function buildGroupMessage(items: { title: string; url: string }[]): string {
  return items.map((i) => `${i.title}: ${i.url}`).join('\n');
}

/** Body of a format 2 link (the header is already read). */
export function decodeFocusBody(raw: Uint8Array, r: Reader, h: Header): SharedShow {
  venueFrom(h.v);
  const nP = h.f.length;
  const nS = h.s.length;
  if (nP < 1 || nP > MAX_PERFORMERS || nS > MAX_SETS || nS < 1 || nP * nS > MAX_CELLS)
    throw new ShareError('tooBig');
  const fq =
    typeof h.fq === 'number' && Number.isFinite(h.fq) ? Math.min(64, Math.max(1, Math.round(h.fq))) : 1;
  if (raw.length - r.pos < nP * nS * 2) throw new ShareError('corrupt');
  const sections = buildSections(h);
  const performers = buildPerformers(h, sections);
  const sets = buildSets(h);
  const f = { x: 0, y: 0 };
  const cur = performers.map(() => ({ x: 0, y: 0 }));
  for (const s of sets) {
    f.x += r.svar();
    f.y += r.svar();
    if (Math.abs(f.x) > MAX_COORD_FOCUS || Math.abs(f.y) > MAX_COORD_FOCUS) throw new ShareError('schema');
    s.positions[performers[0].id] = { x: f.x / FOCUS_QUANT, y: f.y / FOCUS_QUANT };
  }
  for (const s of sets) {
    for (const axis of ['x', 'y'] as const)
      for (let i = 1; i < nP; i++) {
        cur[i][axis] += r.svar();
        if (Math.abs(cur[i][axis]) > 100_000 * fq) throw new ShareError('schema');
      }
    for (let i = 1; i < nP; i++) s.positions[performers[i].id] = { x: cur[i].x / fq, y: cur[i].y / fq };
  }
  applyCurves(h, sets, performers, FOCUS_QUANT, MAX_COORD_FOCUS);
  const show = finishProject(h, sections, performers, sets);
  const total =
    typeof h.fc === 'number' && Number.isFinite(h.fc)
      ? Math.max(nP, Math.min(100_000, Math.round(h.fc)))
      : nP;
  return { ...show, focus: performers[0].id, simplified: { shown: nP, total } };
}
