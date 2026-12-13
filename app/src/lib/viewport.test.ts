import { describe, expect, it } from 'vitest';
import { fitRectInto, revealRect, screenBounds, worldToScreen, type View } from './viewport';

const v: View = { scale: 10, ox: 0, oy: 0, rot: 0 };
const usable = { x: 0, y: 0, w: 400, h: 400 };

describe('revealRect', () => {
  it('keeps the view when the rect is already visible', () => {
    expect(revealRect(v, { x: 10, y: 10, w: 5, h: 5 }, usable, 20)).toBe(v);
  });
  it('pans a rect hidden below the visible area up into it', () => {
    const r = { x: 10, y: 38, w: 4, h: 4 }; // screen y 380..420, usable ends at 400
    const nv = revealRect(v, r, usable, 20);
    expect(nv.scale).toBe(10);
    const b = screenBounds(nv, r);
    expect(b.y + b.h + 20).toBeLessThanOrEqual(400 + 1e-9);
    expect(b.x).toBe(100);
  });
  it('zooms out (never in) when the rect does not fit', () => {
    const r = { x: 0, y: 0, w: 60, h: 10 }; // 600px wide
    const nv = revealRect(v, r, usable, 20);
    expect(nv.scale).toBeLessThan(10);
    const b = screenBounds(nv, r);
    expect(b.x - 20).toBeGreaterThanOrEqual(-1e-9);
    expect(b.x + b.w + 20).toBeLessThanOrEqual(400 + 1e-9);
  });
  it('works with a rotated view and an offset usable area', () => {
    const rv: View = { scale: 10, ox: 300, oy: 0, rot: Math.PI / 2 };
    const area = { x: 0, y: 0, w: 300, h: 200 };
    const r = { x: 30, y: 5, w: 4, h: 4 };
    const nv = revealRect(rv, r, area, 10);
    const b = screenBounds(nv, r);
    expect(b.y + b.h + 10).toBeLessThanOrEqual(200 + 1e-9);
  });
});

describe('fitRectInto', () => {
  it('centers the rect in the usable area and caps the zoom', () => {
    const r = { x: 20, y: 20, w: 4, h: 4 };
    const nv = fitRectInto(r, { x: 0, y: 0, w: 400, h: 300 }, 0, 20, 18);
    expect(nv.scale).toBe(18);
    const c = worldToScreen(nv, 22, 22);
    expect(c.x).toBeCloseTo(200);
    expect(c.y).toBeCloseTo(150);
  });
  it('zooms out to fit a big group', () => {
    const nv = fitRectInto({ x: 0, y: 0, w: 100, h: 50 }, { x: 0, y: 0, w: 400, h: 400 }, 0, 20, 18);
    expect(nv.scale).toBeCloseTo(3.6);
  });
});
