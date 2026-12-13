import { describe, expect, it } from 'vitest';
import { buildPeaks, computePeaks, mergePeaks, mixMono, peakColumns, pickLevel } from './peaks';
import { clickTrack, estimateBpm } from './bpm';

describe('peaks', () => {
  it('min/max per block, with a shorter last block', () => {
    const s = Float32Array.from([0, 0.5, -0.25, 0.1, 0.9, -0.9, 0.2]);
    expect(Array.from(computePeaks(s, 3))).toEqual([-0.25, 0.5, -0.9, 0.9, 0.2, 0.2].map(Math.fround));
  });
  it('empty input has no peaks', () => {
    expect(computePeaks(new Float32Array(0), 128)).toHaveLength(0);
  });
  it('merging equals computing at the coarser size', () => {
    const s = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 7) * (i % 13) * 0.07);
    const fine = computePeaks(s, 10);
    expect(Array.from(mergePeaks(fine, 5))).toEqual(Array.from(computePeaks(s, 50)));
    expect(Array.from(mergePeaks(fine, 7))).toEqual(Array.from(computePeaks(s, 70)));
  });
  it('mixes channels to mono without touching the inputs', () => {
    const a = Float32Array.from([1, 0, -1]);
    const b = Float32Array.from([0, 1, -1]);
    expect(Array.from(mixMono([a, b]))).toEqual([0.5, 0.5, -1]);
    expect(Array.from(a)).toEqual([1, 0, -1]);
    expect(mixMono([a])).toBe(a);
  });
  it('builds every level and keeps the loudest sample at all of them', () => {
    const s = new Float32Array(44100 * 3);
    s[100000] = 0.8;
    s[5] = -0.6;
    const p = buildPeaks(s, 44100);
    expect(p.levels.map((l) => l.spp)).toEqual([128, 512, 2048, 8192, 32768]);
    expect(p.duration).toBeCloseTo(3, 9);
    for (const l of p.levels) {
      expect(Math.max(...Array.from(l.data).filter((_, i) => i % 2 === 1))).toBeCloseTo(0.8, 6);
      expect(Math.min(...Array.from(l.data).filter((_, i) => i % 2 === 0))).toBeCloseTo(-0.6, 6);
      expect(l.data.length / 2).toBe(Math.ceil(s.length / l.spp));
    }
  });
  it('picks the coarsest level with a peak per pixel at least', () => {
    const p = buildPeaks(new Float32Array(100000), 44100);
    expect(pickLevel(p, 10).spp).toBe(128);
    expect(pickLevel(p, 600).spp).toBe(512);
    expect(pickLevel(p, 1e9).spp).toBe(32768);
  });
  it('columns for a window: loud part and silence outside the audio', () => {
    const s = new Float32Array(44100 * 2);
    for (let i = 44100; i < 44100 + 4410; i++) s[i] = i % 2 ? 0.5 : -0.5;
    const p = buildPeaks(s, 44100);
    // 100 px over 0..4 s: 40 ms per px; the burst is at 1.0 s..1.1 s = px 25..27
    const cols = peakColumns(p, 0, 0.04, 100);
    expect(cols[25 * 2 + 1]).toBeCloseTo(0.5, 6);
    expect(cols[10 * 2 + 1]).toBe(0);
    expect(cols[80 * 2]).toBe(0); // past the end
    expect(cols[80 * 2 + 1]).toBe(0);
    // a window starting before the audio does not crash
    expect(peakColumns(p, -1, 0.04, 50)).toHaveLength(100);
  });
});

describe('tempo suggestion', () => {
  it.each([100, 132, 76, 150])('finds %i bpm in a click track', (bpm) => {
    const est = estimateBpm(clickTrack(bpm, 30), 44100)!;
    expect(est).toBeDefined();
    expect(Math.abs(est.bpm - bpm)).toBeLessThan(0.5);
    expect(est.confidence).toBeGreaterThan(2);
  });
  it('works when the first beat is late and the sample rate differs', () => {
    const est = estimateBpm(clickTrack(120, 20, 22050, 0.37), 22050)!;
    expect(Math.abs(est.bpm - 120)).toBeLessThan(1);
  });
  it('gives nothing for silence or very short audio', () => {
    expect(estimateBpm(new Float32Array(44100 * 20), 44100)).toBeUndefined();
    expect(estimateBpm(clickTrack(120, 2), 44100)).toBeUndefined();
  });
});
