import { describe, expect, it } from 'vitest';
import { assign, countCrossings, totalTravel } from './assign';
import type { AnalysisClient } from './analysisClient';
import { createProject, defaultVenue } from './model';
import { assignTargets } from './shapeApply';
import { defaultTemplateShape, moveControl, shapePoints, shapeTargets, templateFrame } from './shapeTool';
import { templateById } from './templates';

const star = templateById('star')!;

describe('template shape state', () => {
  it('places n points around the center at the chosen width', () => {
    const s = defaultTemplateShape(star, { x: 50, y: 30 }, 10);
    const pts = shapePoints(s, 10);
    expect(pts).toHaveLength(10);
    const { width } = templateFrame(s);
    for (const p of pts) {
      expect(Math.abs(p.x - 50)).toBeLessThanOrEqual(width / 2 + 1e-6);
      expect(Math.hypot(p.x - 50, p.y - 30)).toBeLessThanOrEqual(width);
    }
  });
  it('the center handle moves everything, the edge handle scales and rotates', () => {
    const s = defaultTemplateShape(star, { x: 50, y: 30 }, 10);
    const moved = moveControl(s, 0, { x: 60, y: 40 });
    expect(moved.pts[0]).toEqual({ x: 60, y: 40 });
    expect(templateFrame(moved).width).toBeCloseTo(templateFrame(s).width);
    const r = moveControl(moved, 1, { x: 60, y: 40 + 7 });
    expect(templateFrame(r).width).toBeCloseTo(14);
    expect(templateFrame(r).angle).toBeCloseTo(Math.PI / 2);
    // the points follow the rotation
    const a = shapePoints(moved, 10);
    const b = shapePoints(r, 10);
    expect(a[0]).not.toEqual(b[0]);
    // a handle dragged onto the center does not collapse the shape
    expect(moveControl(r, 1, { x: 60, y: 40 })).toBe(r);
  });
  it('respects snap and venue bounds when applied', () => {
    const s = defaultTemplateShape(star, { x: 2, y: 2 }, 10);
    const pts = shapeTargets(
      {
        ...s,
        pts: [
          { x: 2, y: 2 },
          { x: 40, y: 2 },
        ],
      },
      10,
      'step',
      48,
      32,
    );
    for (const p of pts) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(p.x) && Number.isInteger(p.y)).toBe(true);
    }
  });
});

describe('assignTargets', () => {
  const fake = {
    assign: async (from: never, to: never, opts: never) => assign(from, to, opts),
  } as unknown as AnalysisClient;
  const project = createProject('x', defaultVenue('stage'));
  project.performers = Array.from({ length: 6 }, (_, i) => ({
    id: `p${i}`,
    label: `P${i}`,
    color: '#fff',
    section: i < 3 ? 'a' : 'b',
  }));
  const ids = project.performers.map((p) => p.id);
  const current = Object.fromEntries(ids.map((id, i) => [id, { x: i * 3, y: 0 }]));
  const pts = ids.map((_, i) => ({ x: (5 - i) * 3, y: 10 })); // reversed: selection order makes everyone cross

  it('selection order keeps the given order', async () => {
    const t = await assignTargets(fake, project, current, ids, pts, 'selection', false);
    expect(t.p0).toEqual(pts[0]);
  });
  it('optimal beats the given order and crosses nothing', async () => {
    const t = await assignTargets(fake, project, current, ids, pts, 'optimal', false);
    const from = ids.map((i) => current[i]);
    const to = ids.map((i) => t[i]);
    const given = pts;
    expect(totalTravel(from, to, [0, 1, 2, 3, 4, 5])).toBeLessThan(
      totalTravel(from, given, [0, 1, 2, 3, 4, 5]),
    );
    expect(countCrossings(from, to, [0, 1, 2, 3, 4, 5])).toBe(0);
  });
  it('a hand order can still be untangled', async () => {
    const t = await assignTargets(fake, project, current, ids, pts, 'selection', true);
    const from = ids.map((i) => current[i]);
    expect(
      countCrossings(
        from,
        ids.map((i) => t[i]),
        [0, 1, 2, 3, 4, 5],
      ),
    ).toBe(0);
  });
  it('sections stay in blocks', async () => {
    const t = await assignTargets(fake, project, current, ids, pts, 'sections', false);
    const xa = ['p0', 'p1', 'p2'].map((i) => t[i].x);
    const xb = ['p3', 'p4', 'p5'].map((i) => t[i].x);
    expect(Math.max(...xa) < Math.min(...xb) || Math.max(...xb) < Math.min(...xa)).toBe(true);
  });
});
