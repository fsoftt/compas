import { describe, expect, it } from 'vitest';
import { createProject, defaultVenue, newSet, type Project } from './model';
import {
  buildPerformerSheet,
  buildSheets,
  measureLabels,
  performerSubtitle,
  rowText,
  selectPerformers,
} from './sheets';
import { translate } from './i18n';
import { drawWindow, venuePrims } from './venueDraw';

const t = (k: string, p?: Record<string, string | number>) => translate('es', k, p);

function make(type: 'field' | 'stage' | 'street'): Project {
  const p = createProject('Show', defaultVenue(type));
  p.sections = [
    { id: 'trumpet', name: 'Trompetas', prefix: 'T', color: '#f00' },
    { id: 'sax', name: 'Saxos', prefix: 'S', color: '#0f0' },
  ];
  p.performers = [
    { id: 'a', label: 'T1', instrument: 'trumpet', section: 'trumpet', color: '#f00' },
    { id: 'b', label: 'S1', instrument: 'sax', section: 'sax', color: '#0f0' },
  ];
  const s2 = newSet('Final', 16);
  s2.hold = 4;
  p.sets = [p.sets[0], s2];
  p.sets[0].positions = { a: { x: 40, y: 20 }, b: { x: 50, y: 20 } };
  s2.positions = { a: { x: 56, y: 20, path: 'curve', ctrl: { x: 48, y: 30 } }, b: { x: 50, y: 20 } };
  return p;
}

describe('sheet data builder', () => {
  it.each(['field', 'stage', 'street'] as const)('builds rows for %s', (type) => {
    const p = make(type);
    const s = buildPerformerSheet(p, 'a')!;
    expect(s.performer.label).toBe('T1');
    expect(s.rows).toHaveLength(2);
    expect(s.rows[0]).toMatchObject({ counts: null, from: null, step: null, path: null, measure: '1' });
    expect(s.rows[1]).toMatchObject({ counts: 16, hold: 4, measure: '5', path: 'curve' });
    expect(s.rows[1].from).toEqual({ x: 40, y: 20 });
    expect(s.rows[1].step!.distance).toBeGreaterThan(16);
    expect(s.rows[0].readout.kind).toBe(type === 'field' ? 'field' : 'center');
    const txt = rowText(s.rows[1], t);
    expect(txt.x.length).toBeGreaterThan(3);
    expect(txt.step).toMatch(/a 5$/);
    expect(txt.path).toBe('Curva');
  });
  it('step size of a standing performer is "mark time"', () => {
    const p = make('stage');
    const r = buildPerformerSheet(p, 'b')!.rows[1];
    expect(r.step!.per5).toBeNull();
    expect(rowText(r, t).step).toBe(t('anim.step.still'));
  });
  it('measure labels follow the tempo map', () => {
    const p = make('field');
    p.music!.countUnit = 0.5;
    expect(measureLabels(p)).toEqual(['1', '3']);
  });
  it('scopes select performers', () => {
    const p = make('field');
    expect(selectPerformers(p, { kind: 'one', id: 'b' }).map((x) => x.id)).toEqual(['b']);
    expect(selectPerformers(p, { kind: 'section', id: 'trumpet' }).map((x) => x.id)).toEqual(['a']);
    expect(buildSheets(p, { kind: 'all' })).toHaveLength(2);
    expect(buildPerformerSheet(p, 'zz')).toBeUndefined();
    expect(performerSubtitle(p, p.performers[0], t)).toContain('Trompetas');
  });
});

describe('venue drawing', () => {
  it('emits primitives for every venue and windows long streets', () => {
    for (const v of ['field', 'stage', 'street'] as const)
      expect(venuePrims(defaultVenue(v)).length).toBeGreaterThan(5);
    const street = defaultVenue('street');
    const w = drawWindow(street, [{ x: 200, y: 8 }]);
    expect(w.w).toBeLessThan(100);
    expect(w.x).toBeGreaterThan(100);
    expect(drawWindow(defaultVenue('field'), []).w).toBeGreaterThan(150);
  });
});
