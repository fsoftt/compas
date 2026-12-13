import type { DrillSet, Music, TempoSegment } from './model';
import type { Timeline } from './animation';

/**
 * Tempo map: ties measures, beats (tiempos), counts (conteos) and seconds together.
 *
 * - Measures are 1-based. Measure 1 starts at `music.offset` seconds.
 * - A beat position `b` is the number of beats since the start of measure 1 (negative before it).
 * - A count is `countUnit` beats long (1 or 1/2). Count 0 is the start of the first set, which sits at
 *   the start of `startMeasure` (measure 1 unless the first set is anchored elsewhere).
 */

export const MIN_BPM = 20;
export const MAX_BPM = 300;
export const MAX_BEATS_PER_MEASURE = 32;
export const BEAT_UNITS = [1, 2, 4, 8, 16];

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Valid, sorted segments with a first one starting at measure 1. Never empty. */
export function sanitizeSegments(segs: readonly Partial<TempoSegment>[] | undefined): TempoSegment[] {
  const clean: TempoSegment[] = [];
  for (const s of segs ?? []) {
    const m = Math.round(Number(s.startMeasure));
    if (!Number.isFinite(m) || m < 1) continue;
    const out: TempoSegment = {
      startMeasure: m,
      bpm: clamp(Number.isFinite(Number(s.bpm)) ? Number(s.bpm) : 120, MIN_BPM, MAX_BPM),
      beatsPerMeasure: clamp(Math.round(Number(s.beatsPerMeasure) || 4), 1, MAX_BEATS_PER_MEASURE),
    };
    if (s.beatUnit && BEAT_UNITS.includes(s.beatUnit) && s.beatUnit !== 4) out.beatUnit = s.beatUnit;
    const at = clean.findIndex((c) => c.startMeasure === m);
    if (at >= 0)
      clean[at] = out; // the later one wins
    else clean.push(out);
  }
  clean.sort((a, b) => a.startMeasure - b.startMeasure);
  if (clean.length === 0) return [{ startMeasure: 1, bpm: 120, beatsPerMeasure: 4 }];
  clean[0] = { ...clean[0], startMeasure: 1 };
  return clean;
}

/** Add or replace the segment that starts at `seg.startMeasure`. */
export function upsertSegment(segs: readonly TempoSegment[], seg: TempoSegment): TempoSegment[] {
  return sanitizeSegments([...segs.filter((s) => s.startMeasure !== Math.round(seg.startMeasure)), seg]);
}

/** Remove the change at a measure (the first segment cannot be removed). */
export function removeSegment(segs: readonly TempoSegment[], measure: number): TempoSegment[] {
  return sanitizeSegments(segs.filter((s) => s.startMeasure !== measure || s.startMeasure === 1));
}

export interface MeasurePos {
  /** Whole measure number (1-based). */
  measure: number;
  /** Beat within the measure, 1-based whole. */
  beat: number;
  /** Fraction of the beat already elapsed, 0 <= frac < 1. */
  frac: number;
}

export interface Tempo {
  readonly offset: number;
  readonly countUnit: number;
  /** Beats from measure 1 to the start of the first set. */
  readonly startBeat: number;
  readonly segments: readonly TempoSegment[];
  /** Beats between the start of measure 1 and the start of (possibly fractional) measure m. */
  beatsAtMeasure(m: number): number;
  /** Measure (1-based, fractional) containing beat position b. */
  measureAtBeat(b: number): number;
  position(b: number): MeasurePos;
  /** Seconds in the audio of beat position b. */
  beatToSec(b: number): number;
  secToBeat(s: number): number;
  countToBeat(c: number): number;
  beatToCount(b: number): number;
  countToSec(c: number): number;
  secToCount(s: number): number;
  /** Count at which measure m starts (fractional when it is not aligned to the first set). */
  countAtMeasure(m: number): number;
  /** Measure position of a count. */
  positionAtCount(c: number): MeasurePos;
  /** Index of the segment in force at beat b / measure m. */
  segmentAtBeat(b: number): number;
  segmentAtMeasure(m: number): number;
  /** Seconds of one beat at beat position b. */
  beatDuration(b: number): number;
}

type MusicLike = Pick<Music, 'offset' | 'segments'> & { countUnit?: number };

/**
 * Compile a tempo map. `startMeasure` is the measure at which the first set (count 0) begins.
 * Segment tables are built once, so conversions are O(log n).
 */
export function compileTempo(music: MusicLike, startMeasure = 1): Tempo {
  const segments = sanitizeSegments(music.segments);
  const offset = Number.isFinite(music.offset) ? music.offset : 0;
  const countUnit = music.countUnit === 0.5 ? 0.5 : 1;
  const n = segments.length;
  // beats and seconds at the start of each segment
  const bStart: number[] = [0];
  const sStart: number[] = [offset];
  for (let k = 0; k + 1 < n; k++) {
    const beats = (segments[k + 1].startMeasure - segments[k].startMeasure) * segments[k].beatsPerMeasure;
    bStart.push(bStart[k] + beats);
    sStart.push(sStart[k] + (beats * 60) / segments[k].bpm);
  }

  const segAtBeat = (b: number) => {
    let k = 0;
    while (k + 1 < n && b >= bStart[k + 1] - 1e-9) k++;
    return k;
  };
  const segAtMeasure = (m: number) => {
    let k = 0;
    while (k + 1 < n && m >= segments[k + 1].startMeasure - 1e-9) k++;
    return k;
  };
  const segAtSec = (s: number) => {
    let k = 0;
    while (k + 1 < n && s >= sStart[k + 1] - 1e-9) k++;
    return k;
  };

  const beatsAtMeasure = (m: number) => {
    const k = segAtMeasure(m);
    return bStart[k] + (m - segments[k].startMeasure) * segments[k].beatsPerMeasure;
  };
  const measureAtBeat = (b: number) => {
    const k = segAtBeat(b);
    return segments[k].startMeasure + (b - bStart[k]) / segments[k].beatsPerMeasure;
  };
  const beatToSec = (b: number) => {
    const k = segAtBeat(b);
    return sStart[k] + ((b - bStart[k]) * 60) / segments[k].bpm;
  };
  const secToBeat = (s: number) => {
    const k = segAtSec(s);
    return bStart[k] + ((s - sStart[k]) * segments[k].bpm) / 60;
  };
  const startBeat = beatsAtMeasure(Math.max(1, startMeasure));
  const countToBeat = (c: number) => startBeat + c * countUnit;
  const beatToCount = (b: number) => (b - startBeat) / countUnit;
  const position = (b: number): MeasurePos => {
    const m = measureAtBeat(b);
    // tolerate float noise right under a boundary
    const mi = Math.floor(m + 1e-9);
    const k = segAtMeasure(mi);
    const inMeasure = b - beatsAtMeasure(mi);
    const bi = Math.floor(inMeasure + 1e-9);
    const beat = clamp(bi, 0, segments[k].beatsPerMeasure - 1);
    return { measure: mi, beat: beat + 1, frac: Math.max(0, inMeasure - beat) };
  };

  return {
    offset,
    countUnit,
    startBeat,
    segments,
    beatsAtMeasure,
    measureAtBeat,
    position,
    beatToSec,
    secToBeat,
    countToBeat,
    beatToCount,
    countToSec: (c) => beatToSec(countToBeat(c)),
    secToCount: (s) => beatToCount(secToBeat(s)),
    countAtMeasure: (m) => beatToCount(beatsAtMeasure(m)),
    positionAtCount: (c) => position(countToBeat(c)),
    segmentAtBeat: segAtBeat,
    segmentAtMeasure: segAtMeasure,
    beatDuration: (b) => 60 / segments[segAtBeat(b)].bpm,
  };
}

/** "17" for a downbeat, "17.3" for beat 3 of measure 17 (a trailing partial beat is dropped). */
export function formatMeasure(p: MeasurePos): string {
  return p.beat === 1 && p.frac < 0.01 ? String(p.measure) : `${p.measure}.${p.beat}`;
}

/** Start measure of every set of a timeline. */
export function setMeasures(tl: Timeline, tempo: Tempo): MeasurePos[] {
  return tl.arrive.map((c) => tempo.positionAtCount(c));
}

/**
 * Counts to arrive at set `i` so that it lands on the downbeat of `measure`.
 * Undefined for the first set, or when the measure is not after the end of the previous set's hold.
 */
export function countsToAnchor(tl: Timeline, tempo: Tempo, i: number, measure: number): number | undefined {
  if (i <= 0 || i >= tl.arrive.length) return undefined;
  const from = tl.arrive[i - 1] + tl.hold[i - 1];
  const counts = Math.round(tempo.countAtMeasure(measure) - from);
  return counts >= 1 ? counts : undefined;
}

export interface AnchorPlan {
  /** Counts of the move into each set once every anchored set sits on its measure (as stored where nothing can be done). */
  counts: number[];
  /** The anchored set cannot reach its measure (it falls before the end of the previous set's hold). */
  broken: boolean[];
}

const MAX_COUNTS = 999;

/**
 * Counts of the move into every set so that each set with an `anchorMeasure` starts on that measure's
 * downbeat. Walks the sets in order, so earlier counts, holds, the tempo map and the first set's start
 * measure all feed into later anchors. A set that cannot reach its measure keeps its stored counts and is
 * reported in `broken`.
 */
export function planAnchors(
  sets: readonly Pick<DrillSet, 'counts' | 'hold' | 'anchorMeasure'>[],
  tempo: Tempo,
): AnchorPlan {
  const counts: number[] = [];
  const broken: boolean[] = [];
  let arrive = 0;
  let hold = 0;
  sets.forEach((s, i) => {
    let c = 0;
    let bad = false;
    if (i > 0) {
      const from = arrive + hold;
      c = Math.max(1, Math.round(Number(s.counts)) || 1);
      if (s.anchorMeasure !== undefined) {
        const want = Math.round(tempo.countAtMeasure(s.anchorMeasure) - from);
        if (want >= 1 && want <= MAX_COUNTS) c = want;
        else bad = true;
      }
      arrive = from + c;
    }
    hold = Math.max(0, Math.round(Number(s.hold)) || 0);
    counts.push(i === 0 ? s.counts : c);
    broken.push(bad);
  });
  return { counts, broken };
}

/**
 * Average BPM from tap times (ms). Needs at least 4 taps; a gap longer than 2.5 s restarts the count,
 * so only the latest burst of taps counts. Returns undefined until there is enough.
 */
export function bpmFromTaps(
  times: readonly number[],
  maxGapMs = 2500,
): { bpm: number; taps: number } | undefined {
  let from = 0;
  for (let i = 1; i < times.length; i++) if (times[i] - times[i - 1] > maxGapMs) from = i;
  const run = times.slice(from);
  if (run.length < 4) return undefined;
  const mean = (run[run.length - 1] - run[0]) / (run.length - 1);
  if (!(mean > 0)) return undefined;
  return { bpm: clamp(Math.round((60000 / mean) * 10) / 10, MIN_BPM, MAX_BPM), taps: run.length };
}
