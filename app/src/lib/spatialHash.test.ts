import { describe, expect, it } from 'vitest';
import { pairsWithin, pairsWithinBrute } from './spatialHash';

/** Small seeded generator (mulberry32) so failures reproduce. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const norm = (p: [number, number][]) => p.map(([a, b]) => `${a}-${b}`).sort();

describe('spatial hash', () => {
  it('matches brute force on random point sets (property)', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const rand = rng(seed);
      const n = 1 + Math.floor(rand() * 120);
      const span = 5 + rand() * 80;
      const r = 0.25 + rand() * 4;
      const xs = Array.from({ length: n }, () => (rand() - 0.2) * span);
      const ys = Array.from({ length: n }, () => (rand() - 0.5) * span);
      expect(norm(pairsWithin(xs, ys, r))).toEqual(norm(pairsWithinBrute(xs, ys, r)));
    }
  });
  it('handles negative coordinates, duplicates and cell borders', () => {
    const xs = [-1, -1, 0, 1, 1.0000001, 2];
    const ys = [-1, -1, 0, 0, 0, 0];
    expect(norm(pairsWithin(xs, ys, 1))).toEqual(norm(pairsWithinBrute(xs, ys, 1)));
    expect(pairsWithin(xs, ys, 1)).toContainEqual([0, 1]);
  });
  it('exactly one step apart is not closer than one step', () => {
    expect(pairsWithin([0, 1], [0, 0], 1)).toHaveLength(0);
    expect(pairsWithin([0, 0.99], [0, 0], 1)).toHaveLength(1);
  });
  it('ignores NaN points and a non positive radius', () => {
    expect(pairsWithin([0, NaN], [0, NaN], 1)).toHaveLength(0);
    expect(pairsWithin([0, 0], [0, 0], 0)).toHaveLength(0);
  });
});
