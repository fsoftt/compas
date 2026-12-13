import type { Pt, Rect } from './geometry';
import { selectionHandles } from './hit';
import type { DrillSet, Performer } from './model';
import { worldToScreen, type View } from './viewport';

/** World size of a dot: ~0.75 step across. */
export const DOT_RADIUS = 0.375;
export const MIN_DOT_PX = 5;
/** Labels are hidden below this zoom (px per step). */
export const LABEL_MIN_SCALE = 6;

export interface ScenePalette {
  accent: string;
  text: string;
  bg: string;
}

export interface SceneInput {
  performers: Performer[];
  set: DrillSet;
  prevSet?: DrillSet;
  selection: ReadonlySet<string>;
  /** Positions that override the set's while dragging (live preview). */
  override?: Record<string, Pt> | null;
  showGhost: boolean;
  showPaths: boolean;
  selBox: Rect | null;
  /** Screen-space marquee rectangle. */
  marquee: Rect | null;
  /** Shape tool preview: target points and control handles (world space). */
  shape?: { points: Pt[]; controls: Pt[]; closed?: boolean } | null;
}

export const dotRadiusPx = (view: View) => Math.max(MIN_DOT_PX, DOT_RADIUS * view.scale);

export function drawScene(
  ctx: CanvasRenderingContext2D,
  view: View,
  dpr: number,
  pal: ScenePalette,
  inp: SceneInput,
) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const rpx = dotRadiusPx(view);
  const S = (p: Pt) => worldToScreen(view, p.x, p.y);
  const pos = (id: string): Pt | undefined => inp.override?.[id] ?? inp.set.positions[id];

  // faint paths and ghosts of the previous set
  if (inp.prevSet && (inp.showGhost || inp.showPaths)) {
    for (const pf of inp.performers) {
      const a = inp.prevSet.positions[pf.id];
      const b = pos(pf.id);
      if (!a || !b) continue;
      const sa = S(a);
      if (inp.showPaths && (a.x !== b.x || a.y !== b.y)) {
        const sb = S(b);
        ctx.strokeStyle = pf.color;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(sb.x, sb.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (inp.showGhost) {
        ctx.globalAlpha = 0.4;
        ctx.strokeStyle = pf.color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sa.x, sa.y, rpx * 0.9, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  // dots
  const showLabels = view.scale >= LABEL_MIN_SCALE;
  ctx.font = `600 ${Math.min(14, Math.max(10, view.scale * 0.9))}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const pf of inp.performers) {
    const p = pos(pf.id);
    if (!p) continue;
    const s = S(p);
    if (s.x < -40 || s.y < -40) continue;
    const sel = inp.selection.has(pf.id);
    if (sel) {
      ctx.fillStyle = pal.accent;
      ctx.beginPath();
      ctx.arc(s.x, s.y, rpx + 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = pf.color;
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(s.x, s.y, rpx, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (showLabels) {
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.strokeText(pf.label, s.x, s.y + rpx + 2);
      ctx.fillStyle = '#fff';
      ctx.fillText(pf.label, s.x, s.y + rpx + 2);
    }
  }

  // shape preview
  if (inp.shape) {
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    for (const w of inp.shape.points) {
      const s = S(w);
      ctx.beginPath();
      ctx.arc(s.x, s.y, rpx + 1, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    if (inp.shape.controls.length > 1) {
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      inp.shape.controls.forEach((c, i) => {
        const s = S(c);
        if (i) ctx.lineTo(s.x, s.y);
        else ctx.moveTo(s.x, s.y);
      });
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    for (const c of inp.shape.controls) {
      const s = S(c);
      ctx.fillStyle = pal.accent;
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  // selection box with handles
  if (inp.selBox) {
    const r = inp.selBox;
    const pad = 6 / view.scale;
    const corners = [
      { x: r.x - pad, y: r.y - pad },
      { x: r.x + r.w + pad, y: r.y - pad },
      { x: r.x + r.w + pad, y: r.y + r.h + pad },
      { x: r.x - pad, y: r.y + r.h + pad },
    ].map(S);
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    corners.forEach((c, i) => (i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
    const h = selectionHandles(r, view);
    const top = S({ x: r.x + r.w / 2, y: r.y });
    const rot = S(h.rotate);
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(rot.x, rot.y);
    ctx.stroke();
    for (const [pt, kind] of [
      [rot, 'rot'],
      [S(h.scale), 'scale'],
    ] as const) {
      ctx.fillStyle = pal.accent;
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (kind === 'rot') ctx.arc(pt.x, pt.y, 12, 0, Math.PI * 2);
      else ctx.rect(pt.x - 11, pt.y - 11, 22, 22);
      ctx.fill();
      ctx.stroke();
    }
  }

  // marquee
  if (inp.marquee) {
    const m = inp.marquee;
    ctx.fillStyle = pal.accent;
    ctx.globalAlpha = 0.18;
    ctx.fillRect(m.x, m.y, m.w, m.h);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(m.x, m.y, m.w, m.h);
    ctx.setLineDash([]);
  }
}
