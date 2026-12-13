import { describe, expect, it } from 'vitest';
import { formatReadout, readout } from './coords';
import { defaultVenue, FOOTBALL_FIELD, STEPS_PER_YARD } from './model';
import { translate } from './i18n';

const field = defaultVenue('field');
const ez = 10 * STEPS_PER_YARD;
const xAt = (yd: number) => ez + yd * STEPS_PER_YARD;

describe('field readout', () => {
  it('on a yard line, side 1', () => {
    const r = readout(field, xAt(40), FOOTBALL_FIELD.width * 0.625);
    expect(r).toMatchObject({
      kind: 'field',
      yardLine: 40,
      side: 1,
      xDir: 'on',
      yRef: 'frontHash',
      yDir: 'on',
    });
  });
  it('inside / outside on side 1: toward the 50 is inside', () => {
    expect(readout(field, xAt(40) + 2, 10)).toMatchObject({
      yardLine: 40,
      side: 1,
      xDir: 'inside',
      xSteps: 2,
    });
    expect(readout(field, xAt(40) - 3, 10)).toMatchObject({
      yardLine: 40,
      side: 1,
      xDir: 'outside',
      xSteps: 3,
    });
  });
  it('side 2 mirrors', () => {
    expect(readout(field, xAt(60) - 2, 10)).toMatchObject({
      yardLine: 40,
      side: 2,
      xDir: 'inside',
      xSteps: 2,
    });
    expect(readout(field, xAt(60) + 1, 10)).toMatchObject({
      yardLine: 40,
      side: 2,
      xDir: 'outside',
      xSteps: 1,
    });
  });
  it('the 50 has no side', () => {
    expect(readout(field, xAt(50), 10)).toMatchObject({ yardLine: 50, side: null, xDir: 'on' });
    expect(readout(field, xAt(50) + 1, 10)).toMatchObject({ yardLine: 50, xDir: 'right' });
  });
  it('y relative to the nearest hash / sideline, front is toward larger y', () => {
    const h = FOOTBALL_FIELD.width;
    expect(readout(field, 50, h * 0.625 + 2)).toMatchObject({ yRef: 'frontHash', yDir: 'front', ySteps: 2 });
    expect(readout(field, 50, h * 0.375 + 1)).toMatchObject({ yRef: 'backHash', yDir: 'front' });
    expect(readout(field, 50, h - 1)).toMatchObject({ yRef: 'frontSideline', yDir: 'behind', ySteps: 1 });
    expect(readout(field, 50, 0)).toMatchObject({ yRef: 'backSideline', yDir: 'on' });
  });
  it('formats in both languages', () => {
    const r = readout(field, xAt(40) + 2, FOOTBALL_FIELD.width * 0.625 + 3);
    const es = formatReadout(r, (k, p) => translate('es', k, p));
    const en = formatReadout(r, (k, p) => translate('en', k, p));
    expect(es[0]).toContain('2');
    expect(es[0]).toContain('40');
    expect(en[0]).toContain('inside');
    expect(es[1]).not.toBe(en[1]);
    expect(es[0]).not.toContain('coord.');
    expect(en[1]).not.toContain('coord.');
  });
});

describe('stage / street readout', () => {
  it('relative to center in steps and meters', () => {
    const r = readout({ type: 'stage', width: 48, depth: 32 }, 30, 10);
    expect(r).toEqual({ kind: 'center', x: 6, y: -6, xm: 3.4, ym: -3.4 });
  });
  it('street center is mid length and mid width', () => {
    const r = readout({ type: 'street', width: 16, length: 400 }, 200, 8);
    expect(r).toMatchObject({ kind: 'center', x: 0, y: 0 });
    expect(readout({ type: 'street', width: 16, length: 400 }, 210, 12)).toMatchObject({ x: 10, y: 4 });
  });
});

describe('Spanish readout grammar', () => {
  it('contracts "de el" to "del" for hash references', () => {
    const es = (x: number, y: number) =>
      formatReadout(readout(field, x, y), (k, p) => translate('es', k, p))[1];
    const h = FOOTBALL_FIELD.width;
    expect(es(xAt(35), h * 0.375 + 4)).toBe('4 pasos al frente del hash trasero');
    expect(es(xAt(35), h * 0.625 - 3)).toBe('3 pasos detrás del hash frontal');
    expect(es(xAt(35), h - 2)).toBe('2 pasos detrás de la línea lateral frontal');
    expect(es(xAt(35), h * 0.625)).toBe('Sobre el hash frontal');
  });
});

describe('end zones', () => {
  it('stays tied to the goal line instead of reporting the 0 yard line', () => {
    const r = readout(field, ez - 8, 10);
    expect(r).toMatchObject({ yardLine: 0, side: 1, xDir: 'outside', xSteps: 8 });
    const es = formatReadout(r, (k, p) => translate('es', k, p));
    expect(es[0]).toBe('8 pasos fuera de la línea de gol, lado 1');
    expect(readout(field, xAt(100) + 4, 10)).toMatchObject({
      yardLine: 0,
      side: 2,
      xDir: 'outside',
      xSteps: 4,
    });
    expect(readout(field, xAt(0), 10)).toMatchObject({ xDir: 'on' });
  });
});
