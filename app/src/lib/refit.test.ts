import { describe, expect, it } from 'vitest';
import { History } from './history';
import { deleteSet, insertSet, reorderSet } from './commands';
import { createProject, defaultVenue, newSet, type Project } from './model';

/** A (0,0) -> B (10,0) -> C (10,10) -> D (20,10); C and D are reached by curves. */
function demo(): Project {
  const p = createProject('t', defaultVenue('stage'));
  p.performers = [{ id: 'p', label: 'T1', color: '#f00' }];
  const mk = (id: string, x: number, y: number, extra: object = {}) => {
    const s = newSet(id, 8, { p: { x, y, ...extra } });
    s.id = id;
    return s;
  };
  p.sets = [
    mk('A', 0, 0),
    mk('B', 10, 0),
    mk('C', 10, 10, { path: 'curve', ctrl: { x: 15, y: 5 } }),
    mk('D', 20, 10, { path: 'curve', ctrl: { x: 15, y: 15 } }),
  ];
  return p;
}
const pos = (p: Project, id: string) => p.sets.find((s) => s.id === id)!.positions.p;
const rel = (c: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  const l2 = ex * ex + ey * ey;
  const rx = c.x - a.x;
  const ry = c.y - a.y;
  return { s: (rx * ex + ry * ey) / l2, n: (-rx * ey + ry * ex) / l2 };
};

describe('curves follow structural set changes', () => {
  it('deleting the set before a curve re-fits it, keeping the bow relative to the new segment', () => {
    const p = demo();
    const before = rel(pos(p, 'C').ctrl!, pos(p, 'B'), pos(p, 'C'));
    const h = new History<Project>();
    h.exec(p, deleteSet(1)); // B removed: C now comes from A (0,0)
    const c = pos(p, 'C');
    expect(c.path).toBe('curve');
    const after = rel(c.ctrl!, pos(p, 'A'), c);
    expect(after.s).toBeCloseTo(before.s, 9);
    expect(after.n).toBeCloseTo(before.n, 9);
    expect(c.ctrl).not.toEqual({ x: 15, y: 5 });
    // D keeps its origin (C) so it is untouched
    expect(pos(p, 'D').ctrl).toEqual({ x: 15, y: 15 });
    h.undo(p);
    expect(pos(p, 'C').ctrl).toEqual({ x: 15, y: 5 });
    expect(p.sets).toHaveLength(4);
  });
  it('deleting the first set resets the curve of the set that becomes first', () => {
    const p = demo();
    p.sets[1].positions.p = { x: 10, y: 0, path: 'curve', ctrl: { x: 5, y: 4 } };
    const h = new History<Project>();
    h.exec(p, deleteSet(0));
    expect(pos(p, 'B').path).toBeUndefined();
    expect(pos(p, 'B').ctrl).toBeUndefined();
    h.undo(p);
    expect(pos(p, 'B')).toMatchObject({ path: 'curve', ctrl: { x: 5, y: 4 } });
  });
  it('reordering re-fits both moved neighbours and undo restores everything', () => {
    const p = demo();
    const snap = JSON.stringify(p.sets);
    const h = new History<Project>();
    h.exec(p, reorderSet(1, 2)); // A, C, B, D
    expect(p.sets.map((s) => s.id)).toEqual(['A', 'C', 'B', 'D']);
    // C is now second: from A (0,0) to (10,10); D comes from B (10,0)
    const c = pos(p, 'C');
    expect(c.path).toBe('curve');
    const rc = rel(c.ctrl!, pos(p, 'A'), c);
    expect(rc.s).toBeCloseTo(rel({ x: 15, y: 5 }, { x: 10, y: 0 }, { x: 10, y: 10 }).s, 9);
    const d = pos(p, 'D');
    expect(d.path).toBe('curve');
    const rd = rel(d.ctrl!, pos(p, 'B'), d);
    expect(rd.n).toBeCloseTo(rel({ x: 15, y: 15 }, { x: 10, y: 10 }, { x: 20, y: 10 }).n, 9);
    h.undo(p);
    expect(JSON.stringify(p.sets)).toBe(snap);
    h.redo(p);
    expect(p.sets.map((s) => s.id)).toEqual(['A', 'C', 'B', 'D']);
  });
  it('moving a set to the front resets its curve; moving it back works with undo', () => {
    const p = demo();
    const h = new History<Project>();
    h.exec(p, reorderSet(2, 0)); // C, A, B, D
    expect(pos(p, 'C').ctrl).toBeUndefined();
    expect(pos(p, 'A').path).toBeUndefined();
    h.undo(p);
    expect(pos(p, 'C').ctrl).toEqual({ x: 15, y: 5 });
  });
  it('inserting a copy of a set leaves the next curve untouched', () => {
    const p = demo();
    const copy = newSet('B2', 8, { p: { x: 10, y: 0 } });
    const h = new History<Project>();
    h.exec(p, insertSet(copy, 2)); // A B B2 C D
    expect(pos(p, 'C').ctrl!.x).toBeCloseTo(15, 9);
    expect(pos(p, 'C').ctrl!.y).toBeCloseTo(5, 9);
    h.undo(p);
    expect(p.sets).toHaveLength(4);
  });
  it('straight paths are left alone', () => {
    const p = demo();
    const h = new History<Project>();
    h.exec(p, deleteSet(2));
    expect(pos(p, 'B')).toEqual({ x: 10, y: 0 });
    // D now comes from B: its curve is re-fitted, not dropped
    expect(pos(p, 'D').path).toBe('curve');
  });
});
