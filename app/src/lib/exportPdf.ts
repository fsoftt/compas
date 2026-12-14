import {
  PDFDocument,
  StandardFonts,
  clip,
  degrees,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';
import { quad } from './animation';
import { translate, type Lang } from './i18n';
import type { Pt, Rect } from './geometry';
import type { Project } from './model';
import { buildSheets, measureLabels, performerSubtitle, rowText, type SheetScope } from './sheets';
import { drawWindow, DOT_R, INK, venuePrims, type Prim } from './venueDraw';

/*
 * PDF writer (pdf-lib). Text uses the standard Helvetica fonts: their WinAnsi encoding covers every Spanish
 * letter (accents, ñ, ü, ¿, ¡), so no font file has to be embedded and the bundle stays small. Characters
 * outside WinAnsi (emoji, symbols) are replaced by "?".
 */

export type PageSize = 'letter' | 'a4';
export const PAGE_SIZES: Record<PageSize, [number, number]> = { letter: [612, 792], a4: [595.28, 841.89] };

export interface PdfOptions {
  pageSize: PageSize;
  lang: Lang;
  /** Overview only: draw the path from the previous set. */
  paths?: boolean;
}
export type Progress = (done: number, total: number) => void;
export class Cancelled extends Error {
  constructor() {
    super('cancelled');
  }
}

const hex = (c: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  const n = m ? parseInt(m[1], 16) : 0x888888;
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};
const lum = (c: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  const n = m ? parseInt(m[1], 16) : 0x888888;
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
};

class Ctx {
  constructor(
    readonly doc: PDFDocument,
    readonly font: PDFFont,
    readonly bold: PDFFont,
    readonly size: [number, number],
    readonly t: (k: string, p?: Record<string, string | number>) => string,
  ) {}
  private ok = new Map<string, string>();
  /**
   * Text the font can encode. Characters outside WinAnsi (emoji, symbols) are dropped, not shown as "?"; a
   * text made only of such characters becomes a single "?" so the cell is never blank.
   */
  safe(s: string, f: PDFFont = this.font): string {
    let out = '';
    for (const ch of s.normalize('NFC')) {
      const key = (f === this.bold ? 'b' : 'r') + ch;
      let r = this.ok.get(key);
      if (r === undefined) {
        try {
          f.encodeText(ch);
          r = ch;
        } catch {
          r = '';
        }
        this.ok.set(key, r);
      }
      out += r;
    }
    if (out.length === s.length) return out;
    out = out.replace(/ {2,}/g, ' ').trim();
    return out || (s.trim() ? '?' : '');
  }
  text(
    page: PDFPage,
    s: string,
    x: number,
    y: number,
    size: number,
    opts: { bold?: boolean; color?: string; maxW?: number } = {},
  ) {
    const f = opts.bold ? this.bold : this.font;
    let str = this.safe(s, f);
    if (opts.maxW)
      while (str.length > 1 && f.widthOfTextAtSize(str, size) > opts.maxW) str = str.slice(0, -2) + '…';
    page.drawText(this.safe(str, f), { x, y, size, font: f, color: hex(opts.color ?? INK) });
  }
  /** Greedy word wrap into at most `maxLines` lines. */
  wrap(s: string, size: number, maxW: number, maxLines: number, f: PDFFont = this.font): string[] {
    const words = this.safe(s, f).split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) <= maxW || !cur) cur = next;
      else {
        lines.push(cur);
        cur = w;
      }
    }
    if (cur) lines.push(cur);
    if (lines.length > maxLines) {
      lines.length = maxLines;
      lines[maxLines - 1] = lines[maxLines - 1].replace(/.?.?$/, '…');
    }
    return lines;
  }
}

/** Maps world units to a box on the page (y flipped, aspect kept, centered). */
class Frame {
  readonly k: number;
  private ox: number;
  private oy: number;
  constructor(
    readonly box: Rect,
    readonly win: Rect,
  ) {
    this.k = Math.min(box.w / win.w, box.h / win.h);
    this.ox = box.x + (box.w - win.w * this.k) / 2 - win.x * this.k;
    // page y grows up; world y grows down
    this.oy = box.y + (box.h + win.h * this.k) / 2 + win.y * this.k;
  }
  x = (wx: number) => this.ox + wx * this.k;
  y = (wy: number) => this.oy - wy * this.k;
  /** Page rectangle of the visible window. */
  get area(): Rect {
    return {
      x: this.x(this.win.x),
      y: this.y(this.win.y + this.win.h),
      w: this.win.w * this.k,
      h: this.win.h * this.k,
    };
  }
}

function drawPrims(ctx: Ctx, page: PDFPage, f: Frame, prims: Prim[]) {
  const a = f.area;
  page.pushOperators(pushGraphicsState(), rectangle(a.x, a.y, a.w, a.h), clip(), endPath());
  for (const p of prims) {
    if (p.k === 'rect') {
      page.drawRectangle({
        x: f.x(p.x),
        y: f.y(p.y + p.h),
        width: p.w * f.k,
        height: p.h * f.k,
        color: p.fill ? hex(p.fill) : undefined,
        borderColor: p.stroke ? hex(p.stroke) : undefined,
        borderWidth: p.stroke ? Math.max(0.3, (p.sw ?? 0.5) * f.k) : 0,
      });
    } else if (p.k === 'line') {
      page.drawLine({
        start: { x: f.x(p.x1), y: f.y(p.y1) },
        end: { x: f.x(p.x2), y: f.y(p.y2) },
        thickness: Math.max(0.2, p.sw * f.k),
        color: hex(p.stroke),
        dashArray: p.dash?.map((d) => d * f.k),
      });
    } else {
      const size = p.size * f.k;
      const w = ctx.font.widthOfTextAtSize(ctx.safe(p.s), size);
      page.drawText(ctx.safe(p.s), {
        x: f.x(p.x) + (p.flip ? w / 2 : -w / 2),
        y: f.y(p.y) + (p.flip ? size * 0.35 : -size * 0.35),
        size,
        font: ctx.font,
        color: hex(p.fill),
        rotate: p.flip ? degrees(180) : undefined,
      });
    }
  }
  page.pushOperators(popGraphicsState());
}

function arrow(
  page: PDFPage,
  f: Frame,
  a: Pt,
  b: Pt,
  ctrl: Pt | undefined,
  color: string,
  width: number,
  head: number,
) {
  const pts: Pt[] = [];
  if (ctrl) for (let i = 0; i <= 12; i++) pts.push(quad(a, ctrl, b, i / 12));
  else pts.push(a, b);
  for (let i = 0; i + 1 < pts.length; i++)
    page.drawLine({
      start: { x: f.x(pts[i].x), y: f.y(pts[i].y) },
      end: { x: f.x(pts[i + 1].x), y: f.y(pts[i + 1].y) },
      thickness: width,
      color: hex(color),
    });
  const p0 = pts[pts.length - 2];
  const dx = f.x(b.x) - f.x(p0.x);
  const dy = f.y(b.y) - f.y(p0.y);
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return;
  const ux = dx / len;
  const uy = dy / len;
  const tipX = f.x(b.x);
  const tipY = f.y(b.y);
  for (const s of [-1, 1])
    page.drawLine({
      start: { x: tipX, y: tipY },
      end: { x: tipX - head * (ux * 0.87 - s * uy * 0.5), y: tipY - head * (uy * 0.87 + s * ux * 0.5) },
      thickness: width,
      color: hex(color),
    });
}

function dot(page: PDFPage, f: Frame, p: Pt, r: number, fill: string, outline = INK, ow = 0.5) {
  page.drawCircle({
    x: f.x(p.x),
    y: f.y(p.y),
    size: r,
    color: hex(fill),
    borderColor: hex(outline),
    borderWidth: ow,
  });
}

async function newCtx(p: Project, o: PdfOptions): Promise<Ctx> {
  const doc = await PDFDocument.create();
  doc.setTitle(p.name);
  doc.setCreator('Compas');
  doc.setProducer('Compas');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return new Ctx(doc, font, bold, PAGE_SIZES[o.pageSize], (k, params) => translate(o.lang, k, params));
}

function footers(ctx: Ctx, p: Project) {
  const pages = ctx.doc.getPages();
  pages.forEach((pg, i) => {
    const { width } = pg.getSize();
    ctx.text(pg, ctx.t('pdf.footer', { name: p.name }), 36, 20, 7.5, { color: '#6a6a7a', maxW: width - 140 });
    const s = ctx.t('pdf.page', { n: i + 1, total: pages.length });
    ctx.text(pg, s, width - 36 - ctx.font.widthOfTextAtSize(ctx.safe(s), 7.5), 20, 7.5, { color: '#6a6a7a' });
  });
}

const check = (cancel?: () => boolean) => {
  if (cancel?.()) throw new Cancelled();
};

/** Coordinate sheets: one section of pages per performer (header, table of sets, small diagram per set). */
export async function buildSheetsPdf(
  p: Project,
  scope: SheetScope,
  o: PdfOptions,
  onProgress?: Progress,
  cancel?: () => boolean,
): Promise<Uint8Array> {
  const ctx = await newCtx(p, o);
  const sheets = buildSheets(p, scope);
  const [W, H] = ctx.size;
  const M = 36;
  const colX = { set: M, cnt: M + 80, coord: M + 132, step: M + 322, map: M + 392 };
  const mapW = W - M - colX.map;
  const rowH = 66;
  const diagrams = new Map<string, Prim[]>();
  const total = Math.max(1, sheets.length);
  let done = 0;
  const vkey = (w: Rect) => `${w.x}|${w.w}`;

  for (const sh of sheets) {
    check(cancel);
    const pf = sh.performer;
    let page: PDFPage | undefined;
    let y = 0;
    const header = (first: boolean) => {
      page = ctx.doc.addPage([W, H]);
      y = H - M;
      ctx.text(page, p.name, M, y - 12, 11, { color: '#4a4a5a', maxW: W - 2 * M });
      if (first) {
        ctx.text(page, pf.label, M, y - 40, 28, { bold: true });
        const sub = [pf.name, performerSubtitle(p, pf, ctx.t)].filter(Boolean).join(' · ');
        const lw = ctx.bold.widthOfTextAtSize(ctx.safe(pf.label, ctx.bold), 28);
        ctx.text(page, sub, M + lw + 14, y - 38, 12, { color: '#4a4a5a', maxW: W - 2 * M - lw - 14 });
        y -= 56;
      } else {
        ctx.text(page, `${pf.label} (${ctx.t('pdf.cont')})`, M, y - 30, 16, { bold: true });
        y -= 44;
      }
      page.drawRectangle({ x: M, y: y - 16, width: W - 2 * M, height: 16, color: hex('#e9e6f7') });
      const hy = y - 12;
      const col = (k: string, x: number, next: number) =>
        ctx.text(page!, ctx.t(k), x + 2, hy, 8, { bold: true, maxW: next - x - 3 });
      col('sheet.col.set', colX.set, colX.cnt);
      col('sheet.col.counts', colX.cnt, colX.coord);
      col('sheet.col.coord', colX.coord, colX.step);
      col('sheet.col.step', colX.step, colX.map);
      col('sheet.col.map', colX.map, W - M);
      y -= 18;
    };
    header(true);
    for (const r of sh.rows) {
      if (y - rowH < M + 24) header(false);
      const pg = page!;
      const tx = rowText(r, ctx.t);
      const top = y;
      pg.drawLine({
        start: { x: M, y: top - rowH },
        end: { x: W - M, y: top - rowH },
        thickness: 0.4,
        color: hex('#c9c6d8'),
      });
      ctx.text(pg, r.name, colX.set + 2, top - 14, 10, { bold: true, maxW: 76 });
      ctx.text(pg, ctx.t('sheet.measureShort', { m: r.measure }), colX.set + 2, top - 27, 8.5, { maxW: 76 });
      ctx.text(pg, tx.counts, colX.cnt + 2, top - 14, 10, { bold: true });
      if (r.hold > 0)
        ctx.text(pg, ctx.t('sheet.hold', { n: r.hold }), colX.cnt + 2, top - 27, 8, { maxW: 48 });
      const lines = [
        ...ctx.wrap(tx.x, 8.5, colX.step - colX.coord - 6, 3),
        ...ctx.wrap(tx.y, 8.5, colX.step - colX.coord - 6, 3),
      ];
      lines.slice(0, 6).forEach((l, i) => ctx.text(pg, l, colX.coord + 2, top - 13 - i * 10, 8.5));
      ctx.text(pg, tx.step, colX.step + 2, top - 14, 10, { bold: true, maxW: colX.map - colX.step - 4 });
      ctx.text(pg, tx.path, colX.step + 2, top - 27, 8.5, { maxW: colX.map - colX.step - 4 });
      // diagram: this performer highlighted, the rest faint, arrow from the previous position
      const set = p.sets[r.index];
      const prevSet = p.sets[r.index - 1];
      const pts = p.performers.map((q) => set.positions[q.id]).filter(Boolean);
      const win = drawWindow(p.venue, r.from ? [...pts, r.from] : pts);
      const frame = new Frame({ x: colX.map, y: top - rowH + 4, w: mapW, h: rowH - 8 }, win);
      const key = `${p.venue.type}|${vkey(win)}`;
      let prims = diagrams.get(key);
      if (!prims) diagrams.set(key, (prims = venuePrims(p.venue, win, true, ctx.t('venue.audienceFront'))));
      drawPrims(ctx, pg, frame, prims);
      for (const q of p.performers) {
        const pos = set.positions[q.id];
        if (pos && q.id !== pf.id) dot(pg, frame, pos, 0.9 * frame.k + 0.4, '#9a9aaa', '#9a9aaa', 0.1);
      }
      if (r.from && prevSet) {
        const ctrl = r.path === 'curve' ? set.positions[pf.id]?.ctrl : undefined;
        arrow(pg, frame, r.from, r.pos, ctrl, '#444455', 0.8, 4);
        dot(pg, frame, r.from, 1.6, '#ffffff', '#444455', 0.6);
      }
      dot(pg, frame, r.pos, Math.max(3, DOT_R * frame.k), pf.color, INK, 0.8);
      y -= rowH;
    }
    done++;
    onProgress?.(done, total);
  }
  if (sheets.length === 0) {
    const pg = ctx.doc.addPage([W, H]);
    ctx.text(pg, p.name, M, H - M - 14, 14, { bold: true });
    ctx.text(pg, ctx.t('sheet.empty'), M, H - M - 40, 11);
  }
  footers(ctx, p);
  return ctx.doc.save();
}

/** Overview: one landscape page per set with the whole venue, every dot labelled and (optionally) the moves into the set. */
export async function buildOverviewPdf(
  p: Project,
  o: PdfOptions,
  onProgress?: Progress,
  cancel?: () => boolean,
): Promise<Uint8Array> {
  const ctx = await newCtx(p, o);
  const [pw, ph] = ctx.size;
  const W = Math.max(pw, ph);
  const H = Math.min(pw, ph);
  const M = 30;
  const labels = measureLabels(p);
  const total = Math.max(1, p.sets.length);
  for (let i = 0; i < p.sets.length; i++) {
    check(cancel);
    const set = p.sets[i];
    const prev = p.sets[i - 1];
    const pg = ctx.doc.addPage([W, H]);
    ctx.text(pg, set.name, M, H - M - 12, 20, { bold: true, maxW: W * 0.5 });
    const info = [
      ctx.t('sheet.measureShort', { m: labels[i] }),
      i > 0 ? ctx.t('pdf.counts', { n: set.counts }) : ctx.t('pdf.start'),
      set.hold > 0 ? ctx.t('sheet.hold', { n: set.hold }) : '',
    ]
      .filter(Boolean)
      .join('  ·  ');
    ctx.text(pg, info, M, H - M - 30, 11, { color: '#4a4a5a', maxW: W - 2 * M });
    const rs = `${p.name}  ·  ${i + 1}/${p.sets.length}`;
    ctx.text(pg, rs, W - M - ctx.font.widthOfTextAtSize(ctx.safe(rs), 9), H - M - 12, 9, {
      color: '#4a4a5a',
    });
    const pts = p.performers.map((q) => set.positions[q.id]).filter(Boolean);
    const prevPts = prev ? p.performers.map((q) => prev.positions[q.id]).filter(Boolean) : [];
    const win = drawWindow(p.venue, o.paths ? [...pts, ...prevPts] : pts, 60);
    const frame = new Frame({ x: M, y: M + 14, w: W - 2 * M, h: H - 2 * M - 52 }, win);
    drawPrims(ctx, pg, frame, venuePrims(p.venue, win, false, ctx.t('venue.audienceFront')));
    if (o.paths && prev) {
      for (const q of p.performers) {
        const a = prev.positions[q.id];
        const b = set.positions[q.id];
        if (!a || !b || (a.x === b.x && a.y === b.y)) continue;
        arrow(
          pg,
          frame,
          a,
          b,
          b.path === 'curve' ? b.ctrl : undefined,
          q.color === '#f7f7f7' ? '#888899' : q.color,
          0.6,
          3,
        );
      }
    }
    const r = Math.min(8, Math.max(2.2, DOT_R * frame.k * 0.8));
    for (const q of p.performers) {
      const pos = set.positions[q.id];
      if (!pos) continue;
      dot(pg, frame, pos, r, q.color, INK, 0.5);
      const fs = Math.max(3.5, Math.min(8, r * 0.95));
      const w = ctx.bold.widthOfTextAtSize(ctx.safe(q.label, ctx.bold), fs);
      // the label sits beside the dot when it does not fit inside
      const inside = w <= r * 1.9;
      ctx.text(
        pg,
        q.label,
        inside ? frame.x(pos.x) - w / 2 : frame.x(pos.x) + r + 1,
        frame.y(pos.y) - fs * 0.35,
        fs,
        {
          bold: true,
          color: inside && lum(q.color) > 0.55 ? INK : inside ? '#ffffff' : INK,
        },
      );
    }
    onProgress?.(i + 1, total);
  }
  if (p.sets.length === 0) ctx.doc.addPage([W, H]);
  footers(ctx, p);
  return ctx.doc.save();
}
