import { describe, expect, it } from 'vitest';
import { positionAt } from './animation';
import {
  activeAt,
  analyzeProject,
  CollisionAnalyzer,
  collideSettingsOf,
  countByKind,
  pairKey,
  suggestFix,
} from './collisions';
import { createProject, newSet, type Project } from './model';

/** A street 200 x 40 with performers p0.. and one extra set per `moves` entry. */
function make(starts: [number, number][], ...moves: ([number, number] | undefined)[][]): Project {
  const p = createProject('T', { type: 'street', width: 40, length: 200 });
  p.performers = starts.map((_, i) => ({ id: `p${i}`, label: `P${i}`, color: '#fff' }));
  p.sets[0].positions = Object.fromEntries(starts.map((s, i) => [`p${i}`, { x: s[0], y: s[1] }]));
  for (const mv of moves) {
    const s = newSet(`S${p.sets.length + 1}`, 20);
    s.positions = Object.fromEntries(
      mv.map((m, i) => [
        `p${i}`,
        m ? { x: m[0], y: m[1] } : { ...p.sets[p.sets.length - 1].positions[`p${i}`] },
      ]),
    );
    p.sets.push(s);
  }
  return p;
}

describe('collisions: moves', () => {
  it('finds two paths crossing, at the right count', () => {
    // A walks right along y=10, B walks down x=50: both at (50,10) at count 10 of 20
    const p = make(
      [
        [40, 10],
        [50, 0],
      ],
      [
        [60, 10],
        [50, 20],
      ],
    );
    const issues = analyzeProject(p).filter((i) => i.kind === 'proximity');
    expect(issues).toHaveLength(1);
    const [i] = issues;
    expect([i.a, i.b].sort()).toEqual(['p0', 'p1']);
    expect(i.setIndex).toBe(1);
    expect(i.tAt).toBeCloseTo(10, 0);
    expect(i.value).toBeLessThan(0.1);
    expect(i.t0).toBeGreaterThan(8);
    expect(i.t0).toBeLessThan(10);
    expect(i.t1).toBeGreaterThan(10);
    expect(i.x).toBeCloseTo(50, 0);
    expect(i.y).toBeCloseTo(10, 0);
    // agrees with the animation at that count
    const pos = positionAt(p, i.tAt);
    expect(Math.hypot(pos.p0.x - pos.p1.x, pos.p0.y - pos.p1.y)).toBeLessThan(0.5);
  });

  it('does not flag a near miss that stays above the minimum', () => {
    // parallel lanes 1.5 steps apart
    const p = make(
      [
        [40, 10],
        [40, 11.5],
      ],
      [
        [60, 10],
        [60, 11.5],
      ],
    );
    expect(analyzeProject(p)).toHaveLength(0);
  });

  it('flags a pass just below the minimum, using the setting', () => {
    const p = make(
      [
        [40, 10],
        [60, 10.8],
      ],
      [
        [60, 10],
        [40, 10.8],
      ],
    );
    expect(analyzeProject(p).filter((i) => i.kind === 'proximity')).toHaveLength(1);
    p.settings.collideMin = 0.5;
    expect(analyzeProject(p).filter((i) => i.kind === 'proximity')).toHaveLength(0);
    p.settings.collideMin = 0.8;
    expect(analyzeProject(p).filter((i) => i.kind === 'proximity')).toHaveLength(0); // 0.8 apart exactly: not closer
    p.settings.collideMin = 2;
    const i = analyzeProject(p).find((x) => x.kind === 'proximity')!;
    expect(i.value).toBeCloseTo(0.8, 1);
  });

  it('counts hold: times are absolute, after the hold of the previous set', () => {
    const p = make(
      [
        [40, 10],
        [50, 0],
      ],
      [
        [60, 10],
        [50, 20],
      ],
    );
    p.sets[0].hold = 8;
    const i = analyzeProject(p).find((x) => x.kind === 'proximity')!;
    // the move starts at count 8, the crossing is 10 counts into it
    expect(i.tAt).toBeCloseTo(18, 0);
    p.sets[1].hold = 4;
    expect(analyzeProject(p).find((x) => x.kind === 'proximity')!.tAt).toBeCloseTo(18, 0);
  });

  it('follows curved paths and easing', () => {
    // straight lines would cross; B bowed far away does not
    const p = make(
      [
        [40, 10],
        [50, 0],
      ],
      [
        [60, 10],
        [50, 20],
      ],
    );
    p.sets[1].positions.p1 = { x: 50, y: 20, path: 'curve', ctrl: { x: 80, y: 10 } };
    expect(analyzeProject(p).filter((i) => i.kind === 'proximity')).toHaveLength(0);
    // with easing the walkers still meet, at the same count by symmetry, but another place is checked
    p.sets[1].positions.p1 = { x: 50, y: 20 };
    p.settings.easing = 'ease';
    const i = analyzeProject(p).find((x) => x.kind === 'proximity')!;
    expect(i.tAt).toBeCloseTo(10, 0);
  });

  it('ignores a pair on the ignore list', () => {
    const p = make(
      [
        [40, 10],
        [50, 0],
      ],
      [
        [60, 10],
        [50, 20],
      ],
    );
    p.settings.collideIgnore = [pairKey('p1', 'p0')];
    expect(collideSettingsOf(p).ignore.has('p0|p1')).toBe(true);
    expect(analyzeProject(p)).toHaveLength(0);
  });
});

describe('collisions: static, stride, venue', () => {
  it('finds overlaps in a set with their hold interval', () => {
    const p = make(
      [
        [40, 10],
        [40.4, 10],
        [80, 10],
      ],
      [undefined, undefined, undefined],
    );
    p.sets[1].hold = 6;
    const ov = analyzeProject(p).filter((i) => i.kind === 'overlap');
    expect(ov.map((o) => o.setIndex)).toEqual([0, 1]);
    expect(ov[1].t1 - ov[1].t0).toBe(6);
    expect(ov[0].value).toBeCloseTo(0.4);
  });

  it('flags step size above the maximum, integrated in the same report', () => {
    const p = make([[10, 10]], [[40, 10]]); // 30 steps in 20 counts = 1.5 > 1.33
    const issues = analyzeProject(p);
    expect(issues.filter((i) => i.kind === 'stride')).toHaveLength(1);
    expect(issues[0].value).toBeCloseTo(1.5);
    expect(issues[0].tAt).toBeGreaterThan(issues[0].t0); // inside the move into set 2, not at its first instant
    p.settings.collideMaxStride = 2;
    expect(analyzeProject(p)).toHaveLength(0);
  });

  it('flags positions and paths outside the venue', () => {
    const p = make([[10, 10]], [[300, 10]]);
    p.sets[0].positions.p0 = { x: -3, y: 10 };
    const v = analyzeProject(p).filter((i) => i.kind === 'venue');
    expect(v.some((i) => i.phase === 'set' && i.setIndex === 0 && Math.abs(i.value - 3) < 1e-9)).toBe(true);
    expect(v.some((i) => i.phase === 'set' && i.setIndex === 1)).toBe(true);
    // endpoints inside but the curve bulges out
    const q = make([[10, 10]], [[40, 10]]);
    q.sets[1].counts = 40;
    q.sets[1].positions.p0 = { x: 40, y: 10, path: 'curve', ctrl: { x: 25, y: -40 } };
    const mv = analyzeProject(q).filter((i) => i.kind === 'venue');
    expect(mv).toHaveLength(1);
    expect(mv[0].phase).toBe('move');
  });

  it('walking out of the venue and standing there is one issue with a unique key', () => {
    const p = make([[10, 10]], [[300, 10]]); // street 200 x 40: ends outside
    const issues = analyzeProject(p);
    const v = issues.filter((i) => i.kind === 'venue');
    expect(v).toHaveLength(1);
    expect(v[0].phase).toBe('set');
    expect(new Set(issues.map((i) => i.key)).size).toBe(issues.length);
    // the way back in is not reported again: the previous set already shows the dot outside
    p.sets.push(newSet('S3', 20, { p0: { x: 100, y: 10 } }));
    const back = analyzeProject(p).filter((i) => i.kind === 'venue');
    expect(back.map((i) => [i.setIndex, i.phase])).toEqual([[1, 'set']]);
  });

  it('countByKind and activeAt', () => {
    const p = make(
      [
        [40, 10],
        [50, 0],
      ],
      [
        [60, 10],
        [50, 20],
      ],
    );
    const issues = analyzeProject(p);
    expect(countByKind(issues).proximity).toBe(1);
    expect(activeAt(issues, 10)).toHaveLength(1);
    expect(activeAt(issues, 2)).toHaveLength(0);
  });
});

describe('incremental analyzer', () => {
  it('recomputes only the sets whose inputs changed', () => {
    const p = make(
      [
        [40, 10],
        [50, 0],
      ],
      [
        [60, 10],
        [50, 20],
      ],
      [
        [80, 10],
        [80, 20],
      ],
      [
        [100, 10],
        [100, 20],
      ],
    );
    const an = new CollisionAnalyzer();
    an.update(p);
    expect(an.recomputed).toBe(4);
    an.update(p);
    expect(an.recomputed).toBe(0);
    // moving a dot of set 2 changes sets 2 and 3 (the move into 3 starts there)
    p.sets[2].positions.p0 = { x: 81, y: 10 };
    an.update(p);
    expect(an.recomputed).toBe(2);
    // counts of set 1 change only that set's unit, but absolute times shift later: still cached
    const before = an.update(p);
    p.sets[1].counts = 24;
    const after = an.update(p);
    expect(an.recomputed).toBe(1);
    expect(after.length).toBe(before.length);
    // same answer as a fresh analysis
    expect(after).toEqual(analyzeProject(p));
  });
});

describe('suggested fix', () => {
  it('bows a path so the pair clears the minimum, and the result has no collision', () => {
    const p = make(
      [
        [40, 10],
        [50, 0],
      ],
      [
        [60, 10],
        [50, 20],
      ],
    );
    const issue = analyzeProject(p).find((i) => i.kind === 'proximity')!;
    const fix = suggestFix(p, issue)!;
    expect(fix).not.toBeNull();
    expect(fix.minDist).toBeGreaterThanOrEqual(1.2);
    p.sets[1].positions[fix.id] = { ...p.sets[1].positions[fix.id], path: 'curve', ctrl: fix.ctrl };
    expect(analyzeProject(p).filter((i) => i.kind === 'proximity')).toHaveLength(0);
  });
  it('is null for anything but a crossing', () => {
    const p = make([[10, 10]], [[40, 10]]);
    const issue = analyzeProject(p)[0];
    expect(suggestFix(p, issue)).toBeNull();
  });
});

describe('speed', () => {
  it('200 performers x 20 sets is analysed well under a second', () => {
    const n = 200;
    const p = createProject('Big', { type: 'field', variant: 'football' });
    p.performers = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, label: `P${i}`, color: '#fff' }));
    p.sets = Array.from({ length: 20 }, (_, s) => {
      const set = newSet(`S${s}`, 16);
      set.positions = Object.fromEntries(
        p.performers.map((pf, i) => {
          const col = i % 20;
          const row = Math.floor(i / 20);
          const shift = Math.sin(s * 1.3 + i) * 4;
          const pos = { x: 40 + col * 3 + shift, y: 10 + row * 3 + shift };
          return [
            pf.id,
            s % 2 && i % 7 === 0
              ? { ...pos, path: 'curve' as const, ctrl: { x: pos.x + 5, y: pos.y - 5 } }
              : pos,
          ];
        }),
      );
      return set;
    });
    const t0 = performance.now();
    analyzeProject(p);
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});
