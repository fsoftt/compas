export const SCHEMA_VERSION = 3;

/** Default counts to arrive at a set. */
export const DEFAULT_COUNTS = 16;
/** Default playback tempo (counts per minute). */
export const DEFAULT_TEMPO = 120;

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

export type PathKind = 'straight' | 'curve';

/** Position of a performer in a set, plus how they get here from the previous set. */
export interface SetPosition {
  x: number;
  y: number;
  /** Path from the previous set to this one. Default straight. */
  path?: PathKind;
  /** Quadratic Bezier control point of the incoming path (used when path is 'curve'). */
  ctrl?: { x: number; y: number };
}

export interface DrillSet {
  id: string;
  name: string;
  /** Counts of movement to arrive at this set from the previous one (ignored for the first set). */
  counts: number;
  /** Counts of marking time in place after arriving, before moving on to the next set. */
  hold: number;
  startMeasure?: number;
  positions: Record<string, SetPosition>;
}

export interface Music {
  fileId: string;
  name: string;
  tempoMap: { measure: number; bpm: number; beats: number }[];
}

export type SnapMode = 'off' | 'step' | 'half';

/** none: constant step size (real marching). ease: smooth start and stop. */
export type Easing = 'none' | 'ease';

export interface ProjectSettings {
  showGrid: boolean;
  snap: SnapMode;
  showGhost: boolean;
  showPaths: boolean;
  /** Playback tempo in beats (counts) per minute. M3 replaces this with the music's tempo map. */
  tempo: number;
  easing: Easing;
  [key: string]: unknown;
}

/** A group of performers sharing instrument, label prefix and color. */
export interface Section {
  id: string;
  name: string;
  prefix: string;
  color: string;
}

export interface Project {
  schemaVersion: number;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  venue: Venue;
  sections: Section[];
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

export function defaultSettings(): ProjectSettings {
  return { showGrid: true, snap: 'step', showGhost: true, showPaths: true, tempo: DEFAULT_TEMPO, easing: 'none' };
}

export function newSet(
  name: string,
  counts = DEFAULT_COUNTS,
  positions: DrillSet['positions'] = {},
): DrillSet {
  return { id: newId(), name, counts, hold: 0, positions };
}

export function createProject(name: string, venue: Venue, now = Date.now()): Project {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: newId(),
    name: name.trim(),
    createdAt: now,
    updatedAt: now,
    venue,
    sections: [],
    performers: [],
    sets: [newSet('Set 1')],
    settings: defaultSettings(),
  };
}

/**
 * Upgrades stored data to the current schema. Add steps here when SCHEMA_VERSION grows.
 * v1 (M0) -> v2 (M1): sections, at least one set, every performer positioned in every set, new settings.
 * v2 (M1) -> v3 (M2): hold counts per set, tempo and easing settings. Paths default to straight (nothing to add).
 */
export function migrateProject(raw: Project): Project {
  const p = { ...raw } as Project;
  if (!p.schemaVersion) p.schemaVersion = 1;
  if (p.schemaVersion < 2) {
    p.performers = (p.performers ?? []).map((pf) => ({ ...pf }));
    const sections: Section[] = [];
    for (const pf of p.performers) {
      const key = pf.section ?? pf.instrument ?? 'default';
      let sec = sections.find((s) => s.id === key);
      if (!sec) {
        sec = {
          id: key,
          name: key,
          prefix: (pf.label.match(/^\D+/)?.[0] ?? 'P').slice(0, 3),
          color: pf.color,
        };
        sections.push(sec);
      }
      pf.section = sec.id;
    }
    p.sections = sections;
    p.sets = (p.sets ?? []).map((s) => ({
      ...s,
      counts: typeof s.counts === 'number' ? s.counts : DEFAULT_COUNTS,
      positions: { ...(s.positions ?? {}) },
    }));
    if (p.sets.length === 0) p.sets.push(newSet('Set 1'));
    const { w, h } = venueSize(p.venue);
    for (const s of p.sets) {
      for (const pf of p.performers) s.positions[pf.id] ??= { x: w / 2, y: h / 2 };
    }
    p.settings = { ...defaultSettings(), ...(p.settings ?? {}) };
    p.schemaVersion = 2;
  }
  if (p.schemaVersion < 3) {
    p.sets = p.sets.map((s) => ({ ...s, hold: typeof s.hold === 'number' && s.hold >= 0 ? s.hold : 0 }));
    p.settings = { ...defaultSettings(), ...p.settings };
    p.schemaVersion = 3;
  }
  return p;
}
