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
    expect(m.schemaVersion).toBe(SCHEMA_VERSION);
    expect(m.sets).toHaveLength(1);
    expect(m.sets[0].counts).toBe(16);
    expect(Object.keys(m.sets[0].positions).sort()).toEqual(['a', 'b', 'c']);
    expect(m.sets[0].positions.a).toEqual({ x: 24, y: 16 });
    expect(m.sections.map((s) => s.id).sort()).toEqual(['brass', 'default']);
    expect(m.performers.every((p) => p.section)).toBe(true);
    expect(m.settings).toMatchObject({
      showGrid: false,
      snap: 'step',
      showGhost: true,
      showPaths: true,
      tempo: 120,
      easing: 'none',
    });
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

describe('migration v2 -> v3 (M2)', () => {
  const v2 = () =>
    ({
      schemaVersion: 2,
      id: 'p2',
      name: 'm1 project',
      createdAt: 1,
      updatedAt: 2,
      venue: { type: 'stage', width: 48, depth: 32 },
      sections: [],
      performers: [{ id: 'a', label: 'T1', color: '#f00' }],
      sets: [
        { id: 's1', name: 'One', counts: 16, positions: { a: { x: 3, y: 4 } } },
        { id: 's2', name: 'Two', counts: 8, positions: { a: { x: 9, y: 4, path: 'straight' } } },
      ],
      settings: { showGrid: false, snap: 'half', showGhost: true, showPaths: false, custom: 7 },
    }) as unknown as Project;

  it('adds hold = 0 per set, tempo and easing; keeps everything else', () => {
    const m = migrateProject(v2());
    expect(m.schemaVersion).toBe(SCHEMA_VERSION);
    expect(m.sets.map((s) => s.hold)).toEqual([0, 0]);
    expect(m.sets[1].positions.a).toEqual({ x: 9, y: 4, path: 'straight' });
    expect(m.settings).toMatchObject({
      tempo: 120,
      easing: 'none',
      snap: 'half',
      showPaths: false,
      custom: 7,
    });
  });
  it('is idempotent and does not touch a v3 project', () => {
    const once = migrateProject(v2());
    expect(migrateProject(once)).toEqual(once);
    const s = { ...once, sets: once.sets.map((x) => ({ ...x, hold: 4 })) };
    expect(migrateProject(s).sets.map((x) => x.hold)).toEqual([4, 4]);
  });
  it('a fresh project is already current with zero holds', () => {
    const p = createProject('n', defaultVenue('street'));
    expect(p.schemaVersion).toBe(SCHEMA_VERSION);
    expect(p.sets[0].hold).toBe(0);
    expect(migrateProject(p)).toEqual(p);
  });
});

describe('migration v3 -> v4 (M3)', () => {
  const v3 = (tempo = 120) =>
    ({
      schemaVersion: 3,
      id: 'p',
      name: 'n',
      createdAt: 1,
      updatedAt: 2,
      venue: { type: 'stage', width: 48, depth: 32 },
      sections: [],
      performers: [],
      sets: [{ id: 's1', name: 'One', counts: 16, hold: 0, positions: {} }],
      settings: { showGrid: true, snap: 'step', showGhost: true, showPaths: true, tempo, easing: 'none' },
    }) as unknown as Project;

  it('adds a one-segment tempo map with the old tempo', () => {
    const m = migrateProject(v3());
    expect(m.schemaVersion).toBe(SCHEMA_VERSION);
    expect(m.music).toEqual({
      offset: 0,
      countUnit: 1,
      segments: [{ startMeasure: 1, bpm: 120, beatsPerMeasure: 4 }],
    });
    expect(migrateProject(v3(96)).music?.segments[0].bpm).toBe(96);
  });
  it('is idempotent', () => {
    const once = migrateProject(v3());
    expect(migrateProject(once)).toEqual(once);
    expect(migrateProject(migrateProject(once))).toEqual(once);
  });
  it('keeps an existing well-formed music block', () => {
    const p = v3();
    (p as unknown as { music: unknown }).music = {
      offset: 1.5,
      countUnit: 0.5,
      audioId: 'a',
      segments: [{ startMeasure: 1, bpm: 90, beatsPerMeasure: 3 }],
    };
    const m = migrateProject(p);
    expect(m.music).toMatchObject({ offset: 1.5, countUnit: 0.5, audioId: 'a' });
  });
  it('a fresh project has default music', () => {
    expect(createProject('n', defaultVenue('street')).music?.segments).toHaveLength(1);
  });
});

describe('migration v4 -> v5 (3D facing)', () => {
  const v4 = () =>
    ({
      schemaVersion: 4,
      id: 'x',
      name: 'x',
      createdAt: 1,
      updatedAt: 1,
      venue: { type: 'stage', width: 48, depth: 32 },
      sections: [],
      performers: [],
      sets: [{ id: 's1', name: 'One', counts: 16, hold: 0, positions: {} }],
      music: { offset: 0, countUnit: 1, segments: [{ startMeasure: 1, bpm: 120, beatsPerMeasure: 4 }] },
      settings: {
        showGrid: true,
        snap: 'step',
        showGhost: true,
        showPaths: true,
        tempo: 120,
        easing: 'none',
      },
    }) as unknown as Project;

  it('turns automatic facing on and bumps the version', () => {
    const m = migrateProject(v4());
    expect(m.schemaVersion).toBe(5);
    expect(m.settings.autoFacing).toBe(true);
  });
  it('is idempotent and keeps a choice already made', () => {
    const once = migrateProject(v4());
    expect(migrateProject(once)).toEqual(once);
    const off = v4();
    off.settings.autoFacing = false;
    expect(migrateProject(off).settings.autoFacing).toBe(false);
  });
  it('old positions stay as they were (no facing invented)', () => {
    const p = v4();
    p.sets[0].positions = { a: { x: 1, y: 2 } };
    expect(migrateProject(p).sets[0].positions.a).toEqual({ x: 1, y: 2 });
  });
  it('a fresh project starts on the current schema with automatic facing', () => {
    const p = createProject('n', defaultVenue('field'));
    expect(p.schemaVersion).toBe(SCHEMA_VERSION);
    expect(p.settings.autoFacing).toBe(true);
  });
});
