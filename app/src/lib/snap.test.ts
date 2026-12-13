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
