export const SCHEMA_VERSION = 5;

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
  /** Real person assigned to this spot (from a band member list). */
  name?: string;
  color: string;
}

export type PathKind = 'straight' | 'curve';

/**
 * Where a performer looks while walking into a set (3D view only): along the move, toward the audience
 * ("front", for slides and backmarching) or away from it ("back").
 */
export type Facing = 'move' | 'front' | 'back';
export const FACINGS: Facing[] = ['move', 'front', 'back'];

/** Position of a performer in a set, plus how they get here from the previous set. */
export interface SetPosition {
  x: number;
  y: number;
  /** Path from the previous set to this one. Default straight. */
  path?: PathKind;
  /** Quadratic Bezier control point of the incoming path (used when path is 'curve'). */
  ctrl?: { x: number; y: number };
  /** Where the performer looks on the way here. Unset: automatic (see `ProjectSettings.autoFacing`). */
  facing?: Facing;
}

export interface DrillSet {
  id: string;
  name: string;
  /** Counts of movement to arrive at this set from the previous one (ignored for the first set). */
  counts: number;
  /** Counts of marking time in place after arriving, before moving on to the next set. */
  hold: number;
  /** First set only: the measure the whole show starts on (default 1). */
  startMeasure?: number;
  /**
   * Later sets: the measure whose downbeat this set must land on. Kept when the tempo map or earlier counts
   * change (the counts of the move into the set are recomputed); dropped when the director types counts.
   */
  anchorMeasure?: number;
  positions: Record<string, SetPosition>;
}

/** One stretch of constant tempo and meter, starting at a (1-based, whole) measure. */
export interface TempoSegment {
  startMeasure: number;
  /** Beats (tiempos) per minute. */
  bpm: number;
  beatsPerMeasure: number;
  /** Note value of a beat (4 = quarter note); informational, the bpm counts these. */
  beatUnit?: number;
}

/** Metadata of the stored audio file (the bytes live in OPFS / IndexedDB, never in the project). */
export interface AudioInfo {
  name: string;
  size: number;
  /** Seconds. */
  duration: number;
  type: string;
}

/** Music of a project: audio reference plus the tempo map that ties counts to seconds. */
export interface Music {
  /** Key of the audio blob in the file store. */
  audioId?: string;
  audio?: AudioInfo;
  /** Seconds into the audio at which measure 1 starts (its first downbeat). */
  offset: number;
  /** Beats per count: 1 = "1 conteo = 1 tiempo", 0.5 = "1 conteo = 1/2 tiempo". */
  countUnit: 1 | 0.5;
  /** Play from the very start of the audio (the silence before measure 1 included) instead of the first downbeat. */
  playIntro?: boolean;
  segments: TempoSegment[];
}

export function defaultMusic(bpm = DEFAULT_TEMPO): Music {
  return { offset: 0, countUnit: 1, segments: [{ startMeasure: 1, bpm, beatsPerMeasure: 4 }] };
}

export type SnapMode = 'off' | 'step' | 'half';

/** none: constant step size (real marching). ease: smooth start and stop. */
export type Easing = 'none' | 'ease';

export interface ProjectSettings {
  showGrid: boolean;
  snap: SnapMode;
  showGhost: boolean;
  showPaths: boolean;
  /** Tempo of the first tempo-map segment, kept in step with it (the tempo map is the source of truth since v4). */
  tempo: number;
  easing: Easing;
  /** Collision review: minimum distance between performers (steps). */
  collideMin?: number;
  /** Collision review: largest step size (steps per count). */
  collideMaxStride?: number;
  /** Pairs that may get close on purpose (`pairKey`s). */
  collideIgnore?: string[];
  /** Ring dots that get too close while editing and playing (default on). */
  collideLive?: boolean;
  /**
   * 3D view: a performer who moves sideways or backward (relative to the audience) keeps looking at the
   * audience instead of turning along the move. On by default; a position's own `facing` wins.
   */
  autoFacing?: boolean;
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
  /** Band this show was made from or last matched to (optional). */
  bandId?: string;
}

export function newId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  );
}

export function defaultSettings(): ProjectSettings {
  return {
    showGrid: true,
    snap: 'step',
    showGhost: true,
    showPaths: true,
    tempo: DEFAULT_TEMPO,
    easing: 'none',
    autoFacing: true,
  };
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
    music: defaultMusic(),
    settings: defaultSettings(),
  };
}

/**
 * Upgrades stored data to the current schema. Add steps here when SCHEMA_VERSION grows.
 * v1 (M0) -> v2 (M1): sections, at least one set, every performer positioned in every set, new settings.
 * v2 (M1) -> v3 (M2): hold counts per set, tempo and easing settings. Paths default to straight (nothing to add).
 * v3 (M2) -> v4 (M3): `music` with a one-segment tempo map taken from settings.tempo (120 by default).
 * v4 -> v5: 3D facing: `settings.autoFacing` on (a position's `facing` is optional, nothing to add).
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
  if (p.schemaVersion < 4) {
    const m = p.music as Partial<Music> | undefined;
    const ok = Array.isArray(m?.segments) && m.segments.length > 0;
    p.music = ok
      ? { ...defaultMusic(), ...m, countUnit: m!.countUnit === 0.5 ? 0.5 : 1 }
      : defaultMusic(typeof p.settings?.tempo === 'number' ? p.settings.tempo : DEFAULT_TEMPO);
    p.schemaVersion = 4;
  }
  if (p.schemaVersion < 5) {
    const keep = typeof p.settings?.autoFacing === 'boolean' ? p.settings.autoFacing : true;
    p.settings = { ...p.settings, autoFacing: keep };
    p.schemaVersion = 5;
  }
  return p;
}
