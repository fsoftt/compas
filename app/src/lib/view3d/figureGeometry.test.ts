import { describe, expect, it } from 'vitest';
import { buildFigure, triangleCount } from './figureGeometry';
import { INSTRUMENT_IDS, normalizeInstrument } from './figurePose';

describe('figure geometry', () => {
  for (const id of INSTRUMENT_IDS) {
    it(`${id}: valid, non-empty, within the triangle budget`, () => {
      for (const lod of [0, 1] as const) {
        const g = buildFigure(id, lod);
        const pos = g.getAttribute('position');
        expect(pos.count).toBeGreaterThan(100);
        for (const a of ['normal', 'color', 'aInfo']) expect(g.getAttribute(a), a).toBeDefined();
        expect(g.getAttribute('aInfo').count).toBe(pos.count);
        expect(pos.array.every(Number.isFinite)).toBe(true);
        g.computeBoundingBox();
        const b = g.boundingBox!;
        // a person: feet near the ground, about two metres with the hat
        expect(b.min.y).toBeGreaterThan(-0.05);
        expect(b.max.y).toBeGreaterThan(1.8);
        expect(b.max.y).toBeLessThan(2.9);
        expect(b.max.x - b.min.x).toBeLessThan(2.2);
        const tris = triangleCount(g);
        if (lod === 0) {
          expect(tris).toBeGreaterThan(1000);
          expect(tris).toBeLessThanOrEqual(2300);
        } else expect(tris).toBeLessThan(triangleCount(buildFigure(id, 0)) * 0.7);
        g.dispose();
      }
    });
  }
  it('an unknown instrument is drawn as a generic musician', () => {
    const id = normalizeInstrument('kazoo');
    expect(id).toBe('generic');
    expect(triangleCount(buildFigure(id))).toBeGreaterThan(1000);
  });
  it('legs and cloth are tagged for the vertex shader', () => {
    const parts = (id: Parameters<typeof buildFigure>[0]) => {
      const a = buildFigure(id).getAttribute('aInfo');
      const s = new Set<number>();
      for (let i = 0; i < a.count; i++) s.add(a.getZ(i));
      return s;
    };
    expect([...parts('trumpet')].sort()).toEqual([0, 1, 2, 3, 4]);
    expect(parts('guard').has(5)).toBe(true);
    expect(parts('guard').has(6)).toBe(true); // the back of the cloth
  });
});
