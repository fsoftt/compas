import { describe, expect, it } from 'vitest';
import {
  buildTimeline,
  defaultCtrl,
  followCtrl,
  formatPosition,
  formatStep,
  MAX_STRIDE,
  nearestSet,
  nextCount,
  lerpPosition,
  nextSetTime,
  pathPoint,
  positionAt,
  prevCount,
  prevSetTime,
  quadLength,
  setAt,
  stepInfo,
  stepInfos,
  trailsAt,
  TrailCache,
  trailSamples,
} from './animation';
import { createProject, defaultVenue, newSet, type Project } from './model';
import { translate } from './i18n';

const t = (k: string, p?: Record<string, string | number>) => translate('en', k, p);

/** Three sets: A at x=0, B at x=16 (16 counts), C at x=16,y=16 (8 counts). One performer "p". */
function demo(hold: [number, number, number] = [0, 0, 0]): Project {
  const p = createProject('demo', defaultVenue('stage'));
  p.performers = [{ id: 'p', label: 'T1', color: '#f00' }];
  const mk = (name: string, counts: number, x: number, y: number, h: number) => {
    const s = newSet(name, counts, { p: { x, y } });
    s.hold = h;
    return s;
  };
  p.sets = [mk('A', 16, 0, 0, hold[0]), mk('B', 16, 16, 0, hold[1]), mk('C', 8, 16, 16, hold[2])];
  return p;
}

describe('timeline', () => {
  it('first set at count 0, then each set after its counts', () => {
    const tl = buildTimeline(demo().sets);
    expect(tl.arrive).toEqual([0, 16, 24]);
    expect(tl.moveStart).toEqual([0, 0, 16]);
    expect(tl.total).toBe(24);
  });
  it('holds delay the next move and extend the end', () => {
    const tl = buildTimeline(demo([4, 2, 3]).sets);
    expect(tl.arrive).toEqual([0, 20, 30]); // A holds 4 -> B moves 4..20; B holds 2 -> C moves 22..30
    expect(tl.moveStart).toEqual([0, 4, 22]);
    expect(tl.total).toBe(33);
  });
  it('a single set has no length; ignores the first set counts', () => {
    expect(buildTimeline([{ counts: 99, hold: 0 }]).total).toBe(0);
    expect(buildTimeline([{ counts: 99, hold: 4 }]).total).toBe(4);
    expect(buildTimeline([]).total).toBe(0);
  });
  it('sanitises bad counts and holds', () => {
    const tl = buildTimeline([
      { counts: 5, hold: 0 },
      { counts: 0, hold: -3 },
    ]);
    expect(tl.arrive).toEqual([0, 1]);
    expect(tl.hold).toEqual([0, 0]);
  });
});

describe('setAt', () => {
  const tl = buildTimeline(demo([0, 2, 0]).sets); // arrive 0,16,26 ; B holds 16..18 ; C moves 18..26
  it('start, mid-move, arrival, hold, end', () => {
    expect(setAt(tl, 0)).toMatchObject({ setIndex: 0, onSet: true, hold: 0 });
    expect(setAt(tl, 5)).toMatchObject({ setIndex: 1, countInSet: 5, onSet: false });
    expect(setAt(tl, 16)).toMatchObject({ setIndex: 1, countInSet: 16, onSet: true, hold: 0 });
    expect(setAt(tl, 17)).toMatchObject({ setIndex: 1, onSet: true, hold: 1 });
    expect(setAt(tl, 18)).toMatchObject({ setIndex: 1, onSet: true, hold: 2 });
    expect(setAt(tl, 19)).toMatchObject({ setIndex: 2, countInSet: 1, onSet: false });
    expect(setAt(tl, 26)).toMatchObject({ setIndex: 2, onSet: true });
    expect(setAt(tl, 999)).toMatchObject({ setIndex: 2, onSet: true });
    expect(setAt(tl, -4)).toMatchObject({ setIndex: 0, onSet: true });
  });
  it('count and set navigation', () => {
    expect(nextCount(tl, 3.4)).toBe(4);
    expect(nextCount(tl, 4)).toBe(5);
    expect(prevCount(tl, 4.2)).toBe(4);
    expect(prevCount(tl, 4)).toBe(3);
    expect(prevCount(tl, 0)).toBe(0);
    expect(nextCount(tl, 26)).toBe(26);
    expect(nextSetTime(tl, 3)).toBe(16);
    expect(nextSetTime(tl, 16)).toBe(26);
    expect(nextSetTime(tl, 26)).toBe(26);
    expect(prevSetTime(tl, 20)).toBe(16);
    expect(prevSetTime(tl, 16)).toBe(0);
    expect(nearestSet(tl, 9)).toBe(1);
    expect(nearestSet(tl, 7)).toBe(0);
  });
  it('readout text', () => {
    expect(formatPosition(setAt(tl, 5), tl, 'B', t)).toBe('B · count 5/16');
    expect(formatPosition(setAt(tl, 0), tl, 'A', t)).toBe('A · start');
    expect(formatPosition(setAt(tl, 17), tl, 'B', t)).toBe('B · hold 1/2');
    expect(formatPosition(setAt(tl, 16), tl, 'B', t)).toBe('B · count 16/16');
    expect(translate('es', 'anim.readout.count', { name: 'Set 3', n: 5, of: 16 })).toBe(
      'Set 3 · conteo 5/16',
    );
  });
});

describe('positionAt', () => {
  it('straight, constant step size', () => {
    const p = demo();
    expect(positionAt(p, 0).p).toEqual({ x: 0, y: 0 });
    expect(positionAt(p, 4).p.x).toBeCloseTo(4);
    expect(positionAt(p, 8).p).toEqual({ x: 8, y: 0 });
    expect(positionAt(p, 16).p).toEqual({ x: 16, y: 0 });
    expect(positionAt(p, 20).p).toEqual({ x: 16, y: 8 });
    expect(positionAt(p, 24).p).toEqual({ x: 16, y: 16 });
    expect(positionAt(p, 100).p).toEqual({ x: 16, y: 16 });
  });
  it('holds stand still at the set, then move', () => {
    const p = demo([4, 0, 0]);
    expect(positionAt(p, 2).p).toEqual({ x: 0, y: 0 });
    expect(positionAt(p, 4).p).toEqual({ x: 0, y: 0 });
    expect(positionAt(p, 12).p.x).toBeCloseTo(8);
  });
  it('easing: slower at the ends, same midpoint', () => {
    const p = demo();
    const lin = positionAt(p, 2, { easing: 'none' }).p.x;
    const eased = positionAt(p, 2, { easing: 'ease' }).p.x;
    expect(lin).toBeCloseTo(2);
    expect(eased).toBeLessThan(lin);
    expect(positionAt(p, 8, { easing: 'ease' }).p.x).toBeCloseTo(8);
    expect(positionAt(p, 14, { easing: 'ease' }).p.x).toBeGreaterThan(14);
    expect(positionAt(p, 16, { easing: 'ease' }).p.x).toBe(16);
    // the project setting is the default
    p.settings.easing = 'ease';
    expect(positionAt(p, 2).p.x).toBeCloseTo(eased);
  });
  it('curved path bows away from the straight line and reaches both ends', () => {
    const p = demo();
    p.sets[1].positions.p = { x: 16, y: 0, path: 'curve', ctrl: { x: 8, y: -8 } };
    expect(positionAt(p, 0).p).toEqual({ x: 0, y: 0 });
    expect(positionAt(p, 16).p).toEqual({ x: 16, y: 0 });
    const mid = positionAt(p, 8).p;
    expect(mid.x).toBeCloseTo(8, 5); // symmetric curve
    expect(mid.y).toBeCloseTo(-4, 5); // quadratic midpoint is halfway to the control point
    // the next transition (C) is straight and unaffected
    expect(positionAt(p, 20).p).toEqual({ x: 16, y: 8 });
  });
  it('curved path keeps a constant step size (arc length parametrisation)', () => {
    const a = { x: 0, y: 0 };
    const b = { x: 16, y: 0 };
    const c = { x: 2, y: -12 }; // lopsided on purpose
    const total = quadLength(a, c, b);
    let prev = a;
    for (let i = 1; i <= 16; i++) {
      const q = pathPoint(a, b, c, i / 16);
      // chord <= arc; with 16 small chords the chord is within a few % of total/16
      expect(Math.hypot(q.x - prev.x, q.y - prev.y)).toBeGreaterThan((total / 16) * 0.93);
      expect(Math.hypot(q.x - prev.x, q.y - prev.y)).toBeLessThanOrEqual((total / 16) * 1.02);
      prev = q;
    }
  });
  it('a curve flagged without control point falls back to straight; missing positions are skipped', () => {
    const p = demo();
    p.sets[1].positions.p = { x: 16, y: 0, path: 'curve' };
    expect(positionAt(p, 8).p).toEqual({ x: 8, y: 0 });
    p.performers.push({ id: 'q', label: 'T2', color: '#0f0' });
    expect(positionAt(p, 8).q).toBeUndefined();
  });
  it('trails end at the current position and lag behind', () => {
    const p = demo();
    const tr = trailsAt(p, 8, 5, 1)['p'];
    expect(tr).toHaveLength(5);
    expect(tr[4].x).toBeCloseTo(8);
    expect(tr[0].x).toBeCloseTo(4);
  });
  it('defaultCtrl bows to the side by a quarter of the length', () => {
    const c = defaultCtrl({ x: 0, y: 0 }, { x: 16, y: 0 });
    expect(c.x).toBeCloseTo(8);
    expect(Math.abs(c.y)).toBeCloseTo(4);
    expect(defaultCtrl({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual({ x: 5, y: 1 });
  });
});

describe('step size', () => {
  it('8 to 5 when distance equals counts', () => {
    const s = stepInfo({ x: 0, y: 0 }, { x: 16, y: 0 }, 16);
    expect(s).toMatchObject({ distance: 16, stride: 1, per5: 8, level: 'ok' });
    expect(formatStep(s, t)).toBe('8 to 5 (steps/count: 1)');
  });
  it('6 to 5 is the limit; beyond it the move is flagged', () => {
    const six = stepInfo({ x: 0, y: 0 }, { x: 16 * MAX_STRIDE, y: 0 }, 16);
    expect(six.per5).toBeCloseTo(6);
    expect(six.level).toBe('fast');
    const over = stepInfo({ x: 0, y: 0 }, { x: 16 * MAX_STRIDE + 1, y: 0 }, 16);
    expect(over.level).toBe('over');
    expect(over.per5!).toBeLessThan(6);
  });
  it('slow moves are 10 to 5 etc.; standing still has no step size', () => {
    expect(stepInfo({ x: 0, y: 0 }, { x: 8, y: 0 }, 10).per5).toBeCloseTo(10);
    const still = stepInfo({ x: 3, y: 3 }, { x: 3, y: 3 }, 8);
    expect(still).toMatchObject({ level: 'still', per5: null, stride: 0 });
    expect(formatStep(still, t)).toBe('Mark time');
  });
  it('a curved path is longer, so its step is bigger', () => {
    const straight = stepInfo({ x: 0, y: 0 }, { x: 16, y: 0 }, 16);
    const curved = stepInfo({ x: 0, y: 0 }, { x: 16, y: 0, path: 'curve', ctrl: { x: 8, y: -10 } }, 16);
    expect(curved.distance).toBeGreaterThan(straight.distance);
    expect(curved.per5!).toBeLessThan(straight.per5!);
  });
  it('stepInfos per performer for the transition into a set', () => {
    const p = demo();
    expect(stepInfos(p, 0)).toEqual({});
    expect(stepInfos(p, 1).p.level).toBe('ok');
    expect(stepInfos(p, 2).p.stride).toBe(2); // 16 steps in 8 counts
    expect(stepInfos(p, 2).p.level).toBe('over');
  });
  it('with easing the step size is judged at the peak stride (1.5x the average)', () => {
    // 12 steps in 16 counts: average 0.75 (ok), peak 1.125 (fast) ; 16 in 16: avg 1 (ok), peak 1.5 (over)
    expect(stepInfo({ x: 0, y: 0 }, { x: 12, y: 0 }, 16).level).toBe('ok');
    const fast = stepInfo({ x: 0, y: 0 }, { x: 12, y: 0 }, 16, MAX_STRIDE, 'ease');
    expect(fast.stride).toBeCloseTo(1.125);
    expect(fast.peak).toBe(true);
    expect(fast.level).toBe('fast');
    const over = stepInfo({ x: 0, y: 0 }, { x: 16, y: 0 }, 16, MAX_STRIDE, 'ease');
    expect(over.stride).toBeCloseTo(1.5);
    expect(over.level).toBe('over');
    expect(stepInfo({ x: 3, y: 3 }, { x: 3, y: 3 }, 8, MAX_STRIDE, 'ease').level).toBe('still');
    // the peak really is 1.5x: eased speed at u = 0.5 over a 16-step, 16-count move
    const f = (u: number) => lerpPosition({ x: 0, y: 0 }, { x: 16, y: 0 }, u, 'ease').x;
    expect((f(0.5 + 1e-4) - f(0.5 - 1e-4)) / 2e-4 / 16).toBeCloseTo(1.5, 3);
  });
  it('stepInfos uses the project easing', () => {
    const p = demo();
    p.settings.easing = 'ease';
    expect(stepInfos(p, 1).p.stride).toBeCloseTo(1.5); // 16 steps in 16 counts
    expect(stepInfos(p, 1).p.level).toBe('over');
    expect(formatStep(stepInfos(p, 1).p, t)).toContain('peak');
  });
});

describe('followCtrl', () => {
  const a = { x: 0, y: 0 };
  const b = { x: 10, y: 0 };
  const c = { x: 4, y: 3 };
  const near = (p: { x: number; y: number }, x: number, y: number) => {
    expect(p.x).toBeCloseTo(x, 9);
    expect(p.y).toBeCloseTo(y, 9);
  };
  it('translating the end moves the control point with the segment frame', () => {
    near(followCtrl(c, a, b, a, { x: 20, y: 0 }), 8, 6); // segment twice as long: bow scales with it
    near(followCtrl(c, a, b, { x: 5, y: 5 }, { x: 15, y: 5 }), 9, 8); // both ends translated
  });
  it('rotating the end about the start rotates the control point', () => {
    near(followCtrl(c, a, b, a, { x: 0, y: 10 }), -3, 4);
  });
  it('is the identity when nothing changed and reversible', () => {
    near(followCtrl(c, a, b, a, b), 4, 3);
    const b2 = { x: 7, y: 9 };
    const there = followCtrl(c, a, b, a, b2);
    near(followCtrl(there, a, b2, a, b), 4, 3);
  });
  it('a segment without direction carries the control point with the midpoint', () => {
    near(followCtrl({ x: 1, y: -4 }, a, a, a, { x: 6, y: 0 }), 4, -4);
    near(followCtrl(c, a, b, a, a), 4 - 5, 3);
  });
});

describe('trail cache', () => {
  const curved = () => {
    const p = demo();
    p.sets[1].positions.p = { x: 16, y: 0, path: 'curve', ctrl: { x: 8, y: 10 } };
    return p;
  };
  it('matches positionAt (straight exactly, curves within sampling error)', () => {
    const p = curved();
    const tl = buildTimeline(p.sets);
    for (const easing of ['none', 'ease'] as const) {
      const c = new TrailCache(p, tl, easing);
      for (const t of [0, 3, 8, 8.5, 16, 20, 24]) {
        const a = c.positionsAt(t).p;
        const b = positionAt(p, t, { tl, easing }).p;
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.1);
      }
    }
    const straight = new TrailCache(demo(), buildTimeline(demo().sets));
    expect(straight.positionsAt(20).p).toEqual(positionAt(demo(), 20).p);
  });
  it('trailsAt has the same shape as trailsAt()', () => {
    const p = demo();
    const tl = buildTimeline(p.sets);
    const a = new TrailCache(p, tl).trailsAt(8, 5, 1).p;
    const b = trailsAt(p, 8, 5, 1).p;
    expect(a).toHaveLength(5);
    a.forEach((q, i) => expect(q.x).toBeCloseTo(b[i].x, 9));
  });
  it('builds each transition once, however many frames use it', () => {
    const p = curved();
    const c = new TrailCache(p, buildTimeline(p.sets));
    for (let t = 0; t < 16; t += 0.1) c.trailsAt(t, 9, 0.5);
    expect(c.builds).toBe(1); // only the move into set B
    c.trailsAt(20, 9, 0.5);
    expect(c.builds).toBe(2);
    for (let t = 0; t < 24; t += 0.1) c.trailsAt(t, 9, 0.5);
    expect(c.builds).toBe(2);
  });
  it('uses fewer samples when zoomed out, always spanning 4 counts', () => {
    expect(trailSamples(1).n).toBeLessThan(trailSamples(10).n);
    for (const sc of [1, 5, 20]) {
      const { n, dt } = trailSamples(sc);
      expect((n - 1) * dt).toBeCloseTo(4, 9);
    }
  });
  it('is much cheaper than recomputing curves for a large band', () => {
    const p = demo();
    p.performers = Array.from({ length: 200 }, (_, i) => ({ id: `q${i}`, label: `Q${i}`, color: '#0f0' }));
    for (const s of p.sets) {
      s.positions = {};
      p.performers.forEach((pf, i) => (s.positions[pf.id] = { x: i + (s === p.sets[0] ? 0 : 5), y: 0 }));
    }
    for (const pf of p.performers)
      p.sets[1].positions[pf.id] = { ...p.sets[1].positions[pf.id], path: 'curve', ctrl: { x: 50, y: 30 } };
    const tl = buildTimeline(p.sets);
    const cache = new TrailCache(p, tl);
    const time = (fn: (t: number) => void) => {
      const t0 = performance.now();
      for (let i = 0; i < 200; i++) fn(2 + (i % 12));
      return performance.now() - t0;
    };
    cache.trailsAt(5, 9, 0.5); // warm the cache
    const cached = time((t) => cache.trailsAt(t, 9, 0.5));
    const raw = time((t) => trailsAt(p, t, 9, 0.5, { tl }));
    expect(cached).toBeLessThan(raw / 3);
  });
});
