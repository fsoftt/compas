import { describe, expect, it } from 'vitest';
import { buildTimeline } from './animation';
import {
  angleDiff,
  autoFacing,
  bodyYaw,
  facingFor,
  facingsAt,
  facingsInto,
  FORWARD_CONE,
  MIN_MOVE,
} from './facing';
import { createProject, defaultVenue, newSet, type Project } from './model';

/** Two sets, one performer: set 1 at (50, 20), set 2 at (50 + dx, 20 + dy). */
function two(dx: number, dy: number, venue: Parameters<typeof defaultVenue>[0] = 'field'): Project {
  const p = createProject('f', defaultVenue(venue));
  p.performers = [{ id: 'a', label: 'T1', color: '#f00' }];
  const s2 = newSet('Dos', 8);
  p.sets = [p.sets[0], s2];
  p.sets[0].positions = { a: { x: 50, y: 20 } };
  s2.positions = { a: { x: 50 + dx, y: 20 + dy } };
  return p;
}

describe('automatic facing', () => {
  it('marching toward the audience keeps looking where it goes', () => {
    expect(autoFacing(0, 10)).toBe('move');
    expect(autoFacing(5, 10)).toBe('move');
    expect(autoFacing(-5, 10)).toBe('move');
  });
  it('sideways and backward moves look to the front', () => {
    expect(autoFacing(10, 0)).toBe('front');
    expect(autoFacing(-10, 0)).toBe('front');
    expect(autoFacing(0, -10)).toBe('front');
    expect(autoFacing(7, -7)).toBe('front');
  });
  it('the edge of the forward cone is forward, just past it is not', () => {
    const r = 10;
    expect(autoFacing(r * Math.sin(FORWARD_CONE - 0.01), r * Math.cos(FORWARD_CONE - 0.01))).toBe('move');
    expect(autoFacing(r * Math.sin(FORWARD_CONE + 0.01), r * Math.cos(FORWARD_CONE + 0.01))).toBe('front');
  });
  it('a tiny move has no direction', () => {
    expect(autoFacing(MIN_MOVE / 2, 0)).toBe('move');
    expect(autoFacing(0, 0)).toBe('move');
  });
});

describe('facingFor', () => {
  it('auto is the default, an explicit choice wins', () => {
    const p = two(10, 0);
    expect(facingFor(p, 1, 'a')).toBe('front');
    p.sets[1].positions.a.facing = 'move';
    expect(facingFor(p, 1, 'a')).toBe('move');
    p.sets[1].positions.a.facing = 'back';
    expect(facingFor(p, 1, 'a')).toBe('back');
  });
  it('with automatic orientation off, an unset facing follows the move', () => {
    const p = two(10, 0);
    p.settings.autoFacing = false;
    expect(facingFor(p, 1, 'a')).toBe('move');
    p.sets[1].positions.a.facing = 'front';
    expect(facingFor(p, 1, 'a')).toBe('front');
  });
  it('a street parade follows its march (no audience side to keep facing)', () => {
    const p = two(10, 0, 'street');
    expect(facingFor(p, 1, 'a')).toBe('move');
    p.sets[1].positions.a.facing = 'front';
    expect(facingFor(p, 1, 'a')).toBe('front');
  });
  it('the first set and unknown performers just move', () => {
    const p = two(10, 0);
    expect(facingFor(p, 0, 'a')).toBe('move');
    expect(facingFor(p, 1, 'nobody')).toBe('move');
    expect(facingFor(p, 7, 'a')).toBe('move');
  });
  it('facingsAt picks the set being walked into, and keeps it while holding', () => {
    const p = two(10, 0);
    const tl = buildTimeline(p.sets);
    expect(facingsAt(p, tl, 0).a).toBe('move'); // standing on set 1
    expect(facingsAt(p, tl, 3).a).toBe('front'); // sliding to set 2
    expect(facingsAt(p, tl, tl.total).a).toBe('front');
    expect(facingsInto(p, 1)).toEqual({ a: 'front' });
  });
});

describe('body yaw', () => {
  it('front is 0, back is pi, move follows the travel direction', () => {
    expect(bodyYaw('front', 1.2)).toBe(0);
    expect(bodyYaw('back', 1.2)).toBe(Math.PI);
    expect(bodyYaw('move', 1.2)).toBe(1.2);
    expect(bodyYaw('move', null)).toBe(0);
    expect(bodyYaw('front', null)).toBe(0);
  });
  it('angleDiff takes the short way round', () => {
    expect(angleDiff(0.1, -0.1)).toBeCloseTo(0.2);
    expect(angleDiff(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(-0.2);
    expect(angleDiff(Math.PI / 2, 0)).toBeCloseTo(Math.PI / 2);
  });
});
