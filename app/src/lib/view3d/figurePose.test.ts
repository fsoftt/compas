import { describe, expect, it } from 'vitest';
import {
  FREE_ARMS,
  HAIR_COLORS,
  HANDS,
  INSTRUMENT_IDS,
  armSwing,
  bodyBob,
  legSwingAxis,
  lookOf,
  SKIN_TONES,
  torsoSway,
  legAngles,
  normalizeInstrument,
  solveArm,
  solveHands,
  stepPhase,
  strideAmp,
} from './figurePose';
import { INSTRUMENT_PRESETS } from '../presets';

describe('instrument ids', () => {
  it('every preset has its own figure', () => {
    for (const p of INSTRUMENT_PRESETS) expect(normalizeInstrument(p.id)).toBe(p.id);
  });
  it('maps free text names, accents and case', () => {
    expect(normalizeInstrument('Trompeta')).toBe('trumpet');
    expect(normalizeInstrument('Trombón')).toBe('trombone');
    expect(normalizeInstrument('Barítono')).toBe('baritone');
    expect(normalizeInstrument('Eufonio')).toBe('baritone');
    expect(normalizeInstrument('Saxofón')).toBe('sax');
    expect(normalizeInstrument('Lira / Glockenspiel')).toBe('lyra');
    expect(normalizeInstrument('Redoblante')).toBe('snare');
    expect(normalizeInstrument('Bandera / Guardia')).toBe('guard');
    expect(normalizeInstrument('Bastonera')).toBe('baton');
    expect(normalizeInstrument('Director')).toBe('drummajor');
  });
  it('unknown or missing is a generic musician', () => {
    expect(normalizeInstrument(undefined)).toBe('generic');
    expect(normalizeInstrument('')).toBe('generic');
    expect(normalizeInstrument('theremin')).toBe('generic');
  });
});

describe('walk cycle', () => {
  it('one step per count: the phase advances half a turn per count', () => {
    expect(stepPhase(2) - stepPhase(1)).toBeCloseTo(Math.PI);
    expect(stepPhase(0, 0.25)).toBeCloseTo(Math.PI / 2);
  });
  it('the legs alternate: when one is lifted the other is planted', () => {
    for (let c = 0; c < 4; c += 0.125) {
      const l = legAngles(stepPhase(c), 0, 0.5);
      const r = legAngles(stepPhase(c) + Math.PI, 0, 0.5);
      expect(Math.min(l.thigh, r.thigh)).toBeCloseTo(0, 9);
      expect(Math.min(l.knee, r.knee)).toBeCloseTo(0, 9);
    }
  });
  it('marking time lifts the knees in place, walking swings both ways', () => {
    const mark = legAngles(Math.PI / 2, 0, 0.5);
    expect(mark.thigh).toBeGreaterThan(0.5);
    expect(mark.knee).toBeGreaterThan(mark.thigh);
    const fwd = legAngles(Math.PI / 4, 1, 0.5).thigh;
    const back = legAngles(-Math.PI / 4, 1, 0.5).thigh;
    expect(fwd).toBeGreaterThan(0.2);
    expect(back).toBeLessThan(-0.2);
  });
  it('reduced motion is a still standing pose', () => {
    for (const w of [0, 0.5, 1]) {
      const a = legAngles(1.3, w, 0.6, 0);
      expect(a.thigh).toBe(0);
      expect(a.knee).toBe(0);
    }
    expect(bodyBob(0.5, 1, 0)).toBe(0);
  });
  it('the stride grows with speed within limits, the body bounces on the count', () => {
    expect(strideAmp(0)).toBeGreaterThanOrEqual(0.3);
    expect(strideAmp(1)).toBeGreaterThan(strideAmp(0));
    expect(strideAmp(100)).toBeLessThanOrEqual(0.75);
    expect(bodyBob(0, 1)).toBeCloseTo(0);
    expect(bodyBob(0.5, 1)).toBeGreaterThan(bodyBob(0.5, 0));
  });
});

describe('arms', () => {
  it('reaches a point with both bones the right length', () => {
    const s = solveArm([0.19, 1.42, 0], [0.1, 1.3, 0.3], [0, -1, 0]);
    expect(s.miss).toBeCloseTo(0, 6);
    const d1 = Math.hypot(s.elbow[0] - s.shoulder[0], s.elbow[1] - s.shoulder[1], s.elbow[2] - s.shoulder[2]);
    const d2 = Math.hypot(s.wrist[0] - s.elbow[0], s.wrist[1] - s.elbow[1], s.wrist[2] - s.elbow[2]);
    expect(d1).toBeCloseTo(0.29, 5);
    expect(d2).toBeCloseTo(0.26, 5);
  });
  it('every instrument can be held where the figure places the hands', () => {
    for (const id of INSTRUMENT_IDS) {
      const h = solveHands(id);
      expect(h.L.miss, `${id} left`).toBeLessThan(0.02);
      expect(h.R.miss, `${id} right`).toBeLessThan(0.02);
      // hands stay in front of / beside the body, never behind the back
      expect(HANDS[id].L[2]).toBeGreaterThan(-0.05);
      expect(HANDS[id].R[2]).toBeGreaterThan(-0.05);
    }
  });
});

describe('looks: skin and hair', () => {
  const ids = Array.from({ length: 400 }, (_, i) => `id-${i}-${(i * 7919) % 1000}`);
  it('is deterministic per id and independent of other performers', () => {
    for (const id of ids.slice(0, 20)) expect(lookOf(id, 'trumpet')).toEqual(lookOf(id, 'trumpet'));
  });
  it('spreads the four skin tones about evenly', () => {
    const n = [0, 0, 0, 0];
    for (const id of ids) n[lookOf(id, 'trumpet').skin]++;
    expect(n).toHaveLength(SKIN_TONES.length);
    for (const c of n) expect(c).toBeGreaterThan(ids.length * 0.15);
  });
  it('shows hair under the hat on some, always without a hat', () => {
    const hatted = ids.map((id) => lookOf(id, 'trumpet').hair);
    const withHair = hatted.filter((h) => h >= 0).length;
    expect(withHair).toBeGreaterThan(ids.length * 0.4);
    expect(withHair).toBeLessThan(ids.length * 0.8);
    for (const id of ids.slice(0, 50)) {
      expect(lookOf(id, 'guard').hair).toBeGreaterThanOrEqual(0);
      expect(lookOf(id, 'baton').hair).toBeGreaterThanOrEqual(0);
    }
    for (const h of hatted) expect(h).toBeLessThan(HAIR_COLORS.length);
  });
});

describe('looser bodies', () => {
  it('the torso sways only while walking, and not with reduced motion', () => {
    const still = torsoSway(Math.PI / 2, 0);
    expect(still).toEqual({ roll: 0, twist: 0 });
    const walk = torsoSway(Math.PI / 2, 1);
    expect(walk.roll).toBeGreaterThan(0);
    expect(walk.roll).toBeLessThan(0.06);
    expect(walk.twist).toBeGreaterThan(walk.roll);
    expect(torsoSway(Math.PI / 2, 1, 0)).toEqual({ roll: 0, twist: 0 });
    expect(torsoSway(-Math.PI / 2, 1).roll).toBeCloseTo(-walk.roll);
  });
  it('free arms swing against the leg of their side', () => {
    const ph = Math.PI / 2; // left leg forward
    expect(armSwing(ph, true, 1, 0.5)).toBeLessThan(0);
    expect(armSwing(ph, false, 1, 0.5)).toBeGreaterThan(0);
    expect(Math.abs(armSwing(ph, true, 0, 0.5))).toBe(0);
    expect(Math.abs(armSwing(ph, true, 1, 0.5, 0))).toBe(0);
  });
  it('only the musician without an instrument leaves both arms free', () => {
    expect(INSTRUMENT_IDS.filter((i) => FREE_ARMS[i])).toEqual(['generic']);
  });
});

describe('legs that travel off the body front', () => {
  it('walking forward swings about the usual hip axis', () => {
    const [x, y, z] = legSwingAxis(0);
    expect(x).toBeCloseTo(-1);
    expect(y).toBe(0);
    expect(z).toBeCloseTo(0);
  });
  it('a slide to the left swings the legs sideways, a backmarch reverses the swing', () => {
    const left = legSwingAxis(Math.PI / 2);
    expect(left[0]).toBeCloseTo(0);
    expect(left[2]).toBeCloseTo(1);
    const back = legSwingAxis(Math.PI);
    expect(back[0]).toBeCloseTo(1);
  });
  it('the axis is horizontal and unit length', () => {
    for (const a of [0, 0.7, 1.9, 3.1, -2]) {
      const [x, y, z] = legSwingAxis(a);
      expect(y).toBe(0);
      expect(Math.hypot(x, z)).toBeCloseTo(1);
    }
  });
});
