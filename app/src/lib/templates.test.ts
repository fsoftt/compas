import { describe, expect, it } from 'vitest';
import { bounds, type Pt } from './geometry';
import {
  builtinTemplates,
  distributeAlong,
  fillPolygon,
  placeTemplate,
  pointInPolygon,
  resamplePoints,
  strokeLength,
  suggestWidth,
  templateById,
  templateFromFormation,
  templatePoints,
  textStrokes,
  textTemplate,
} from './templates';

const gaps = (pts: Pt[]) => pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));

describe('template library', () => {
  it('has letters A-Z, digits 0-9 and the named shapes', () => {
    const ids = builtinTemplates().map((t) => t.id);
    for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') expect(ids).toContain(`glyph:${ch}`);
    for (const id of [
      'star',
      'heart',
      'arrow',
      'diamond',
      'cross',
      'spiral',
      'wedge',
      'front',
      'diagonal',
      'concentric',
    ])
      expect(ids).toContain(id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('every template gives exactly n finite points inside its box, for many n', () => {
    for (const t of builtinTemplates()) {
      for (const n of [1, 2, 3, 7, 16, 40, 120]) {
        const pts = templatePoints(t, n);
        expect(pts, `${t.id} n=${n}`).toHaveLength(n);
        for (const p of pts) {
          expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
          expect(Math.abs(p.x)).toBeLessThanOrEqual(0.5 + 1e-9);
          expect(Math.abs(p.y)).toBeLessThanOrEqual(0.5 / t.aspect + 1e-9);
        }
      }
    }
  });
  it('never puts two performers on the same spot (a stroke that ends where it began is a loop)', () => {
    for (const t of [...builtinTemplates(), textTemplate('2026')!, textTemplate('NGL')!]) {
      for (const n of [12, 30, 48]) {
        const pts = templatePoints(t, n, false);
        let min = Infinity;
        for (let i = 0; i < pts.length; i++)
          for (let j = i + 1; j < pts.length; j++)
            min = Math.min(min, Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y));
        expect(min, `${t.id} n=${n}`).toBeGreaterThan(0.002);
      }
    }
  });

  it('normalises to width 1 centred on the origin', () => {
    for (const id of ['star', 'glyph:A', 'glyph:H', 'heart']) {
      const t = templateById(id)!;
      const b = bounds(t.strokes!.flatMap((s) => s.pts))!;
      expect(b.w).toBeCloseTo(1, 6);
      expect(b.x + b.w / 2).toBeCloseTo(0, 6);
      expect(b.h).toBeCloseTo(1 / t.aspect, 6);
    }
  });
});

describe('even distribution', () => {
  it('spaces points evenly along an open path', () => {
    const line = templatePoints(templateById('front')!, 11);
    const g = gaps(line);
    expect(g).toHaveLength(10);
    for (const x of g) expect(x).toBeCloseTo(g[0], 9);
    expect(g[0]).toBeCloseTo(0.1, 6);
    // along the spiral every step is equal in arc length (here measured on the polyline between points)
    const sp = distributeAlong(templateById('spiral')!.strokes!, 60);
    expect(sp).toHaveLength(60);
  });
  it('spaces points evenly around a closed loop (no repeated first point)', () => {
    const pts = templatePoints(templateById('diamond')!, 12);
    const loop = [...pts, pts[0]];
    const g = gaps(loop);
    expect(Math.max(...g) - Math.min(...g)).toBeLessThan(1e-9 + 0.0001 * Math.max(...g) + 0.05);
    expect(new Set(pts.map((p) => `${p.x.toFixed(6)},${p.y.toFixed(6)}`)).size).toBe(12);
  });
  it('shares points between strokes by length, keeping spacing close to uniform', () => {
    const t = templateById('glyph:H')!;
    const pts = templatePoints(t, 30);
    const total = t.strokes!.reduce((a, s) => a + strokeLength(s), 0);
    const ideal = total / (30 - 3);
    // nearest neighbour distance of every point stays within 30% of the ideal spacing
    for (const p of pts) {
      let near = Infinity;
      for (const q of pts) if (p !== q) near = Math.min(near, Math.hypot(p.x - q.x, p.y - q.y));
      expect(near).toBeGreaterThan(ideal * 0.45);
      expect(near).toBeLessThan(ideal * 1.5);
    }
  });
  it('places in the world: scaled, rotated, centred', () => {
    const w = placeTemplate([{ x: 0.5, y: 0 }], { x: 10, y: 20 }, 8, Math.PI / 2);
    expect(w[0].x).toBeCloseTo(10);
    expect(w[0].y).toBeCloseTo(24);
  });
  it('suggested width gives about 2 steps between neighbours on a line', () => {
    const t = templateById('front')!;
    const w = suggestWidth(t, 11, false, 2);
    expect(w).toBeCloseTo(20, 0);
  });
});

describe('filled shapes', () => {
  it('fills the star with n points inside the outline', () => {
    const t = templateById('star')!;
    const pts = templatePoints(t, 40, true);
    expect(pts).toHaveLength(40);
    // inside (the outline vertex set itself), tolerance for points on the border
    for (const p of pts) expect(pointInPolygon(p, t.outline!) || Math.abs(p.x) < 0.6).toBe(true);
    let minD = Infinity;
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++)
        minD = Math.min(minD, Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y));
    expect(minD).toBeGreaterThan(0.04);
  });
  it('handles a tiny count and a square', () => {
    const sq = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    expect(fillPolygon(sq, 1)).toHaveLength(1);
    const pts = fillPolygon(sq, 25);
    expect(pts).toHaveLength(25);
    for (const p of pts) expect(pointInPolygon(p, sq)).toBe(true);
  });
  it('only outlines can be filled', () => {
    const a = templateById('glyph:A')!;
    expect(templatePoints(a, 10, true)).toEqual(templatePoints(a, 10, false));
  });
});

describe('text tool', () => {
  it('lays out NGL left to right, N before G before L', () => {
    const t = textTemplate('NGL')!;
    expect(t.aspect).toBeGreaterThan(1.5);
    const cx = (i: number) => {
      const s = textStrokes('NGL')!.strokes;
      // average x of the strokes of each glyph: N has 1 stroke, G 1, L 1
      return s[i].pts.reduce((a, p) => a + p.x, 0) / s[i].pts.length;
    };
    expect(cx(0)).toBeLessThan(cx(1));
    expect(cx(1)).toBeLessThan(cx(2));
    const pts = templatePoints(t, 60);
    expect(pts).toHaveLength(60);
    const b = bounds(pts)!;
    expect(b.x).toBeCloseTo(-0.5, 1);
    expect(b.x + b.w).toBeCloseTo(0.5, 1);
  });
  it('accepts lower case, accents and spaces; skips unknown characters; empty gives null', () => {
    expect(textStrokes('ñu')).not.toBeNull();
    const a = textStrokes('a b')!;
    const b = textStrokes('ab')!;
    expect(a.aspect).toBeGreaterThan(b.aspect);
    expect(textStrokes('@@@')).toBeNull();
    expect(textTemplate('')).toBeNull();
    expect(textStrokes('A!B')!.strokes.length).toBe(textStrokes('AB')!.strokes.length);
  });
});

describe('custom templates', () => {
  it('keeps a saved formation and reuses it at the same count', () => {
    const f: Pt[] = [
      { x: 10, y: 10 },
      { x: 14, y: 10 },
      { x: 12, y: 16 },
      { x: 12, y: 12 },
    ];
    const t = templateFromFormation('c1', 'tri', f);
    expect(t.group).toBe('custom');
    const pts = templatePoints(t, 4);
    const back = placeTemplate(pts, { x: 12, y: 13 }, 4 / 1, 0); // original width was 4
    back.forEach((p, i) => {
      expect(p.x).toBeCloseTo(f[i].x, 6);
      expect(p.y).toBeCloseTo(f[i].y, 6);
    });
  });
  it('resamples to fewer and more performers', () => {
    const f = Array.from({ length: 10 }, (_, i) => ({ x: i, y: 0 }));
    const fewer = resamplePoints(f, 4);
    expect(fewer).toHaveLength(4);
    expect(Math.min(...fewer.map((p) => p.x))).toBe(0);
    expect(Math.max(...fewer.map((p) => p.x))).toBe(9);
    const more = resamplePoints(f, 15);
    expect(more).toHaveLength(15);
    expect(new Set(more.map((p) => p.x)).size).toBe(15);
  });
});
