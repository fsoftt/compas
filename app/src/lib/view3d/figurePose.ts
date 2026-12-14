/**
 * Pure maths and tables of the performer figures (no three.js: unit-tested, outside the 3D chunk).
 * Figure space: meters, +Y up, the figure faces +Z, its left hand is on +X.
 */

export type V3 = [number, number, number];

export type InstrumentId =
  | 'trumpet'
  | 'trombone'
  | 'baritone'
  | 'tuba'
  | 'sax'
  | 'clarinet'
  | 'flute'
  | 'lyra'
  | 'snare'
  | 'bass'
  | 'cymbals'
  | 'tenors'
  | 'guard'
  | 'baton'
  | 'drummajor'
  | 'generic';

export const INSTRUMENT_IDS: InstrumentId[] = [
  'trumpet',
  'trombone',
  'baritone',
  'tuba',
  'sax',
  'clarinet',
  'flute',
  'lyra',
  'snare',
  'bass',
  'cymbals',
  'tenors',
  'guard',
  'baton',
  'drummajor',
  'generic',
];

// words (accent-free, lower case) that map a free-text instrument name to a figure
const ALIASES: [RegExp, InstrumentId][] = [
  [/trompet|trumpet|corneta|cornet/, 'trumpet'],
  [/trombon|trombone/, 'trombone'],
  [/baritono|baritone|eufon|euphon/, 'baritone'],
  [/tuba|sousa|bajo/, 'tuba'],
  [/saxo|sax\b/, 'sax'],
  [/clarin/, 'clarinet'],
  [/flaut|flute|piccolo|pifano/, 'flute'],
  [/lira|lyra|lyre|glock|carrillon|metalofon/, 'lyra'],
  [/redoblan|caja|snare/, 'snare'],
  [/bombo|bass ?drum/, 'bass'],
  [/platillo|cymbal/, 'cymbals'],
  [/timbal|tenor|quad|multi/, 'tenors'],
  [/bandera|guardia|guard|flag/, 'guard'],
  [/baston|baton|twirl/, 'baton'],
  [/director|drum ?major|mayor|tambor mayor/, 'drummajor'],
];

/** The figure to draw for a performer's instrument / section id. Unknown or missing: a generic musician. */
export function normalizeInstrument(raw?: string | null): InstrumentId {
  if (!raw) return 'generic';
  const s = raw.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  if ((INSTRUMENT_IDS as string[]).includes(s)) return s as InstrumentId;
  for (const [re, id] of ALIASES) if (re.test(s)) return id;
  return 'generic';
}

// ---- walk cycle -----------------------------------------------------------------------------
export const HIP_Y = 0.92;
export const KNEE_Y = 0.5;

/** Phase of the left leg (rad). One step per count: left and right alternate, a full cycle is two counts. */
export const stepPhase = (count: number, offset = 0) => Math.PI * count + offset * 2 * Math.PI;

/** Half swing of a thigh (rad) for a speed in steps per count (1 = regular marching). */
export const strideAmp = (speed: number) => Math.min(0.75, Math.max(0.3, 0.28 + 0.22 * speed));

export interface LegAngles {
  /** Thigh swing about the hip, positive = foot forward. */
  thigh: number;
  /** Knee flexion, positive = shin folds back. */
  knee: number;
}

/**
 * Angles of one leg. `phase` is that leg's own phase; `walk` 0 (marking time in place: knees up) to 1
 * (walking); `motion` 0 freezes the figure in its standing pose (reduced motion). Mirrored in the shader.
 */
export function legAngles(phase: number, walk: number, amp: number, motion = 1): LegAngles {
  const lift = Math.max(0, Math.sin(phase));
  const markThigh = 0.85 * lift;
  const markKnee = 1.4 * lift;
  const walkThigh = amp * Math.sin(phase);
  const walkKnee = 1.1 * amp * Math.max(0, Math.cos(phase));
  const w = Math.min(1, Math.max(0, walk));
  return {
    thigh: motion * (markThigh + (walkThigh - markThigh) * w),
    knee: motion * (markKnee + (walkKnee - markKnee) * w),
  };
}

/** Height of the body above standing (m): a small bounce on every count, more when walking. */
export const bodyBob = (count: number, walk: number, motion = 1) =>
  motion * (0.02 + 0.04 * Math.min(1, Math.max(0, walk))) * Math.abs(Math.sin(Math.PI * count));

// ---- arms (two bone IK) ---------------------------------------------------------------------
export const SHOULDER_X = 0.19;
export const SHOULDER_Y = 1.42;
export const UPPER_ARM = 0.29;
export const FOREARM = 0.26;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export interface ArmSolution {
  shoulder: V3;
  elbow: V3;
  /** Where the hand really ends up (the target, or the nearest reachable point). */
  wrist: V3;
  /** Distance between the wanted and the reached hand position. */
  miss: number;
}

/** Elbow of a two bone arm reaching `target`; the elbow bends towards `hint`. */
export function solveArm(shoulder: V3, target: V3, hint: V3): ArmSolution {
  const d0 = sub(target, shoulder);
  const dist = len(d0);
  const dir = norm(d0);
  const reach = UPPER_ARM + FOREARM - 0.005;
  const d = Math.min(reach, Math.max(Math.abs(UPPER_ARM - FOREARM) + 0.02, dist));
  const a = (UPPER_ARM * UPPER_ARM - FOREARM * FOREARM + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, UPPER_ARM * UPPER_ARM - a * a));
  const side = sub(hint, mul(dir, dot(hint, dir)));
  const perp = len(side) < 1e-4 ? ([0, -1, 0] as V3) : norm(side);
  const wrist = add(shoulder, mul(dir, d));
  return { shoulder, elbow: add(add(shoulder, mul(dir, a)), mul(perp, h)), wrist, miss: Math.abs(dist - d) };
}

export interface HandSpec {
  /** Hand targets (the figure's left is +X). */
  L: V3;
  R: V3;
  /** Which way the elbows point. */
  hintL?: V3;
  hintR?: V3;
}

const sh = (side: 1 | -1): V3 => [side * SHOULDER_X, SHOULDER_Y, 0];
const OUT_L: V3 = [0.7, -1, -0.25];
const OUT_R: V3 = [-0.7, -1, -0.25];

/** Where the hands hold each instrument; the instrument geometry is built around these. */
export const HANDS: Record<InstrumentId, HandSpec> = {
  trumpet: { L: [0.06, 1.52, 0.4], R: [-0.045, 1.5, 0.23] },
  trombone: { L: [0.11, 1.5, 0.3], R: [-0.03, 1.52, 0.47] },
  baritone: { L: [0.15, 1.25, 0.3], R: [-0.07, 1.37, 0.26] },
  tuba: { L: [0.3, 1.36, 0.2], R: [-0.22, 1.28, 0.24] },
  sax: { L: [0.0, 1.27, 0.29], R: [-0.09, 1.07, 0.32] },
  clarinet: { L: [0.0, 1.38, 0.19], R: [0.0, 1.18, 0.29] },
  flute: { L: [0.1, 1.5, 0.16], R: [-0.4, 1.5, 0.13] },
  lyra: { L: [0.04, 1.1, 0.3], R: [-0.2, 1.4, 0.4] },
  snare: { L: [0.15, 1.1, 0.24], R: [-0.15, 1.1, 0.24] },
  bass: { L: [0.37, 1.2, 0.43], R: [-0.37, 1.2, 0.43] },
  cymbals: { L: [0.19, 1.22, 0.36], R: [-0.19, 1.22, 0.36] },
  tenors: { L: [0.15, 1.12, 0.3], R: [-0.15, 1.12, 0.3] },
  guard: { L: [0.04, 1.22, 0.2], R: [-0.14, 1.02, 0.2] },
  baton: { L: [0.28, 0.98, 0.04], R: [-0.2, 1.15, 0.3], hintL: [1, -0.2, -0.6] },
  drummajor: { L: [0.27, 0.97, 0.04], R: [-0.2, 1.3, 0.24], hintL: [1, -0.2, -0.6] },
  generic: { L: [0.13, 1.1, 0.26], R: [-0.13, 1.1, 0.26] },
};

export function solveHands(id: InstrumentId) {
  const s = HANDS[id];
  return {
    L: solveArm(sh(1), s.L, s.hintL ?? OUT_L),
    R: solveArm(sh(-1), s.R, s.hintR ?? OUT_R),
  };
}

/** Which instruments wear which hat. */
export const HAT: Record<InstrumentId, 'shako' | 'none' | 'tiara' | 'busby'> = {
  trumpet: 'shako',
  trombone: 'shako',
  baritone: 'shako',
  tuba: 'shako',
  sax: 'shako',
  clarinet: 'shako',
  flute: 'shako',
  lyra: 'shako',
  snare: 'shako',
  bass: 'shako',
  cymbals: 'shako',
  tenors: 'shako',
  guard: 'none',
  baton: 'tiara',
  drummajor: 'busby',
  generic: 'shako',
};

// ---- looks: skin and hair, picked from the performer id (variety only, no meaning) ---------------
export const SKIN_TONES = ['#f2cfae', '#e0ac84', '#b9784f', '#7a4a32'] as const;
export const HAIR_COLORS = ['#25190f', '#4a3220', '#8a5a2b', '#c9a24a'] as const;

/** Small stable hash of a string (FNV-1a, 32 bit). */
export function hashId(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  return (h ^ (h >>> 12)) >>> 0;
}

export interface Look {
  /** Index into SKIN_TONES. */
  skin: number;
  /** Index into HAIR_COLORS, or -1: no hair showing under the hat. */
  hair: number;
}

/**
 * Skin tone and hair of a performer, always the same for the same id. Figures without a hat always show
 * their hair; under a hat about 60% do.
 */
export function lookOf(id: string, instrument: InstrumentId): Look {
  const h = hashId(id);
  const skin = h % SKIN_TONES.length;
  const hatless = HAT[instrument] === 'none' || HAT[instrument] === 'tiara';
  const showHair = hatless || (h >>> 8) % 5 < 3;
  return { skin, hair: showHair ? (h >>> 16) % HAIR_COLORS.length : -1 };
}

// ---- looser bodies ----------------------------------------------------------------------------
/** Torso sway while marching (rad): a roll over the planted leg and a twist of the shoulders against the hips. Mirrored in the shader. */
export function torsoSway(phase: number, walk: number, motion = 1) {
  const k = motion * Math.min(1, Math.max(0, walk)) * Math.sin(phase);
  return { roll: 0.03 * k, twist: 0.055 * k };
}
/** Swing of a free arm (rad, positive = hand forward), against the leg of the same side. Mirrored in the shader. */
export function armSwing(phase: number, left: boolean, walk: number, amp: number, motion = 1) {
  const s = Math.sin(phase + (left ? Math.PI : 0));
  return motion * Math.min(1, Math.max(0, walk)) * (0.2 + 0.5 * amp) * s;
}

/** Which instruments leave both arms free: they swing while marching. */
export const FREE_ARMS: Record<InstrumentId, boolean> = {
  trumpet: false,
  trombone: false,
  baritone: false,
  tuba: false,
  sax: false,
  clarinet: false,
  flute: false,
  lyra: false,
  snare: false,
  bass: false,
  cymbals: false,
  tenors: false,
  guard: false,
  baton: false,
  drummajor: false,
  generic: true,
};

/**
 * Axis (horizontal, unit) the thighs swing about when the legs travel `psi` rad off the body's front:
 * 0 = walking forward (the usual hip axis), pi/2 = sliding to the left, pi = backmarching.
 */
export function legSwingAxis(psi: number): V3 {
  return [-Math.cos(psi), 0, Math.sin(psi)];
}
