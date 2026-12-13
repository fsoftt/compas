export const SCHEMA_VERSION = 1;

/** One "8 to 5" step = 22.5 inches. */
export const METERS_PER_STEP = 0.5715;
/** Steps per yard (8 steps per 5 yards). */
export const STEPS_PER_YARD = 1.6;

export const stepsToMeters = (steps: number): number => steps * METERS_PER_STEP;
export const metersToSteps = (m: number): number => m / METERS_PER_STEP;
export const yardsToSteps = (yd: number): number => yd * STEPS_PER_YARD;

export type Venue =
  | { type: 'street'; width: number; length: number }
  | { type: 'field'; variant: 'football' }
  | { type: 'stage'; width: number; depth: number };

export type VenueType = Venue['type'];

/** Football field incl. end zones: 120 x 53.33 yards, in steps. */
export const FOOTBALL_FIELD = { length: yardsToSteps(120), width: yardsToSteps(160 / 3) } as const;

/** Bounding size of the venue in steps: w along x, h along y. */
export function venueSize(v: Venue): { w: number; h: number } {
  switch (v.type) {
    case 'street':
      return { w: v.length, h: v.width };
    case 'field':
      return { w: FOOTBALL_FIELD.length, h: FOOTBALL_FIELD.width };
    case 'stage':
      return { w: v.width, h: v.depth };
  }
}

export function defaultVenue(type: VenueType): Venue {
  switch (type) {
    case 'street':
      return { type: 'street', width: 16, length: 400 };
    case 'field':
      return { type: 'field', variant: 'football' };
    case 'stage':
      return { type: 'stage', width: 48, depth: 32 };
  }
}

export interface Performer {
  id: string;
  label: string;
  instrument?: string;
  section?: string;
  color: string;
}

export interface SetPosition {
  x: number;
  y: number;
  path?: 'straight' | 'curve';
}

export interface DrillSet {
  id: string;
  name: string;
  counts: number;
  startMeasure?: number;
  positions: Record<string, SetPosition>;
}

export interface Music {
  fileId: string;
  name: string;
  tempoMap: { measure: number; bpm: number; beats: number }[];
}

export interface ProjectSettings {
  showGrid: boolean;
  [key: string]: unknown;
}

export interface Project {
  schemaVersion: number;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  venue: Venue;
  performers: Performer[];
  sets: DrillSet[];
  music?: Music;
  settings: ProjectSettings;
}

export function newId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  );
}

export function createProject(name: string, venue: Venue, now = Date.now()): Project {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: newId(),
    name: name.trim(),
    createdAt: now,
    updatedAt: now,
    venue,
    performers: [],
    sets: [],
    settings: { showGrid: true },
  };
}

/** Upgrades stored data to the current schema. Add steps here when SCHEMA_VERSION grows. */
export function migrateProject(raw: Project): Project {
  const p = { ...raw };
  if (!p.schemaVersion) p.schemaVersion = 1;
  return p;
}
