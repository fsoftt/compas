import { describe, expect, it } from 'vitest';
import { hitHandle, hitTest, idsInScreenRect, selectionHandles } from './hit';
import {
  fitView,
  fitRegion,
  QUARTER,
  screenToWorld,
  shouldRotate,
  worldToScreen,
  defaultRegion,
} from './viewport';
import { defaultVenue } from './model';

const pos = { a: { x: 10, y: 10 }, b: { x: 12, y: 10 }, c: { x: 40, y: 30 } };

describe('view transform', () => {
  it('round-trips with and without rotation', () => {
    for (const rot of [0, QUARTER]) {
      const v = { scale: 3, ox: 17, oy: -4, rot };
      const s = worldToScreen(v, 12.5, 7);
      const w = screenToWorld(v, s.x, s.y);
      expect(w.x).toBeCloseTo(12.5);
      expect(w.y).toBeCloseTo(7);
    }
  });
  it('rotated view turns a wide venue upright and fits it', () => {
    const v = fitView(192, 85, 400, 800, 0, QUARTER);
    const a = worldToScreen(v, 0, 0);
    const b = worldToScreen(v, 192, 85);
    expect(Math.abs(b.y - a.y)).toBeCloseTo(800, 0);
    expect(Math.abs(b.x - a.x)).toBeLessThan(400);
  });
  it('fitRegion centers the region', () => {
    const v = fitRegion({ x: 100, y: 0, w: 80, h: 16 }, 400, 800, QUARTER);
    const c = worldToScreen(v, 140, 8);
    expect(c.x).toBeCloseTo(200);
    expect(c.y).toBeCloseTo(400);
  });
  it('decides when to rotate', () => {
    const field = defaultVenue('field');
    expect(shouldRotate('auto', field, 400, 800)).toBe(true);
    expect(shouldRotate('auto', field, 800, 400)).toBe(false);
    expect(shouldRotate('never', field, 400, 800)).toBe(false);
    expect(shouldRotate('always', field, 800, 400)).toBe(true);
    expect(shouldRotate('auto', { type: 'stage', width: 20, depth: 40 }, 400, 800)).toBe(false);
    expect(shouldRotate('auto', defaultVenue('street'), 400, 800)).toBe(true);
  });
  it('street default region is a window in the middle', () => {
    const r = defaultRegion(defaultVenue('street'));
    expect(r.w).toBe(80);
    expect(r.x).toBe(160);
  });
});

describe('hit testing', () => {
  it('finds the nearest dot within radius', () => {
    const v = { scale: 10, ox: 0, oy: 0, rot: 0 };
    expect(hitTest(pos, v, 101, 101, 12)).toBe('a');
    expect(hitTest(pos, v, 119, 101, 12)).toBe('b');
    expect(hitTest(pos, v, 160, 160, 12)).toBeNull();
  });
  it('hit testing works in a rotated view', () => {
    const v = { scale: 10, ox: 500, oy: 20, rot: QUARTER };
    const s = worldToScreen(v, 40, 30);
    expect(hitTest(pos, v, s.x + 2, s.y - 3, 12)).toBe('c');
    // the unrotated location of c must not hit anything
    expect(hitTest(pos, v, 400, 300, 12)).toBeNull();
  });
  it('screen-space marquee selects what looks enclosed in a rotated view', () => {
    const v = { scale: 10, ox: 500, oy: 20, rot: QUARTER };
    const sa = worldToScreen(v, 10, 10);
    const sb = worldToScreen(v, 12, 10);
    const rect = {
      x: Math.min(sa.x, sb.x) - 5,
      y: Math.min(sa.y, sb.y) - 5,
      w: Math.abs(sa.x - sb.x) + 10,
      h: Math.abs(sa.y - sb.y) + 10,
    };
    expect(idsInScreenRect(pos, v, rect).sort()).toEqual(['a', 'b']);
  });
  it('hits handles', () => {
    const v = { scale: 10, ox: 0, oy: 0, rot: 0 };
    const h = selectionHandles({ x: 10, y: 10, w: 2, h: 0 }, v);
    expect(hitHandle([h.rotate, h.scale], v, h.scale.x * 10 + 5, h.scale.y * 10 - 5, 24)).toBe(1);
    expect(hitHandle([h.rotate, h.scale], v, h.rotate.x * 10, h.rotate.y * 10, 24)).toBe(0);
    expect(hitHandle([h.rotate, h.scale], v, 0, 0, 24)).toBe(-1);
  });
});
