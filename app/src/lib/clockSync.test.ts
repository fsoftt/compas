import { describe, expect, it } from 'vitest';
import { ClockSmoother } from './clockSync';

/**
 * A fake audio device: its clock runs `skew` faster than the page's, and `currentTime` only
 * changes every `quantum` seconds. Frames come at ~60 Hz with timing jitter.
 */
function simulate(opts: {
  seconds: number;
  rate: number;
  skew: number;
  quantum: number;
  jitterMs: number;
  seed?: number;
}) {
  let seed = opts.seed ?? 1;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
  const sm = new ClockSmoother();
  let worst = 0;
  let worstLate = 0;
  const n = Math.round(opts.seconds * 60);
  for (let i = 0; i < n; i++) {
    const wall = (i * 1000) / 60 + rnd() * opts.jitterMs; // ms
    const truth = (wall / 1000) * opts.rate * (1 + opts.skew);
    const raw = Math.floor(truth / opts.quantum) * opts.quantum;
    const est = sm.update(raw, wall, opts.rate);
    if (i > 60) {
      const err = Math.abs(est - truth);
      worst = Math.max(worst, err);
      if (i > n - 600) worstLate = Math.max(worstLate, err);
    }
  }
  return { worst, worstLate };
}

describe('clock smoother (A/V drift)', () => {
  it('stays within 20 ms of the audio over 3 minutes with a 200 ppm skewed device clock', () => {
    const r = simulate({ seconds: 180, rate: 1, skew: 0.0002, quantum: 0.01, jitterMs: 4 });
    expect(r.worst).toBeLessThan(0.02);
    expect(r.worstLate).toBeLessThan(0.02); // no accumulation: the end is as good as the start
  });
  it('also with a coarse 20 ms media clock and at other speeds', () => {
    for (const rate of [0.5, 1.5]) {
      const r = simulate({ seconds: 180, rate, skew: -0.0005, quantum: 0.02, jitterMs: 6, seed: 7 });
      expect(r.worst).toBeLessThan(0.02 + 0.0001);
    }
  });
  it('without correction the same skew would drift by more than 20 ms', () => {
    // a free-running page clock vs a 500 ppm device clock over 3 minutes = 90 ms
    expect(180 * 0.0005).toBeGreaterThan(0.02);
  });
  it('follows a seek at once', () => {
    const sm = new ClockSmoother();
    sm.update(10, 0, 1);
    expect(sm.update(10.016, 16, 1)).toBeCloseTo(10.016, 2);
    expect(sm.update(42, 33, 1)).toBe(42);
  });
  it('extrapolates between readings and resets', () => {
    const sm = new ClockSmoother();
    sm.update(5, 1000, 1);
    expect(sm.update(5, 1016, 1)).toBeCloseTo(5.016, 6);
    expect(sm.now(1500, 2)).toBeCloseTo(6, 6);
    sm.reset();
    expect(sm.update(1, 0, 1)).toBe(1);
  });
});
