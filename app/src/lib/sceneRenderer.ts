import type { Pt, Rect } from './geometry';
import { selectionHandles } from './hit';
import { followCtrl, stepInfo, type StepLevel } from './animation';
import type { DrillSet, Easing, Performer, SetPosition } from './model';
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
  /** Project easing: step size is judged at the peak stride when easing is on. */
  easing?: Easing;
  showGhost: boolean;
  showPaths: boolean;
  selBox: Rect | null;
  /** Draw the rotate and scale handles of the selection box (hidden while curve handles are in use). */
  transformHandles?: boolean;
  /** Screen-space marquee rectangle. */
  marquee: Rect | null;
  /** Playback / scrubbing: dots are drawn at `override` (the animated positions) and paths still lead to the set. */
  anim?: boolean;
  /** Live control points while dragging a curve handle. */
  ctrlOverride?: Record<string, Pt> | null;
  /** Recent positions per performer, oldest first (trails). */
  trails?: Record<string, Pt[]> | null;
  /** Draggable control handles of curved paths into the current set (edit mode). */
  ctrlHandles?: { id: string; pt: Pt }[];
  /** Red rings around dots that are too close (world space); drawn over the dots. */
  rings?: Pt[];
  /** Attention pulse where a problem was jumped to: `k` runs 0..1 over its life. */
  pulse?: { x: number; y: number; k: number } | null;
  /** A suggested bow for a path, drawn on top while it is previewed. */
  fixPreview?: { a: Pt; b: Pt; ctrl: Pt } | null;
  /** Shape tool preview: target points and control handles (world space). */
  shape?: { points: Pt[]; controls: Pt[]; closed?: boolean } | null;
}

/** Path colours by step size: within 8 to 5, faster than that, over the maximum. */
export const LEVEL_COLOR: Record<StepLevel, string> = {
  still: '#9a98b4',
  ok: '#3ddc84',
  fast: '#ffb020',
  over: '#ff4d4d',
};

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
  /** Control point of a curved path into this set, following a dot that is being dragged (live preview). */
  const liveCtrl = (id: string, stored: Pt): Pt => {
    const o = inp.ctrlOverride?.[id];
    if (o) return o;
    const drag = inp.anim ? undefined : inp.override?.[id];
    const a = inp.prevSet?.positions[id];
    const base = inp.set.positions[id];
    return drag && a && base ? followCtrl(stored, a, base, a, drag) : stored;
  };

  // paths into this set (coloured by step size) and ghosts of the previous set
  if (inp.prevSet && (inp.showGhost || inp.showPaths)) {
    for (const pf of inp.performers) {
      const a = inp.prevSet.positions[pf.id];
      const base = inp.set.positions[pf.id];
      if (!a || !base) continue;
      const drag = inp.anim ? undefined : inp.override?.[pf.id];
      const ctrlO = inp.ctrlOverride?.[pf.id];
      const b: SetPosition = {
        x: drag?.x ?? base.x,
        y: drag?.y ?? base.y,
        path: ctrlO ? 'curve' : base.path,
        ctrl: base.path === 'curve' && base.ctrl ? liveCtrl(pf.id, base.ctrl) : ctrlO,
      };
      const sa = S(a);
      const curved = b.path === 'curve' && b.ctrl;
      if (inp.showPaths && (a.x !== b.x || a.y !== b.y || curved)) {
        const sb = S(b);
        const info = stepInfo(a, b, inp.set.counts, undefined, inp.easing);
        const strong = inp.selection.has(pf.id) || info.level === 'over';
        const trace = () => {
          ctx.beginPath();
          ctx.moveTo(sa.x, sa.y);
          if (curved) {
            const c = S(b.ctrl!);
            ctx.quadraticCurveTo(c.x, c.y, sb.x, sb.y);
          } else ctx.lineTo(sb.x, sb.y);
        };
        ctx.globalAlpha = strong ? 0.9 : 0.6;
        ctx.strokeStyle = 'rgba(0,0,0,0.55)';
        ctx.lineWidth = strong ? 4.2 : 3.2;
        trace();
        ctx.stroke();
        ctx.strokeStyle = LEVEL_COLOR[info.level];
        ctx.lineWidth = strong ? 2.4 : 1.6;
        if (info.level !== 'over') ctx.setLineDash([5, 4]);
        trace();
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (inp.showGhost && !inp.anim) {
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

  // trails: one path per colour (sections share colours), so a big band costs a few strokes
  if (inp.trails) {
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.55;
    const byColor = new Map<string, Pt[][]>();
    for (const pf of inp.performers) {
      const tr = inp.trails[pf.id];
      if (!tr || tr.length < 2) continue;
      const g = byColor.get(pf.color);
      if (g) g.push(tr);
      else byColor.set(pf.color, [tr]);
    }
    for (const [color, group] of byColor) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (const tr of group) {
        for (let i = 0; i < tr.length; i++) {
          const s = S(tr[i]);
          if (i) ctx.lineTo(s.x, s.y);
          else ctx.moveTo(s.x, s.y);
        }
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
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

  // collisions: a red ring around every dot that is too close to another
  if (inp.rings?.length) {
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    for (const w of inp.rings) {
      const s = S(w);
      ctx.beginPath();
      ctx.arc(s.x, s.y, rpx + 4, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#e5173a';
    for (const w of inp.rings) {
      const s = S(w);
      ctx.beginPath();
      ctx.arc(s.x, s.y, rpx + 4, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  if (inp.pulse) {
    const s = S(inp.pulse);
    const k = inp.pulse.k;
    ctx.strokeStyle = '#e5173a';
    ctx.lineWidth = 4;
    ctx.globalAlpha = Math.max(0, 1 - k * 0.8);
    ctx.beginPath();
    ctx.arc(s.x, s.y, rpx * 2 + (Math.sin(k * 14) * 0.5 + 0.5) * 12 + k * 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (inp.fixPreview) {
    const { a, b, ctrl } = inp.fixPreview;
    const sa = S(a);
    const sb = S(b);
    const c = S(ctrl);
    ctx.setLineDash([8, 5]);
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.beginPath();
    ctx.moveTo(sa.x, sa.y);
    ctx.quadraticCurveTo(c.x, c.y, sb.x, sb.y);
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#3ddc84';
    ctx.stroke();
    ctx.setLineDash([]);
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

  // control handles of curved paths
  if (inp.ctrlHandles?.length && inp.prevSet) {
    for (const h of inp.ctrlHandles) {
      const a = inp.prevSet.positions[h.id];
      const b = pos(h.id);
      const c = S(liveCtrl(h.id, h.pt));
      if (a && b) {
        ctx.strokeStyle = pal.accent;
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        const sa = S(a);
        const sb = S(b);
        ctx.beginPath();
        ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(c.x, c.y);
        ctx.lineTo(sb.x, sb.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = pal.accent;
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(c.x, c.y - 14);
      ctx.lineTo(c.x + 14, c.y);
      ctx.lineTo(c.x, c.y + 14);
      ctx.lineTo(c.x - 14, c.y);
      ctx.closePath();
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
    if (inp.transformHandles === false) {
      // dashed box only
    } else {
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
