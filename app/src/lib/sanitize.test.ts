import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createProject, defaultVenue, newSet, type Project } from './model';
import { sanitizeLoaded } from './sanitize';
import { _resetDb, getProject, listProjects } from './storage';
import { loadProject } from './recovery';
import { venuePrims } from './venueDraw';
import { performerSubtitle } from './sheets';
import { translate } from './i18n';

function base(): Project {
  const p = createProject('X', defaultVenue('stage'));
  p.performers = [{ id: 'a', label: 'A1', color: '#fff', instrument: 'clarinet', section: 'clarinet' }];
  p.sections = [{ id: 'clarinet', name: 'Clarinete', prefix: 'C', color: '#fff' }];
  p.sets[0].positions = { a: { x: 5, y: 5 } };
  return p;
}

describe('sanitizeLoaded', () => {
  it('returns valid data untouched (same object)', () => {
    const p = base();
    expect(sanitizeLoaded(p)).toBe(p);
  });
  it('clamps huge counts, holds and coordinates', () => {
    const p = base();
    const s = newSet('S2', 1e12);
    s.hold = 9e15;
    s.positions = { a: { x: 1e30, y: NaN, path: 'curve', ctrl: { x: Infinity, y: 0 } } };
    p.sets.push(s);
    const q = sanitizeLoaded(p);
    expect(q.sets[1].counts).toBe(999);
    expect(q.sets[1].hold).toBe(999);
    expect(q.sets[1].positions.a.x).toBe(100000);
    expect(q.sets[1].positions.a.y).toBe(16); // venue centre
    expect(q.sets[1].positions.a.ctrl).toBeUndefined();
    expect(q.sets[1].positions.a.path).toBeUndefined();
    // the input is not mutated
    expect(p.sets[1].counts).toBe(1e12);
  });
  it('fixes non numeric counts and caps the number of sets', () => {
    const p = base();
    (p.sets[0] as unknown as { counts: string }).counts = 'x';
    for (let i = 0; i < 2100; i++) p.sets.push(newSet('s', 4));
    const q = sanitizeLoaded(p);
    expect(q.sets).toHaveLength(2000);
    expect(q.sets[0].counts).toBe(16);
  });
});

describe('load path', () => {
  beforeEach(async () => {
    await _resetDb();
    globalThis.indexedDB = new IDBFactory();
  });
  it('cleans a corrupted record from IndexedDB (getProject, listProjects, loadProject)', async () => {
    const { openDB } = await import('idb');
    const p = base();
    p.sets.push({ ...newSet('S2', 4), counts: 1e9, hold: 1e9, positions: { a: { x: 1e12, y: 1 } } });
    const db = await openDB('compas', 2, {
      upgrade(d) {
        d.createObjectStore('projects', { keyPath: 'id' }).createIndex('by-updated', 'updatedAt');
        d.createObjectStore('blobs');
        d.createObjectStore('peaks');
      },
    });
    await db.put('projects', p);
    db.close();
    const got = await getProject(p.id);
    expect(got!.sets[1].counts).toBe(999);
    expect(got!.sets[1].positions.a.x).toBe(100000);
    expect((await listProjects())[0].sets[1].hold).toBe(999);
    expect((await loadProject(p.id, undefined))!.sets[1].counts).toBe(999);
  });
});

describe('stage audience label', () => {
  it('adds the front label (and edge) to stage diagrams only', () => {
    const stage = venuePrims(defaultVenue('stage'), undefined, true, 'PÚBLICO / FRENTE');
    const txt = stage.find((p) => p.k === 'text');
    expect(txt && txt.k === 'text' && txt.s).toBe('PÚBLICO / FRENTE');
    // the label sits near the front (large y), inside the stage
    expect(txt && txt.k === 'text' && txt.y).toBeGreaterThan(24);
    expect(
      venuePrims(defaultVenue('field'), undefined, true, 'x').some((p) => p.k === 'text' && p.s === 'x'),
    ).toBe(false);
    expect(translate('es', 'venue.audienceFront')).toBe('PÚBLICO / FRENTE');
    expect(translate('en', 'venue.audienceFront')).toBe('AUDIENCE / FRONT');
  });
});

describe('performer subtitle', () => {
  it('does not repeat the instrument as section (English)', () => {
    const p = base();
    const t = (k: string, a?: Record<string, string | number>) => translate('en', k, a);
    expect(performerSubtitle(p, p.performers[0], t)).toBe('Clarinet');
    const tes = (k: string, a?: Record<string, string | number>) => translate('es', k, a);
    expect(performerSubtitle(p, p.performers[0], tes)).toBe('Clarinete');
    p.sections[0].name = 'Fila de adelante';
    expect(performerSubtitle(p, p.performers[0], t)).toBe('Clarinet · Fila de adelante');
  });
});
