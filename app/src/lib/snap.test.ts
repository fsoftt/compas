import { describe, expect, it } from 'vitest';
import { clampPoint, snapDelta, snapPoint, snapValue } from './snap';

describe('snap', () => {
  it('snaps to step and half step', () => {
    expect(snapPoint({ x: 3.4, y: 2.6 }, 'step')).toEqual({ x: 3, y: 3 });
    expect(snapPoint({ x: 3.3, y: 2.8 }, 'half')).toEqual({ x: 3.5, y: 3 });
    expect(snapPoint({ x: 3.3, y: 2.8 }, 'off')).toEqual({ x: 3.3, y: 2.8 });
  });
  it('no negative zero', () => expect(Object.is(snapValue(-0.2, 1), 0)).toBe(true));
  it('snapDelta lands the anchor on the grid', () => {
    const d = snapDelta({ x: 10.3, y: 5 }, 2.4, 0.2, 'step');
    expect(10.3 + d.x).toBeCloseTo(13);
    expect(5 + d.y).toBeCloseTo(5);
  });
  it('clamps to the venue', () => expect(clampPoint({ x: -3, y: 99 }, 10, 20)).toEqual({ x: 0, y: 20 }));
});

describe('shape targets', () => {
  it('snap to the grid when on, stay inside the venue, untouched when off', async () => {
    const { defaultShape, shapeTargets } = await import('./shapeTool');
    const s = defaultShape('circle', { x: 20.3, y: 10.4 }, 7, 2);
    for (const p of shapeTargets(s, 7, 'step', 60, 40)) {
      expect(Number.isInteger(p.x) && Number.isInteger(p.y)).toBe(true);
    }
    for (const p of shapeTargets(s, 7, 'half', 60, 40)) expect((p.x * 2) % 1).toBe(0);
    expect(shapeTargets(s, 7, 'off', 60, 40).some((p) => !Number.isInteger(p.x))).toBe(true);
    const edge = defaultShape('line', { x: 2, y: 2 }, 12, 3);
    for (const p of shapeTargets(edge, 12, 'step', 20, 20)) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(20);
    }
  });
});
