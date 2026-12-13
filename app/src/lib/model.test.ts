import { describe, expect, it } from 'vitest';
import {
  createProject,
  defaultVenue,
  metersToSteps,
  stepsToMeters,
  venueSize,
  yardsToSteps,
  SCHEMA_VERSION,
  migrateProject,
  FOOTBALL_FIELD,
  type Project,
} from './model';

describe('units', () => {
  it('converts steps <-> meters', () => {
    expect(stepsToMeters(8)).toBeCloseTo(4.572, 3);
    expect(metersToSteps(stepsToMeters(13))).toBeCloseTo(13, 6);
  });
  it('8 to 5: 8 steps = 5 yards', () => {
    expect(yardsToSteps(5)).toBeCloseTo(8);
  });
});

describe('venues', () => {
  it('sizes', () => {
    expect(venueSize({ type: 'street', width: 16, length: 400 })).toEqual({ w: 400, h: 16 });
    expect(venueSize({ type: 'stage', width: 48, depth: 32 })).toEqual({ w: 48, h: 32 });
    expect(venueSize(defaultVenue('field')).w).toBeCloseTo(FOOTBALL_FIELD.length);
  });
});

describe('project', () => {
  it('creates with schema version and trimmed name', () => {
    const p = createProject('  Show ', defaultVenue('stage'), 5);
    expect(p).toMatchObject({
      name: 'Show',
      schemaVersion: SCHEMA_VERSION,
      createdAt: 5,
      updatedAt: 5,
      performers: [],
      sections: [],
    });
    expect(p.sets).toHaveLength(1);
    expect(p.sets[0]).toMatchObject({ counts: 16, positions: {} });
    expect(p.id).toBeTruthy();
  });
  it('migrate fills missing version', () => {
    const p = createProject('a', defaultVenue('street'));
    const old = { ...p, schemaVersion: 0 };
    expect(migrateProject(old).schemaVersion).toBe(SCHEMA_VERSION);
  });
  it('migrates an M0 (v1) project: sections, one set, positions for everyone, settings', () => {
    const v1 = {
      schemaVersion: 1,
      id: 'p1',
      name: 'old',
      createdAt: 1,
      updatedAt: 2,
      venue: { type: 'stage', width: 48, depth: 32 },
      performers: [
        { id: 'a', label: 'T1', section: 'brass', color: '#f00' },
        { id: 'b', label: 'T2', section: 'brass', color: '#f00' },
        { id: 'c', label: 'D1', color: '#0f0' },
      ],
      sets: [],
      settings: { showGrid: false },
    } as unknown as Project;
    const m = migrateProject(v1);
    expect(m.schemaVersion).toBe(2);
    expect(m.sets).toHaveLength(1);
    expect(m.sets[0].counts).toBe(16);
    expect(Object.keys(m.sets[0].positions).sort()).toEqual(['a', 'b', 'c']);
    expect(m.sets[0].positions.a).toEqual({ x: 24, y: 16 });
    expect(m.sections.map((s) => s.id).sort()).toEqual(['brass', 'default']);
    expect(m.performers.every((p) => p.section)).toBe(true);
    expect(m.settings).toMatchObject({ showGrid: false, snap: 'step', showGhost: true, showPaths: true });
    // idempotent
    expect(migrateProject(m)).toEqual(m);
  });
  it('migrate keeps existing sets and adds missing positions', () => {
    const p = createProject('a', defaultVenue('stage'));
    const v1 = {
      ...p,
      schemaVersion: 1,
      performers: [{ id: 'a', label: 'X1', color: '#fff' }],
      sets: [
        { id: 's1', name: 'One', positions: { a: { x: 3, y: 4 } } },
        { id: 's2', name: 'Two', counts: 8, positions: {} },
      ],
    } as unknown as Project;
    const m = migrateProject(v1);
    expect(m.sets[0].positions.a).toEqual({ x: 3, y: 4 });
    expect(m.sets[0].counts).toBe(16);
    expect(m.sets[1]).toMatchObject({ counts: 8 });
    expect(m.sets[1].positions.a).toEqual({ x: 24, y: 16 });
  });
});
