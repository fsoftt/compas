import { describe, expect, it } from 'vitest';
import {
  assign,
  assignBySection,
  assignOptimal,
  countCrossings,
  hungarian,
  maxTravel,
  reduceCrossings,
  segmentsCross,
  totalTravel,
} from './assign';
import type { Pt } from './geometry';

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const randPts = (r: () => number, n: number, span = 50): Pt[] =>
  Array.from({ length: n }, () => ({ x: r() * span, y: r() * span }));

function perms(n: number): number[][] {
  const out: number[][] = [];
  const rec = (cur: number[], rest: number[]) => {
    if (!rest.length) return void out.push(cur);
    rest.forEach((x, i) => rec([...cur, x], [...rest.slice(0, i), ...rest.slice(i + 1)]));
  };
  rec(
    [],
    Array.from({ length: n }, (_, i) => i),
  );
  return out;
}

describe('hungarian', () => {
  it('matches brute force for n <= 7 (total cost)', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(seed);
      const n = 1 + (seed % 7);
      const cost = Array.from({ length: n }, () => Array.from({ length: n }, () => Math.floor(r() * 30)));
      const a = hungarian(cost);
      const got = a.reduce((s, j, i) => s + cost[i][j], 0);
      let best = Infinity;
      for (const p of perms(n))
        best = Math.min(
          best,
          p.reduce((s, j, i) => s + cost[i][j], 0),
        );
      expect(got).toBe(best);
      expect(new Set(a).size).toBe(n);
    }
  });
  it('handles more columns than rows', () => {
    expect(hungarian([[5, 1, 9]])).toEqual([1]);
  });
  it('is fast enough for 200', () => {
    const r = rng(7);
    const from = randPts(r, 200);
    const to = randPts(r, 200);
    const t0 = performance.now();
    const a = assignOptimal(from, to);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(new Set(a).size).toBe(200);
  });
});

describe('assignOptimal', () => {
  it('minimises total distance, optimal vs brute force', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const r = rng(100 + seed);
      const n = 2 + (seed % 6);
      const from = randPts(r, n);
      const to = randPts(r, n);
      const a = assignOptimal(from, to);
      let best = Infinity;
      for (const p of perms(n)) best = Math.min(best, totalTravel(from, to, p));
      expect(totalTravel(from, to, a)).toBeCloseTo(best, 9);
    }
  });
  it('max metric minimises the longest walk (vs brute force) and is never worse than total on it', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const r = rng(300 + seed);
      const n = 2 + (seed % 6);
      const from = randPts(r, n);
      const to = randPts(r, n);
      const a = assignOptimal(from, to, 'max');
      let best = Infinity;
      for (const p of perms(n)) best = Math.min(best, maxTravel(from, to, p));
      expect(maxTravel(from, to, a)).toBeCloseTo(best, 9);
      expect(maxTravel(from, to, a)).toBeLessThanOrEqual(maxTravel(from, to, assignOptimal(from, to)) + 1e-9);
    }
  });
  it('optimal total has no crossing paths (up to ties)', () => {
    const r = rng(5);
    const from = randPts(r, 30);
    const to = randPts(r, 30);
    expect(countCrossings(from, to, assignOptimal(from, to))).toBe(0);
  });
  it('rejects different counts', () => {
    expect(() => assignOptimal([{ x: 0, y: 0 }], [])).toThrow();
  });
});

describe('sections', () => {
  it('keeps each section in one block of the target', () => {
    // 3 sections of 4 standing in 3 rows; target = a 12-point vertical line
    const from: Pt[] = [];
    const sec: string[] = [];
    ['a', 'b', 'c'].forEach((s, row) => {
      for (let i = 0; i < 4; i++) {
        from.push({ x: i * 2, y: row * 4 });
        sec.push(s);
      }
    });
    const to = Array.from({ length: 12 }, (_, i) => ({ x: 20, y: i * 2 }));
    const a = assignBySection(from, to, sec);
    const idxOf = (s: string) => a.filter((_, i) => sec[i] === s).sort((x, y) => x - y);
    for (const s of ['a', 'b', 'c']) {
      const idx = idxOf(s);
      expect(idx[idx.length - 1] - idx[0]).toBe(3); // 4 consecutive targets
    }
    expect(new Set(a).size).toBe(12);
    // rows keep their order along the line
    expect(Math.max(...idxOf('a'))).toBeLessThan(Math.min(...idxOf('b')));
    expect(Math.max(...idxOf('b'))).toBeLessThan(Math.min(...idxOf('c')));
  });
  it('is a permutation with a single section too', () => {
    const r = rng(9);
    const from = randPts(r, 10);
    const to = randPts(r, 10);
    const a = assign(from, to, { sections: new Array(10).fill('x') });
    expect(new Set(a).size).toBe(10);
  });
});

describe('crossings (2-opt)', () => {
  it('detects proper crossings only', () => {
    expect(segmentsCross({ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 2, y: 0 })).toBe(true);
    expect(segmentsCross({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 0 }, { x: 4, y: 0 })).toBe(false);
    expect(segmentsCross({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 })).toBe(false);
  });
  it('uncrosses a simple X', () => {
    const from = [
      { x: 0, y: 0 },
      { x: 0, y: 10 },
    ];
    const to = [
      { x: 10, y: 10 },
      { x: 10, y: 0 },
    ];
    expect(countCrossings(from, to, [0, 1])).toBe(1);
    expect(reduceCrossings(from, to, [0, 1])).toEqual([1, 0]);
  });
  it('reduces the crossings of a random assignment, never adds any', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const r = rng(900 + seed);
      const n = 20 + seed * 3;
      const from = randPts(r, n);
      const to = randPts(r, n);
      const ident = Array.from({ length: n }, (_, i) => i);
      const before = countCrossings(from, to, ident);
      const after = reduceCrossings(from, to, ident);
      expect(new Set(after).size).toBe(n);
      expect(countCrossings(from, to, after)).toBeLessThan(before);
    }
  });
  it('avoidCrossings option works on top of the section blocks', () => {
    const r = rng(77);
    const from = randPts(r, 24);
    const to = randPts(r, 24);
    const sections = from.map((_, i) => ['a', 'b', 'c'][i % 3]);
    const plain = assign(from, to, { sections });
    const fixed = assign(from, to, { sections, avoidCrossings: true });
    expect(countCrossings(from, to, fixed)).toBeLessThanOrEqual(countCrossings(from, to, plain));
    expect(new Set(fixed).size).toBe(24);
  });
});
