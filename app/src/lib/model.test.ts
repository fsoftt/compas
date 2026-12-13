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
      sets: [],
    });
    expect(p.id).toBeTruthy();
  });
  it('migrate fills missing version', () => {
    const p = createProject('a', defaultVenue('street'));
    const old = { ...p, schemaVersion: 0 };
    expect(migrateProject(old).schemaVersion).toBe(1);
  });
});
