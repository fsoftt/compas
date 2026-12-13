import { describe, expect, it } from 'vitest';
import {
  alignPoints,
  bounds,
  distributePoints,
  flipPoints,
  rotatePoints,
  scalePoints,
  DEG,
  normRect,
} from './geometry';
import {
  arcByCenter,
  arcShape,
  autoGrid,
  circleShape,
  gridShape,
  lineShape,
  radiusForSpacing,
} from './shapes';
import { defaultShape, setSpacing, shapePoints, currentSpacing } from './shapeTool';
import { placeBlock, nextLabelNumber } from './placement';

const close = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
};

describe('transforms', () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 4, y: 0 },
    { x: 4, y: 2 },
  ];
  it('bounds', () => expect(bounds(pts)).toEqual({ x: 0, y: 0, w: 4, h: 2 }));
  it('rotates 90 degrees about a center', () => {
    const r = rotatePoints([{ x: 2, y: 0 }], { x: 0, y: 0 }, 90 * DEG);
    close(r[0], { x: 0, y: 2 });
  });
  it('rotating by 15 deg twelve times is identity', () => {
    let p = [{ x: 3, y: 1 }];
    for (let i = 0; i < 24; i++) p = rotatePoints(p, { x: 1, y: 1 }, 15 * DEG);
    close(p[0], { x: 3, y: 1 });
  });
  it('scales about center', () => {
    const r = scalePoints(pts, { x: 0, y: 0 }, 2);
    expect(r[1]).toEqual({ x: 8, y: 0 });
    expect(r[2]).toEqual({ x: 8, y: 4 });
  });
  it('flips H and V', () => {
    expect(flipPoints(pts, { x: 2, y: 1 }, 'h')[0]).toEqual({ x: 4, y: 0 });
    expect(flipPoints(pts, { x: 2, y: 1 }, 'v')[0]).toEqual({ x: 0, y: 2 });
  });
  it('aligns', () => {
    expect(alignPoints(pts, 'left').map((p) => p.x)).toEqual([0, 0, 0]);
    expect(alignPoints(pts, 'right').map((p) => p.x)).toEqual([4, 4, 4]);
    expect(alignPoints(pts, 'center').map((p) => p.x)).toEqual([2, 2, 2]);
    expect(alignPoints(pts, 'top').map((p) => p.y)).toEqual([0, 0, 0]);
    expect(alignPoints(pts, 'bottom').map((p) => p.y)).toEqual([2, 2, 2]);
    expect(alignPoints(pts, 'middle').map((p) => p.y)).toEqual([1, 1, 1]);
  });
  it('distributes evenly keeping ends and order', () => {
    const r = distributePoints(
      [
        { x: 0, y: 0 },
        { x: 9, y: 1 },
        { x: 3, y: 2 },
        { x: 10, y: 3 },
      ],
      'h',
    );
    const xs = r.map((p) => p.x);
    expect(xs[0]).toBe(0);
    expect(xs[3]).toBe(10);
    expect(xs[2]).toBeCloseTo(10 / 3);
    expect(xs[1]).toBeCloseTo(20 / 3);
    expect(r.map((p) => p.y)).toEqual([0, 1, 2, 3]);
  });
  it('normRect handles any drag direction', () => {
    expect(normRect({ x: 5, y: 5 }, { x: 1, y: 2 })).toEqual({ x: 1, y: 2, w: 4, h: 3 });
  });
});

describe('shapes', () => {
  it('line is evenly spaced including ends', () => {
    const l = lineShape({ x: 0, y: 0 }, { x: 8, y: 0 }, 5);
    expect(l.map((p) => p.x)).toEqual([0, 2, 4, 6, 8]);
    expect(lineShape({ x: 0, y: 0 }, { x: 8, y: 0 }, 1)).toEqual([{ x: 4, y: 0 }]);
  });
  it('grid is centered with spacing', () => {
    const g = gridShape({ x: 10, y: 10 }, 2, 3, 2, 6);
    expect(g).toHaveLength(6);
    expect(g[0]).toEqual({ x: 8, y: 9 });
    expect(g[5]).toEqual({ x: 12, y: 11 });
    expect(gridShape({ x: 0, y: 0 }, 2, 3, 2, 4)).toHaveLength(4);
  });
  it('autoGrid covers n', () => {
    for (const n of [1, 2, 5, 12, 17]) {
      const { rows, cols } = autoGrid(n);
      expect(rows * cols).toBeGreaterThanOrEqual(n);
    }
  });
  it('circle points are equidistant from center and from each other', () => {
    const c = circleShape({ x: 5, y: 5 }, 4, 8);
    for (const p of c) expect(Math.hypot(p.x - 5, p.y - 5)).toBeCloseTo(4);
    const d = (i: number, j: number) => Math.hypot(c[i].x - c[j].x, c[i].y - c[j].y);
    expect(d(0, 1)).toBeCloseTo(d(3, 4));
    expect(radiusForSpacing(d(0, 1), 8)).toBeCloseTo(4);
  });
  it('arc passes through its three points', () => {
    const a = { x: -4, y: 0 };
    const b = { x: 0, y: -4 };
    const c = { x: 4, y: 0 };
    const arc = arcShape(a, b, c, 5);
    close(arc[0], a);
    close(arc[2], b);
    close(arc[4], c);
    for (const p of arc) expect(Math.hypot(p.x, p.y)).toBeCloseTo(4);
  });
  it('arc picks the side that contains the middle point', () => {
    const arc = arcShape({ x: -4, y: 0 }, { x: 0, y: 4 }, { x: 4, y: 0 }, 3);
    close(arc[1], { x: 0, y: 4 });
  });
  it('collinear arc degrades to a line', () => {
    const arc = arcShape({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 4, y: 0 }, 3);
    expect(arc.map((p) => p.x)).toEqual([0, 2, 4]);
  });
  it('arc by center, radius and sweep', () => {
    const a = arcByCenter({ x: 0, y: 0 }, 2, 0, Math.PI, 3);
    close(a[0], { x: 2, y: 0 });
    close(a[1], { x: 0, y: 2 });
    close(a[2], { x: -2, y: 0 });
  });
});

describe('shape tool', () => {
  it('default line has the requested interval', () => {
    const s = defaultShape('line', { x: 50, y: 20 }, 6, 2);
    const p = shapePoints(s, 6);
    expect(Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y)).toBeCloseTo(2);
    expect(currentSpacing(s, 6)).toBeCloseTo(2);
  });
  it('setSpacing resizes a line and a circle', () => {
    const l = setSpacing(defaultShape('line', { x: 0, y: 0 }, 5, 2), 3, 5);
    expect(currentSpacing(l, 5)).toBeCloseTo(3);
    const c = setSpacing(defaultShape('circle', { x: 0, y: 0 }, 10, 2), 4, 10);
    expect(currentSpacing(c, 10)).toBeCloseTo(4);
    const pts = shapePoints(c, 10);
    expect(Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)).toBeCloseTo(4);
  });
  it('block uses rows, cols, spacing', () => {
    const s = { ...defaultShape('block', { x: 0, y: 0 }, 6, 2), rows: 2, cols: 3 };
    expect(shapePoints(s, 6)).toHaveLength(6);
  });
});

describe('placement', () => {
  it('places a block centered when free', () => {
    const p = placeBlock(4, { x: 50, y: 20 }, []);
    const b = bounds(p)!;
    expect(b.x + b.w / 2).toBeCloseTo(50);
  });
  it('does not overlap existing performers', () => {
    const first = placeBlock(9, { x: 50, y: 20 }, []);
    const second = placeBlock(9, { x: 50, y: 20 }, first);
    for (const a of first)
      for (const b of second) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(2);
  });
  it('keeps 2 steps between everyone, also inside a narrow venue (street)', () => {
    const venue = { w: 400, h: 16 };
    const a = placeBlock(40, { x: 200, y: 8 }, [], 2, 2, venue);
    const b = placeBlock(40, { x: 200, y: 8 }, a, 2, 2, venue);
    const all = [...a, ...b];
    expect(all).toHaveLength(80);
    for (const p of all) {
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(16);
    }
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++)
        expect(Math.hypot(all[i].x - all[j].x, all[i].y - all[j].y)).toBeGreaterThanOrEqual(2 - 1e-9);
  });
  it('labels continue after the highest number', () => {
    expect(nextLabelNumber(['T1', 'T2', 'T7', 'TB3'], 'T')).toBe(8);
    expect(nextLabelNumber([], 'T')).toBe(1);
  });
});
