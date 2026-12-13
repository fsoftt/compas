import type { Pt, Rect } from './geometry';
import { venueSize, type Venue } from './model';

/** screen = (ox, oy) + scale * R(rot) * world. rot is 0 or +PI/2 (view rotated a quarter turn). */
export interface View {
  scale: number; // px per step (css px)
  ox: number; // css px offset
  oy: number;
  rot: number; // radians
}

export type RotateMode = 'auto' | 'always' | 'never';
export const QUARTER = Math.PI / 2;

export const clampScale = (s: number, min: number, max: number) => Math.min(max, Math.max(min, s));

export function worldToScreen(v: View, x: number, y: number): Pt {
  const c = Math.round(Math.cos(v.rot) * 1e12) / 1e12;
  const s = Math.round(Math.sin(v.rot) * 1e12) / 1e12;
  return { x: v.ox + v.scale * (x * c - y * s), y: v.oy + v.scale * (x * s + y * c) };
}

export function screenToWorld(v: View, sx: number, sy: number): Pt {
  const c = Math.round(Math.cos(v.rot) * 1e12) / 1e12;
  const s = Math.round(Math.sin(v.rot) * 1e12) / 1e12;
  const dx = (sx - v.ox) / v.scale;
  const dy = (sy - v.oy) / v.scale;
  return { x: dx * c + dy * s, y: -dx * s + dy * c };
}

/** Zoom keeping the world point under (cx, cy) fixed. */
export function zoomAt(v: View, factor: number, cx: number, cy: number, min: number, max: number): View {
  const scale = clampScale(v.scale * factor, min, max);
  const k = scale / v.scale;
  return { ...v, scale, ox: cx - (cx - v.ox) * k, oy: cy - (cy - v.oy) * k };
}

/** View that fits a world rect into a cw x ch canvas, optionally rotated a quarter turn. */
export function fitRegion(r: Rect, cw: number, ch: number, rot = 0, pad = 24): View {
  const turned = Math.abs(Math.sin(rot)) > 0.5;
  const ew = turned ? r.h : r.w;
  const eh = turned ? r.w : r.h;
  const scale = Math.max(0.01, Math.min((cw - pad * 2) / ew, (ch - pad * 2) / eh));
  const v: View = { scale, ox: 0, oy: 0, rot };
  const c = worldToScreen(v, r.x + r.w / 2, r.y + r.h / 2);
  return { ...v, ox: cw / 2 - c.x, oy: ch / 2 - c.y };
}

export function fitView(w: number, h: number, cw: number, ch: number, pad = 24, rot = 0): View {
  return fitRegion({ x: 0, y: 0, w, h }, cw, ch, rot, pad);
}

/** Region shown by default: the whole venue, or a block-sized window in the middle of a long street. */
export function defaultRegion(venue: Venue): Rect {
  const { w, h } = venueSize(venue);
  if (venue.type === 'street') {
    const win = Math.min(w, 80);
    return { x: (w - win) / 2, y: 0, w: win, h };
  }
  return { x: 0, y: 0, w, h };
}

/** Rotate when asked to, or (auto) when the screen is portrait and the venue is wider than tall. */
export function shouldRotate(mode: RotateMode, venue: Venue, cw: number, ch: number): boolean {
  if (mode === 'never') return false;
  if (mode === 'always') return true;
  const { w, h } = venueSize(venue);
  return ch > cw && w > h;
}

export const rotFor = (rotate: boolean) => (rotate ? QUARTER : 0);

/** Screen-space bounds of a world rect (rotation-aware). */
export function screenBounds(v: View, r: Rect): Rect {
  const cs = [
    worldToScreen(v, r.x, r.y),
    worldToScreen(v, r.x + r.w, r.y),
    worldToScreen(v, r.x + r.w, r.y + r.h),
    worldToScreen(v, r.x, r.y + r.h),
  ];
  const x0 = Math.min(...cs.map((c) => c.x));
  const y0 = Math.min(...cs.map((c) => c.y));
  return { x: x0, y: y0, w: Math.max(...cs.map((c) => c.x)) - x0, h: Math.max(...cs.map((c) => c.y)) - y0 };
}

/**
 * Smallest view change that puts a world rect (plus `pad` css px around it) inside the `usable` screen rect:
 * pans when it fits, zooms out (never in) when it is too big. Returns the same view object when nothing changes.
 */
export function revealRect(v: View, r: Rect, usable: Rect, pad: number): View {
  let nv = v;
  let b = screenBounds(nv, r);
  const k = Math.min((usable.w - 2 * pad) / Math.max(1e-6, b.w), (usable.h - 2 * pad) / Math.max(1e-6, b.h));
  if (k < 1) {
    nv = zoomAt(nv, k, b.x + b.w / 2, b.y + b.h / 2, 0, Infinity);
    b = screenBounds(nv, r);
  }
  let dx = 0;
  let dy = 0;
  if (b.x - pad < usable.x) dx = usable.x - (b.x - pad);
  else if (b.x + b.w + pad > usable.x + usable.w) dx = usable.x + usable.w - (b.x + b.w + pad);
  if (b.y - pad < usable.y) dy = usable.y - (b.y - pad);
  else if (b.y + b.h + pad > usable.y + usable.h) dy = usable.y + usable.h - (b.y + b.h + pad);
  if (nv === v && dx === 0 && dy === 0) return v;
  return { ...nv, ox: nv.ox + dx, oy: nv.oy + dy };
}

/** View that centers a world rect in the `usable` screen rect, as large as `maxScale` allows. */
export function fitRectInto(r: Rect, usable: Rect, rot: number, pad: number, maxScale: number): View {
  const f = fitRegion(r, usable.w, usable.h, rot, pad);
  const scale = Math.min(f.scale, maxScale);
  const v: View = { scale, ox: 0, oy: 0, rot };
  const c = worldToScreen(v, r.x + r.w / 2, r.y + r.h / 2);
  return { ...v, ox: usable.x + usable.w / 2 - c.x, oy: usable.y + usable.h / 2 - c.y };
}
