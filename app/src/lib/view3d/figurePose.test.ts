import { describe, expect, it } from 'vitest';
import {
  HANDS,
  INSTRUMENT_IDS,
  bodyBob,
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
