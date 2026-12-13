import { describe, expect, it } from 'vitest';
import { buildTimeline } from './animation';
import {
  bpmFromTaps,
  compileTempo,
  countsToAnchor,
  formatMeasure,
  planAnchors,
  removeSegment,
  sanitizeSegments,
  setMeasures,
  upsertSegment,
} from './tempo';
import type { Music, TempoSegment } from './model';

const music = (over: Partial<Music> = {}): Music => ({
  offset: 0,
  countUnit: 1,
  segments: [{ startMeasure: 1, bpm: 120, beatsPerMeasure: 4 }],
  ...over,
});

describe('single segment', () => {
  const t = compileTempo(music());
  it('120 bpm: a beat is half a second', () => {
    expect(t.beatToSec(0)).toBe(0);
    expect(t.beatToSec(1)).toBeCloseTo(0.5, 9);
    expect(t.beatToSec(8)).toBeCloseTo(4, 9);
    expect(t.secToBeat(4)).toBeCloseTo(8, 9);
  });
  it('measures', () => {
    expect(t.beatsAtMeasure(1)).toBe(0);
    expect(t.beatsAtMeasure(3)).toBe(8);
    expect(t.beatsAtMeasure(2.5)).toBe(6);
    expect(t.measureAtBeat(8)).toBe(3);
    expect(t.measureAtBeat(6)).toBe(2.5);
  });
  it('positions', () => {
    expect(t.position(0)).toEqual({ measure: 1, beat: 1, frac: 0 });
    expect(t.position(5)).toEqual({ measure: 2, beat: 2, frac: 0 });
    expect(t.position(3.999)).toMatchObject({ measure: 1, beat: 4 });
    expect(t.position(7.5)).toMatchObject({ measure: 2, beat: 4 });
    expect(t.position(7.5).frac).toBeCloseTo(0.5, 9);
  });
  it('counts equal beats by default', () => {
    expect(t.countToBeat(16)).toBe(16);
    expect(t.countToSec(16)).toBeCloseTo(8, 9);
    expect(t.secToCount(8)).toBeCloseTo(16, 9);
    expect(t.countAtMeasure(5)).toBe(16);
  });
  it('round trips', () => {
    for (const s of [0, 0.123, 7.77, 100.5]) expect(t.beatToSec(t.secToBeat(s))).toBeCloseTo(s, 9);
    for (const c of [0, 1, 3.25, 99]) expect(t.secToCount(t.countToSec(c))).toBeCloseTo(c, 9);
  });
});

describe('offset', () => {
  const t = compileTempo(music({ offset: 1.25 }));
  it('shifts seconds, not beats', () => {
    expect(t.beatToSec(0)).toBeCloseTo(1.25, 9);
    expect(t.countToSec(2)).toBeCloseTo(2.25, 9);
    expect(t.secToBeat(1.25)).toBeCloseTo(0, 9);
  });
  it('time before the first downbeat is negative beats on the first tempo', () => {
    expect(t.secToBeat(0.25)).toBeCloseTo(-2, 9);
    expect(t.measureAtBeat(-2)).toBeCloseTo(0.5, 9);
    expect(t.beatToSec(-2)).toBeCloseTo(0.25, 9);
  });
});

describe('half-beat counts', () => {
  const t = compileTempo(music({ countUnit: 0.5 }));
  it('a count is half a beat', () => {
    expect(t.countToBeat(2)).toBe(1);
    expect(t.countToSec(1)).toBeCloseTo(0.25, 9);
    expect(t.countToSec(8)).toBeCloseTo(2, 9);
    expect(t.beatToCount(4)).toBe(8);
  });
  it('a 4/4 measure holds 8 counts', () => {
    expect(t.countAtMeasure(2)).toBe(8);
    expect(t.countAtMeasure(17)).toBe(128);
  });
});

describe('tempo changes', () => {
  // measures 1-2 at 120 (4/4 = 4 s), measures 3-4 at 60 (8 s), then 240 from measure 5
  const segs: TempoSegment[] = [
    { startMeasure: 1, bpm: 120, beatsPerMeasure: 4 },
    { startMeasure: 3, bpm: 60, beatsPerMeasure: 4 },
    { startMeasure: 5, bpm: 240, beatsPerMeasure: 4 },
  ];
  const t = compileTempo(music({ segments: segs }));
  it('accumulates seconds across segments', () => {
    expect(t.beatToSec(8)).toBeCloseTo(4, 9); // start of measure 3
    expect(t.beatToSec(12)).toBeCloseTo(8, 9); // 4 + 4 beats at 1 s
    expect(t.beatToSec(16)).toBeCloseTo(12, 9); // start of measure 5
    expect(t.beatToSec(20)).toBeCloseTo(13, 9); // 4 beats at 0.25 s
  });
  it('inverts across segments', () => {
    expect(t.secToBeat(4)).toBeCloseTo(8, 9);
    expect(t.secToBeat(10)).toBeCloseTo(14, 9);
    expect(t.secToBeat(13)).toBeCloseTo(20, 9);
    for (const s of [0, 3.9, 4, 5.5, 11.99, 12, 20]) expect(t.beatToSec(t.secToBeat(s))).toBeCloseTo(s, 9);
  });
  it('measures across segments', () => {
    expect(t.beatsAtMeasure(5)).toBe(16);
    expect(t.beatsAtMeasure(6)).toBe(20);
    expect(t.measureAtBeat(14)).toBeCloseTo(4.5, 9);
    expect(t.segmentAtMeasure(4)).toBe(1);
    expect(t.segmentAtMeasure(5)).toBe(2);
    expect(t.segmentAtBeat(15.999)).toBe(1);
    expect(t.beatDuration(17)).toBeCloseTo(0.25, 9);
  });
  it('the change takes effect exactly on the downbeat', () => {
    expect(t.position(8)).toEqual({ measure: 3, beat: 1, frac: 0 });
    expect(t.position(7.99)).toMatchObject({ measure: 2, beat: 4 });
  });
});

describe('meter changes', () => {
  // 4/4 for 2 measures (8 beats), then 3/4 for 2 measures (6 beats), then 6/8-ish 6 beats
  const segs: TempoSegment[] = [
    { startMeasure: 1, bpm: 120, beatsPerMeasure: 4 },
    { startMeasure: 3, bpm: 120, beatsPerMeasure: 3 },
    { startMeasure: 5, bpm: 90, beatsPerMeasure: 6, beatUnit: 8 },
  ];
  const t = compileTempo(music({ segments: segs }));
  it('measure starts follow the meter', () => {
    expect(t.beatsAtMeasure(3)).toBe(8);
    expect(t.beatsAtMeasure(4)).toBe(11);
    expect(t.beatsAtMeasure(5)).toBe(14);
    expect(t.beatsAtMeasure(6)).toBe(20);
  });
  it('positions inside shorter measures', () => {
    expect(t.position(11)).toEqual({ measure: 4, beat: 1, frac: 0 });
    expect(t.position(13.5)).toMatchObject({ measure: 4, beat: 3 });
    expect(t.position(14)).toEqual({ measure: 5, beat: 1, frac: 0 });
    expect(t.position(19)).toMatchObject({ measure: 5, beat: 6 });
  });
  it('count to measure at a meter change', () => {
    expect(t.countAtMeasure(5)).toBe(14);
    expect(formatMeasure(t.positionAtCount(14))).toBe('5');
    expect(formatMeasure(t.positionAtCount(15))).toBe('5.2');
  });
  it('combined tempo and meter change keeps time continuous', () => {
    expect(t.beatToSec(14)).toBeCloseTo(7, 9);
    expect(t.beatToSec(20)).toBeCloseTo(7 + 4, 9); // 6 beats at 90 bpm = 4 s
  });
});

describe('first set anchored to a later measure', () => {
  it('count 0 sits at the start of that measure', () => {
    const t = compileTempo(music({ offset: 2 }), 5);
    expect(t.startBeat).toBe(16);
    expect(t.countToSec(0)).toBeCloseTo(2 + 8, 9);
    expect(t.positionAtCount(0)).toEqual({ measure: 5, beat: 1, frac: 0 });
    expect(t.countAtMeasure(5)).toBe(0);
    expect(t.countAtMeasure(6)).toBe(4);
    expect(t.countAtMeasure(1)).toBe(-16); // before the first set
  });
});

describe('segments helpers', () => {
  it('sanitizes: sorts, dedupes, forces measure 1, clamps', () => {
    const s = sanitizeSegments([
      { startMeasure: 9, bpm: 500, beatsPerMeasure: 4 },
      { startMeasure: 3, bpm: 100, beatsPerMeasure: 3 },
      { startMeasure: 3, bpm: 110, beatsPerMeasure: 3 },
      { startMeasure: -4, bpm: 100, beatsPerMeasure: 4 },
      { startMeasure: NaN, bpm: 100, beatsPerMeasure: 4 },
    ]);
    expect(s.map((x) => x.startMeasure)).toEqual([1, 9]);
    expect(s[0].bpm).toBe(110);
    expect(s[1].bpm).toBe(300);
    expect(sanitizeSegments([])).toHaveLength(1);
    expect(sanitizeSegments(undefined)[0].startMeasure).toBe(1);
  });
  it('upsert replaces the change at a measure and remove keeps the first segment', () => {
    let s = sanitizeSegments([{ startMeasure: 1, bpm: 100, beatsPerMeasure: 4 }]);
    s = upsertSegment(s, { startMeasure: 5, bpm: 140, beatsPerMeasure: 3 });
    s = upsertSegment(s, { startMeasure: 5, bpm: 150, beatsPerMeasure: 3 });
    expect(s).toHaveLength(2);
    expect(s[1].bpm).toBe(150);
    expect(removeSegment(s, 5)).toHaveLength(1);
    expect(removeSegment(s, 1)).toHaveLength(2);
  });
  it('compile tolerates garbage', () => {
    const t = compileTempo({ offset: NaN, segments: [] });
    expect(t.beatToSec(2)).toBeCloseTo(1, 9);
  });
});

describe('set <-> measure anchoring', () => {
  const sets = (counts: number[], hold: number[] = []) =>
    buildTimeline(counts.map((c, i) => ({ counts: c, hold: hold[i] ?? 0 })));
  const t = compileTempo(music());
  it('shows the start measure of each set', () => {
    const tl = sets([0, 16, 8, 4]);
    expect(setMeasures(tl, t).map((p) => formatMeasure(p))).toEqual(['1', '5', '7', '8']);
  });
  it('counts to land a set on a measure', () => {
    const tl = sets([0, 16, 8]);
    // set 3 currently arrives at count 24 (measure 7); anchor it at measure 17 -> count 64, i.e. 48 after set 2
    expect(countsToAnchor(tl, t, 2, 17)).toBe(48);
    const tl2 = sets([0, 48, 8]);
    expect(tl2.arrive[1]).toBe(48);
  });
  it('takes the previous hold into account', () => {
    const tl = sets([0, 16, 8], [0, 4, 0]);
    expect(countsToAnchor(tl, t, 2, 7)).toBe(24 - 16 - 4);
  });
  it('works with half-beat counts and tempo changes', () => {
    const half = compileTempo(music({ countUnit: 0.5 }));
    const tl = sets([0, 8]);
    expect(countsToAnchor(tl, half, 1, 5)).toBe(32);
    const changed = compileTempo(
      music({
        segments: [
          { startMeasure: 1, bpm: 120, beatsPerMeasure: 4 },
          { startMeasure: 3, bpm: 60, beatsPerMeasure: 3 },
        ],
      }),
    );
    // measure 5 starts 8 + 6 = 14 beats in
    expect(countsToAnchor(sets([0, 4]), changed, 1, 5)).toBe(14);
  });
  it('rejects impossible anchors', () => {
    const tl = sets([0, 16, 8]);
    expect(countsToAnchor(tl, t, 0, 3)).toBeUndefined();
    expect(countsToAnchor(tl, t, 2, 4)).toBeUndefined(); // measure 4 is before set 2 (count 16)
    expect(countsToAnchor(tl, t, 2, 5)).toBeUndefined(); // lands on set 2 itself: 0 counts
    expect(countsToAnchor(tl, t, 9, 5)).toBeUndefined();
  });
});

describe('tap tempo', () => {
  const taps = (bpm: number, n: number, t0 = 1000) =>
    Array.from({ length: n }, (_, i) => t0 + (i * 60000) / bpm);
  it('needs 4 taps', () => {
    expect(bpmFromTaps(taps(120, 3))).toBeUndefined();
    expect(bpmFromTaps(taps(120, 4))).toEqual({ bpm: 120, taps: 4 });
  });
  it('averages jittery taps', () => {
    const t = taps(100, 9).map((x, i) => x + (i % 2 ? 15 : -15));
    expect(bpmFromTaps(t)!.bpm).toBeGreaterThan(98);
    expect(bpmFromTaps(t)!.bpm).toBeLessThan(102);
  });
  it('a long pause starts over', () => {
    const t = [...taps(60, 6), ...taps(150, 4, 60000)];
    expect(bpmFromTaps(t)).toEqual({ bpm: 150, taps: 4 });
    expect(bpmFromTaps([...taps(60, 6), ...taps(150, 3, 60000)])).toBeUndefined();
  });
  it('clamps to the supported range', () => {
    expect(bpmFromTaps(taps(1000, 5))!.bpm).toBe(300);
    expect(bpmFromTaps(taps(5, 5), 1e9)!.bpm).toBe(20);
  });
  it('identical timestamps give nothing', () => {
    expect(bpmFromTaps([5, 5, 5, 5])).toBeUndefined();
  });
});

describe('planAnchors', () => {
  const tempo = compileTempo({
    offset: 0,
    countUnit: 1,
    segments: [
      { startMeasure: 1, bpm: 120, beatsPerMeasure: 4 },
      { startMeasure: 5, bpm: 120, beatsPerMeasure: 3 },
    ],
  });
  it('lands anchored sets on their measure through a meter change', () => {
    // measures 1-4 = 16 beats, measure 5 = beat 16, measure 7 = beat 22
    const p = planAnchors(
      [
        { counts: 0, hold: 0 },
        { counts: 3, hold: 2, anchorMeasure: 5 },
        { counts: 3, hold: 0, anchorMeasure: 7 },
        { counts: 9, hold: 0 },
      ],
      tempo,
    );
    expect(p.counts).toEqual([0, 16, 4, 9]); // set 3: from 16 + 2 hold = 18 to 22
    expect(p.broken).toEqual([false, false, false, false]);
  });
  it('flags a measure that is already behind and keeps the stored counts', () => {
    const p = planAnchors(
      [
        { counts: 0, hold: 0 },
        { counts: 5, hold: 0, anchorMeasure: 1 },
      ],
      tempo,
    );
    expect(p.counts[1]).toBe(5);
    expect(p.broken[1]).toBe(true);
  });
});
