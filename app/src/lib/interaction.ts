import type { EditorStore } from './editorState.svelte';
import { bounds, center, dist, normRect, rotatePoints, scalePoints, type Pt, type Rect } from './geometry';
import { hitHandle, hitTest, idsInScreenRect, selectionHandles } from './hit';
import { moveControl, controlPoints, type ShapeState } from './shapeTool';
import { clampPoint, snapDelta, snapPoint } from './snap';
import { venueSize } from './model';
import { dotRadiusPx } from './sceneRenderer';
import { screenToWorld, worldToScreen, zoomAt, type View } from './viewport';

export type Tool = 'pan' | 'select';

export interface Host {
  el: HTMLElement;
  store: EditorStore;
  getView(): View;
  setView(v: View): void;
  limits(): { min: number; max: number };
  tool(): Tool;
  getShape(): ShapeState | null;
  setShape(s: ShapeState): void;
  /** False while playing or between sets: the canvas is read only (pan and zoom still work). */
  editable(): boolean;
  playing(): boolean;
  pause(): void;
  /** Control handles of curved paths into the current set. */
  ctrlHandles(): { id: string; pt: Pt }[];
  /** False while the Camino sheet is open: its curve diamonds would sit on the rotate and scale handles. */
  transformHandles?(): boolean;
  /** Ask for a redraw (requestAnimationFrame, only when dirty). */
  invalidate(): void;
}

type Mode = 'none' | 'pan' | 'pinch' | 'marquee' | 'dot' | 'rotate' | 'scale' | 'shape' | 'ctrl';

const TAP_PX = 6;
const LONG_PRESS_MS = 450;
export const HANDLE_HIT_PX = 24; // 48 px touch target

/** Pointer, wheel and keyboard-modifier gestures of the editor canvas. Math goes through the (maybe rotated) view. */
export class Interaction {
  /** Live positions while dragging / transforming (not yet committed). */
  override: Record<string, Pt> | null = null;
  /** Marquee in screen css px. */
  marquee: Rect | null = null;
  /** Live control point while dragging a curve handle. */
  ctrlOverride: Record<string, Pt> | null = null;
  spaceDown = false;
  /** Space was used to pan during this key press (so releasing it must not toggle playback). */
  spacePanned = false;

  private pts = new Map<number, Pt>();
  private mode: Mode = 'none';
  private start: Pt = { x: 0, y: 0 }; // screen
  private startWorld: Pt = { x: 0, y: 0 };
  private moved = false;
  private press: ReturnType<typeof setTimeout> | undefined;
  private lastDist = 0;
  private lastMid: Pt = { x: 0, y: 0 };
  private ids: string[] = [];
  private origin: Record<string, Pt> = {};
  private primary = '';
  private pivot: Pt = { x: 0, y: 0 };
  private handleIdx = -1;
  private mods = false;
  private dragging = false;
  private ro = false;
  private ctrlId = '';

  constructor(private h: Host) {}

  attach(): () => void {
    const el = this.h.el;
    const o = { passive: false } as const;
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.cancel);
    el.addEventListener('wheel', this.wheel, o);
    el.addEventListener('contextmenu', this.noMenu);
    return () => {
      el.removeEventListener('pointerdown', this.down);
      el.removeEventListener('pointermove', this.move);
      el.removeEventListener('pointerup', this.up);
      el.removeEventListener('pointercancel', this.cancel);
      el.removeEventListener('wheel', this.wheel);
      el.removeEventListener('contextmenu', this.noMenu);
      clearTimeout(this.press);
    };
  }

  private noMenu = (e: Event) => e.preventDefault();

  private local(e: PointerEvent | WheelEvent): Pt {
    const r = this.h.el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  private world(p: Pt): Pt {
    return screenToWorld(this.h.getView(), p.x, p.y);
  }
  private venue() {
    return venueSize(this.h.store.project.venue);
  }

  private reset() {
    clearTimeout(this.press);
    this.mode = 'none';
    this.override = null;
    this.ctrlOverride = null;
    this.marquee = null;
    this.dragging = false;
    this.h.invalidate();
  }

  /** Abort the current one-pointer operation without committing. */
  private abort() {
    this.reset();
  }

  private selectionHandlePts(): Pt[] {
    const { store } = this.h;
    if (store.selection.length < 2 || this.h.transformHandles?.() === false) return [];
    const b = store.selectionBounds();
    if (!b) return [];
    const hs = selectionHandles(b, this.h.getView());
    return [hs.rotate, hs.scale];
  }

  private down = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button > 1) return;
    this.h.el.setPointerCapture(e.pointerId);
    const p = this.local(e);
    this.pts.set(e.pointerId, p);
    if (this.pts.size === 2) {
      this.abort();
      this.mode = 'pinch';
      const [a, b] = [...this.pts.values()];
      this.lastDist = dist(a, b);
      this.lastMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      return;
    }
    if (this.pts.size > 2) return;

    const { store } = this.h;
    const view = this.h.getView();
    this.start = p;
    this.startWorld = this.world(p);
    this.moved = false;
    this.dragging = false;
    this.mods = e.shiftKey || e.ctrlKey || e.metaKey;
    const touch = e.pointerType !== 'mouse';
    const pos = store.positions();

    this.ro = !this.h.editable();
    if (this.ro && this.h.playing()) this.h.pause(); // a tap on the canvas pauses the show
    if (e.button === 1 || this.spaceDown || this.ro) {
      if (this.spaceDown) this.spacePanned = true;
      this.mode = 'pan';
      return;
    }
    const curves = this.h.ctrlHandles();
    if (curves.length) {
      const i = hitHandle(
        curves.map((c) => c.pt),
        view,
        p.x,
        p.y,
        HANDLE_HIT_PX,
      );
      if (i >= 0) {
        this.mode = 'ctrl';
        this.ctrlId = curves[i].id;
        return;
      }
    }
    const shape = this.h.getShape();
    if (shape) {
      const i = hitHandle(controlPoints(shape), view, p.x, p.y, HANDLE_HIT_PX);
      if (i >= 0) {
        this.mode = 'shape';
        this.handleIdx = i;
        return;
      }
    }
    const hs = this.selectionHandlePts();
    let hi = hs.length ? hitHandle(hs, view, p.x, p.y, HANDLE_HIT_PX) : -1;
    const rpx = dotRadiusPx(view);
    if (hi >= 0) {
      // a dot right under the pointer beats a handle that is farther away (and always with shift/ctrl),
      // otherwise handles swallow taps on the dots of a small selection
      const under = hitTest(pos, view, p.x, p.y, rpx + 4);
      if (under) {
        const d = worldToScreen(view, pos[under].x, pos[under].y);
        const h = worldToScreen(view, hs[hi].x, hs[hi].y);
        if (this.mods || Math.hypot(d.x - p.x, d.y - p.y) <= Math.hypot(h.x - p.x, h.y - p.y)) hi = -1;
      }
    }
    if (hi >= 0) {
      this.mode = hi === 0 ? 'rotate' : 'scale';
      this.ids = [...store.selection];
      this.origin = {};
      for (const id of this.ids) this.origin[id] = { ...pos[id] };
      this.pivot = center(bounds(this.ids.map((id) => pos[id]))!);
      return;
    }
    const id = hitTest(pos, view, p.x, p.y, Math.max(rpx + 4, touch ? 24 : 12));
    if (id) {
      if (this.mods) store.toggle(id);
      else if (!store.selection.includes(id)) store.select([id]);
      this.primary = id;
      this.ids = store.selection.includes(id) ? [...store.selection] : [];
      this.origin = {};
      for (const i of this.ids) this.origin[i] = { ...pos[i] };
      this.mode = this.ids.length ? 'dot' : 'none';
      return;
    }
    if (this.h.tool() === 'select' || this.mods) {
      this.mode = 'marquee';
      this.marquee = { x: p.x, y: p.y, w: 0, h: 0 };
    } else {
      this.mode = 'pan';
      if (touch) {
        this.press = setTimeout(() => {
          if (this.mode === 'pan' && !this.moved && this.pts.size === 1) {
            this.mode = 'marquee';
            this.marquee = { x: this.start.x, y: this.start.y, w: 0, h: 0 };
            navigator.vibrate?.(15);
            this.h.invalidate();
          }
        }, LONG_PRESS_MS);
      }
    }
  };

  private move = (e: PointerEvent) => {
    if (!this.pts.has(e.pointerId)) return;
    const prev = this.pts.get(e.pointerId)!;
    const p = this.local(e);
    this.pts.set(e.pointerId, p);
    const view = this.h.getView();
    const { store } = this.h;

    if (this.mode === 'pinch' && this.pts.size === 2) {
      const [a, b] = [...this.pts.values()];
      const d = dist(a, b);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const { min, max } = this.h.limits();
      let nv = { ...view, ox: view.ox + mid.x - this.lastMid.x, oy: view.oy + mid.y - this.lastMid.y };
      if (this.lastDist > 0) nv = zoomAt(nv, d / this.lastDist, mid.x, mid.y, min, max);
      this.lastDist = d;
      this.lastMid = mid;
      this.h.setView(nv);
      return;
    }
    if (this.pts.size !== 1) return;
    const total = dist(p, this.start);
    if (total > TAP_PX) {
      this.moved = true;
      clearTimeout(this.press);
    }

    switch (this.mode) {
      case 'pan':
        this.h.setView({ ...view, ox: view.ox + p.x - prev.x, oy: view.oy + p.y - prev.y });
        break;
      case 'marquee':
        this.marquee = normRect(this.start, p);
        this.h.invalidate();
        break;
      case 'dot': {
        if (!this.dragging && total <= (e.pointerType === 'mouse' ? 4 : 8)) break;
        this.dragging = true;
        const w = this.world(p);
        const anchor = this.origin[this.primary];
        const d = snapDelta(
          anchor,
          w.x - this.startWorld.x,
          w.y - this.startWorld.y,
          store.project.settings.snap,
        );
        const { w: vw, h: vh } = this.venue();
        const o: Record<string, Pt> = {};
        for (const id of this.ids) {
          const s = this.origin[id];
          o[id] = clampPoint({ x: s.x + d.x, y: s.y + d.y }, vw, vh);
        }
        this.override = o;
        this.h.invalidate();
        break;
      }
      case 'rotate': {
        const w = this.world(p);
        const a =
          Math.atan2(w.y - this.pivot.y, w.x - this.pivot.x) -
          Math.atan2(this.startWorld.y - this.pivot.y, this.startWorld.x - this.pivot.x);
        const moved = rotatePoints(
          this.ids.map((id) => this.origin[id]),
          this.pivot,
          a,
        );
        this.setOverride(moved);
        break;
      }
      case 'scale': {
        const w = this.world(p);
        const k = Math.max(0.05, dist(w, this.pivot) / Math.max(1e-6, dist(this.startWorld, this.pivot)));
        this.setOverride(
          scalePoints(
            this.ids.map((id) => this.origin[id]),
            this.pivot,
            k,
          ),
        );
        break;
      }
      case 'ctrl': {
        const { w: vw, h: vh } = this.venue();
        const q = clampPoint(snapPoint(this.world(p), store.project.settings.snap), vw, vh);
        this.ctrlOverride = { [this.ctrlId]: q };
        this.h.invalidate();
        break;
      }
      case 'shape': {
        const shape = this.h.getShape();
        if (shape) {
          const q = snapPoint(this.world(p), store.project.settings.snap);
          this.h.setShape(moveControl(shape, this.handleIdx, q));
        }
        break;
      }
    }
  };

  private setOverride(pts: Pt[]) {
    const { w, h } = this.venue();
    const o: Record<string, Pt> = {};
    this.ids.forEach((id, i) => (o[id] = clampPoint(pts[i], w, h)));
    this.override = o;
    this.dragging = true;
    this.h.invalidate();
  }

  private up = (e: PointerEvent) => {
    const had = this.pts.has(e.pointerId);
    this.pts.delete(e.pointerId);
    if (!had) return;
    if (this.mode === 'pinch') {
      if (this.pts.size === 0) this.mode = 'none';
      this.lastDist = 0;
      return;
    }
    const { store } = this.h;
    clearTimeout(this.press);
    switch (this.mode) {
      case 'dot':
        if (this.dragging && this.override) store.moveTo(this.override, 'move');
        else if (!this.mods && !this.moved) store.select([this.primary]);
        break;
      case 'rotate':
      case 'scale':
        if (this.override) store.moveTo(this.override, this.mode);
        break;
      case 'ctrl':
        if (this.ctrlOverride) store.setCtrl(this.ctrlOverride);
        break;
      case 'marquee': {
        const r = this.marquee;
        if (r && (r.w > TAP_PX || r.h > TAP_PX)) {
          const hit = idsInScreenRect(store.positions(), this.h.getView(), r);
          store.select(this.mods ? [...new Set([...store.selection, ...hit])] : hit);
        } else if (!this.mods) store.select([]);
        break;
      }
      case 'pan':
        if (!this.moved && !this.mods && !this.ro) store.select([]);
        break;
    }
    this.reset();
  };

  private cancel = (e: PointerEvent) => {
    this.pts.delete(e.pointerId);
    this.abort();
  };

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    const view = this.h.getView();
    if (e.shiftKey) {
      this.h.setView({ ...view, ox: view.ox - e.deltaY, oy: view.oy });
      return;
    }
    const { min, max } = this.h.limits();
    const p = this.local(e);
    this.h.setView(zoomAt(view, Math.exp(-e.deltaY * 0.0015), p.x, p.y, min, max));
  };

  /** Screen-space direction -> world delta (keyboard nudges follow what the user sees). */
  screenDir(dx: number, dy: number): Pt {
    const v = this.h.getView();
    const a = screenToWorld(v, v.ox, v.oy);
    const b = screenToWorld(v, v.ox + dx, v.oy + dy);
    const r = (n: number) => Math.round(n * 1e9) / 1e9;
    return { x: r((b.x - a.x) * v.scale), y: r((b.y - a.y) * v.scale) };
  }
}
