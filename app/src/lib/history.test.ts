import { describe, expect, it } from 'vitest';
import { History } from './history';
import {
  addPerformers,
  deleteSet,
  insertSet,
  movePerformers,
  removePerformers,
  renameSet,
  reorderSet,
  setCounts,
  updateSection,
} from './commands';
import { createProject, defaultVenue, newSet, type Performer, type Project } from './model';

const pf = (id: string, label: string): Performer => ({ id, label, section: 'trumpet', color: '#f00' });
const base = (): Project => {
  const p = createProject('t', defaultVenue('stage'));
  p.sets.push(newSet('Set 2'));
  return p;
};
const sec = { id: 'trumpet', name: 'Trumpet', prefix: 'T', color: '#f00' };

describe('history', () => {
  it('undo/redo restores state', () => {
    const p = base();
    const h = new History<Project>();
    h.exec(
      p,
      addPerformers(
        [pf('a', 'T1'), pf('b', 'T2')],
        [
          { x: 1, y: 1 },
          { x: 3, y: 1 },
        ],
        [sec],
      ),
    );
    expect(p.performers).toHaveLength(2);
    expect(p.sets.every((s) => s.positions.a && s.positions.b)).toBe(true);
    expect(p.sections).toHaveLength(1);
    h.exec(p, movePerformers(p.sets[0].id, [{ id: 'a', from: { x: 1, y: 1 }, to: { x: 5, y: 5 } }]));
    expect(p.sets[0].positions.a).toEqual({ x: 5, y: 5 });
    expect(p.sets[1].positions.a).toEqual({ x: 1, y: 1 });
    h.undo(p);
    expect(p.sets[0].positions.a).toEqual({ x: 1, y: 1 });
    h.redo(p);
    expect(p.sets[0].positions.a).toEqual({ x: 5, y: 5 });
    h.undo(p);
    h.undo(p);
    expect(p.performers).toHaveLength(0);
    expect(p.sections).toHaveLength(0);
    expect(p.sets[0].positions).toEqual({});
    expect(h.canUndo).toBe(false);
  });
  it('a new command clears redo', () => {
    const p = base();
    const h = new History<Project>();
    h.exec(p, renameSet(p.sets[0].id, 'A'));
    h.undo(p);
    expect(h.canRedo).toBe(true);
    h.exec(p, renameSet(p.sets[0].id, 'B'));
    expect(h.canRedo).toBe(false);
  });
  it('caps at 200 entries', () => {
    const p = base();
    const h = new History<Project>();
    for (let i = 0; i < 250; i++) h.exec(p, setCounts(p.sets[0].id, i + 1));
    expect(h.size).toBe(200);
    for (let i = 0; i < 300; i++) h.undo(p);
    expect(p.sets[0].counts).toBe(50);
  });
  it('merges rapid nudges into one step', () => {
    const p = base();
    p.performers.push(pf('a', 'T1'));
    p.sets[0].positions.a = { x: 0, y: 0 };
    const h = new History<Project>();
    const nudge = (from: number, to: number, t: number) =>
      h.exec(
        p,
        movePerformers(p.sets[0].id, [{ id: 'a', from: { x: from, y: 0 }, to: { x: to, y: 0 } }], 'n', 'k'),
        t,
      );
    nudge(0, 1, 1000);
    nudge(1, 2, 1200);
    nudge(2, 3, 1300);
    expect(h.size).toBe(1);
    expect(p.sets[0].positions.a.x).toBe(3);
    h.undo(p);
    expect(p.sets[0].positions.a.x).toBe(0);
    h.redo(p);
    expect(p.sets[0].positions.a.x).toBe(3);
    nudge(3, 4, 5000);
    expect(h.size).toBe(2);
  });
  it('removing performers is reversible, positions included', () => {
    const p = base();
    const h = new History<Project>();
    h.exec(
      p,
      addPerformers(
        [pf('a', 'T1'), pf('b', 'T2')],
        [
          { x: 1, y: 1 },
          { x: 3, y: 1 },
        ],
        [sec],
      ),
    );
    h.exec(p, removePerformers(['a']));
    expect(p.performers.map((x) => x.id)).toEqual(['b']);
    expect(p.sets[1].positions.a).toBeUndefined();
    h.undo(p);
    expect(p.performers.map((x) => x.id)).toEqual(['a', 'b']);
    expect(p.sets[1].positions.a).toEqual({ x: 1, y: 1 });
  });
  it('set operations: insert, delete (keeps one), rename, reorder', () => {
    const p = base();
    const h = new History<Project>();
    h.exec(p, insertSet(newSet('Set 3', 8), 1));
    expect(p.sets.map((s) => s.name)).toEqual(['Set 1', 'Set 3', 'Set 2']);
    h.exec(p, reorderSet(1, 2));
    expect(p.sets.map((s) => s.name)).toEqual(['Set 1', 'Set 2', 'Set 3']);
    h.undo(p);
    expect(p.sets.map((s) => s.name)).toEqual(['Set 1', 'Set 3', 'Set 2']);
    h.exec(p, deleteSet(1));
    expect(p.sets).toHaveLength(2);
    h.undo(p);
    expect(p.sets).toHaveLength(3);
    const only = createProject('x', defaultVenue('stage'));
    h.exec(only, deleteSet(0));
    expect(only.sets).toHaveLength(1);
  });
  it('section update recolors and relabels, and undoes', () => {
    const p = base();
    const h = new History<Project>();
    h.exec(p, addPerformers([pf('a', 'T1')], [{ x: 1, y: 1 }], [sec]));
    h.exec(p, updateSection('trumpet', { prefix: 'TR', color: '#0f0' }));
    expect(p.performers[0]).toMatchObject({ label: 'TR1', color: '#0f0' });
    h.undo(p);
    expect(p.performers[0]).toMatchObject({ label: 'T1', color: '#f00' });
    expect(p.sections[0].prefix).toBe('T');
  });
  describe('curved paths follow their ends', () => {
    /** Performer a: set 1 (0,0) -> set 2 (10,0) curved via (4,3) -> set 3 (10,10) curved via (14,4). */
    const curved = () => {
      const p = createProject('c', defaultVenue('stage'));
      p.performers = [pf('a', 'T1')];
      p.sets = [newSet('S1'), newSet('S2'), newSet('S3')];
      p.sets[0].positions.a = { x: 0, y: 0 };
      p.sets[1].positions.a = { x: 10, y: 0, path: 'curve', ctrl: { x: 4, y: 3 } };
      p.sets[2].positions.a = { x: 10, y: 10, path: 'curve', ctrl: { x: 14, y: 4 } };
      return p;
    };
    const mv = (p: Project, i: number, to: { x: number; y: number }, key?: string) =>
      movePerformers(p.sets[i].id, [{ id: 'a', from: { ...p.sets[i].positions.a }, to }], 'move', key);
    it("moving the destination dot carries its incoming control point and the next set's start", () => {
      const p = curved();
      const h = new History<Project>();
      h.exec(p, mv(p, 1, { x: 20, y: 0 }));
      // incoming: segment twice as long, same bow shape
      expect(p.sets[1].positions.a.ctrl!.x).toBeCloseTo(8);
      expect(p.sets[1].positions.a.ctrl!.y).toBeCloseTo(6);
      // outgoing: set 3 now starts at (20,0), the bow keeps its place relative to (20,0) -> (10,10)
      const o = p.sets[2].positions.a.ctrl!;
      expect(o.x).toBeCloseTo(20);
      expect(o.y).toBeCloseTo(8);
      h.undo(p);
      expect(p.sets[1].positions.a).toEqual({ x: 10, y: 0, path: 'curve', ctrl: { x: 4, y: 3 } });
      expect(p.sets[2].positions.a).toEqual({ x: 10, y: 10, path: 'curve', ctrl: { x: 14, y: 4 } });
      h.redo(p);
      expect(p.sets[1].positions.a.ctrl!.x).toBeCloseTo(8);
    });
    it('straight paths gain no control point and the first set has nothing to follow', () => {
      const p = curved();
      delete p.sets[1].positions.a.ctrl;
      delete p.sets[1].positions.a.path;
      const h = new History<Project>();
      h.exec(p, mv(p, 1, { x: 12, y: 3 }));
      expect(p.sets[1].positions.a.ctrl).toBeUndefined();
      h.exec(p, mv(p, 0, { x: 2, y: 2 }));
      expect(p.sets[0].positions.a).toEqual({ x: 2, y: 2 });
    });
    it('merged nudges undo back to the original control points', () => {
      const p = curved();
      const h = new History<Project>();
      h.exec(p, mv(p, 1, { x: 11, y: 0 }, 'nudge'), 1000);
      h.exec(p, mv(p, 1, { x: 12, y: 0 }, 'nudge'), 1100);
      h.exec(p, mv(p, 1, { x: 13, y: 0 }, 'nudge'), 1200);
      expect(h.size).toBe(1);
      expect(p.sets[1].positions.a.ctrl!.x).toBeCloseTo(4 * 1.3);
      h.undo(p);
      expect(p.sets[1].positions.a).toEqual({ x: 10, y: 0, path: 'curve', ctrl: { x: 4, y: 3 } });
      expect(p.sets[2].positions.a.ctrl).toEqual({ x: 14, y: 4 });
      h.redo(p);
      expect(p.sets[1].positions.a.x).toBe(13);
      expect(p.sets[1].positions.a.ctrl!.x).toBeCloseTo(4 * 1.3);
    });
  });
});
