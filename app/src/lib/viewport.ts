export interface View {
  scale: number; // px per step (css px)
  ox: number; // css px offset
  oy: number;
}

export const clampScale = (s: number, min: number, max: number) => Math.min(max, Math.max(min, s));

/** Zoom keeping the world point under (cx, cy) fixed. */
export function zoomAt(v: View, factor: number, cx: number, cy: number, min: number, max: number): View {
  const scale = clampScale(v.scale * factor, min, max);
  const k = scale / v.scale;
  return { scale, ox: cx - (cx - v.ox) * k, oy: cy - (cy - v.oy) * k };
}

export function fitView(w: number, h: number, cw: number, ch: number, pad = 24): View {
  const scale = Math.max(0.01, Math.min((cw - pad * 2) / w, (ch - pad * 2) / h));
  return { scale, ox: (cw - w * scale) / 2, oy: (ch - h * scale) / 2 };
}

/** Attach pan (drag), wheel zoom and pinch zoom to a canvas. Returns a cleanup fn. */
export function attachPanZoom(
  el: HTMLElement,
  get: () => View,
  set: (v: View) => void,
  limits: () => { min: number; max: number },
): () => void {
  const pts = new Map<number, { x: number; y: number }>();
  let lastDist = 0;
  let lastMid = { x: 0, y: 0 };

  const local = (e: PointerEvent | WheelEvent) => {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const down = (e: PointerEvent) => {
    el.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, local(e));
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      lastDist = Math.hypot(a.x - b.x, a.y - b.y);
      lastMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
  };
  const move = (e: PointerEvent) => {
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId)!;
    const cur = local(e);
    pts.set(e.pointerId, cur);
    const v = get();
    if (pts.size === 1) {
      set({ ...v, ox: v.ox + cur.x - prev.x, oy: v.oy + cur.y - prev.y });
    } else if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const { min, max } = limits();
      let nv = { ...v, ox: v.ox + mid.x - lastMid.x, oy: v.oy + mid.y - lastMid.y };
      if (lastDist > 0) nv = zoomAt(nv, dist / lastDist, mid.x, mid.y, min, max);
      lastDist = dist;
      lastMid = mid;
      set(nv);
    }
  };
  const up = (e: PointerEvent) => {
    pts.delete(e.pointerId);
    lastDist = 0;
    if (pts.size === 1) pts.forEach((p, id) => pts.set(id, p));
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const { min, max } = limits();
    const p = local(e);
    set(zoomAt(get(), Math.exp(-e.deltaY * 0.0015), p.x, p.y, min, max));
  };

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', wheel, { passive: false });
  return () => {
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    el.removeEventListener('wheel', wheel);
  };
}
