import { venueSize, STEPS_PER_YARD, type Venue } from './model';
import type { View } from './viewport';

export interface Palette {
  bg: string;
  surface: string;
  line: string;
  accent: string;
  text: string;
}

export function drawVenue(
  ctx: CanvasRenderingContext2D,
  venue: Venue,
  view: View,
  cw: number,
  ch: number,
  dpr: number,
  pal: Palette,
  showGrid = true,
) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, cw, ch);
  ctx.save();
  ctx.translate(view.ox, view.oy);
  ctx.rotate(view.rot);
  ctx.scale(view.scale, view.scale);
  const { w, h } = venueSize(venue);
  const px = 1 / view.scale; // one css pixel in world units

  const line = (x1: number, y1: number, x2: number, y2: number, width = 1) => {
    ctx.lineWidth = width * px;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  const grid = (every: number) => {
    // pal.text at low alpha stays visible but subtle on both dark and light themes
    ctx.strokeStyle = pal.text;
    ctx.globalAlpha = 0.2;
    for (let x = 0; x <= w + 1e-6; x += every) line(x, 0, x, h, 1);
    for (let y = 0; y <= h + 1e-6; y += every) line(0, y, w, y, 1);
    ctx.globalAlpha = 0.45;
    ctx.setLineDash([6 * px, 5 * px]);
    line(w / 2, 0, w / 2, h, 1);
    line(0, h / 2, w, h / 2, 1);
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  };

  if (venue.type === 'street') {
    ctx.fillStyle = '#2a2a33';
    ctx.fillRect(0, 0, w, h);
    // curbs
    ctx.fillStyle = '#8a8a99';
    ctx.fillRect(0, -1.2, w, 1.2);
    ctx.fillRect(0, h, w, 1.2);
    // dashed center line
    ctx.strokeStyle = pal.accent;
    ctx.setLineDash([4, 4]);
    line(0, h / 2, w, h / 2, 1.5);
    ctx.setLineDash([]);
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = 0.18;
    for (let x = 0; x <= w; x += 8) line(x, 0, x, h, 1);
    ctx.globalAlpha = 1;
  } else if (venue.type === 'field') {
    ctx.fillStyle = '#1f6b3a';
    ctx.fillRect(0, 0, w, h);
    const ez = 10 * STEPS_PER_YARD;
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(0, 0, ez, h);
    ctx.fillRect(w - ez, 0, ez, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    for (let yd = 0; yd <= 100; yd += 5) {
      const x = ez + yd * STEPS_PER_YARD;
      line(x, 0, x, h, yd % 10 === 0 ? 1.6 : 0.8);
    }
    // hash marks (every yard): inbound hashes (NCAA, 20 yd from each sideline) and sideline ticks
    const tick = 1 * STEPS_PER_YARD;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    const hashY = [h * 0.375, h * 0.625];
    for (let yd = 0; yd <= 100; yd++) {
      const x = ez + yd * STEPS_PER_YARD;
      for (const y of hashY) line(x, y - tick / 2, x, y + tick / 2, 1.2);
      line(x, 0, x, tick, 1.2);
      line(x, h - tick, x, h, 1.2);
    }
    // yard numbers on both sidelines; the far sideline is upside down, as seen from above
    const fs = 4 * STEPS_PER_YARD * 0.8;
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.font = `700 ${fs}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const inset = 9 * STEPS_PER_YARD;
    for (let yd = 10; yd <= 90; yd += 10) {
      const label = String(50 - Math.abs(50 - yd));
      const x = ez + yd * STEPS_PER_YARD;
      ctx.fillText(label, x, h - inset);
      ctx.save();
      ctx.translate(x, inset);
      ctx.rotate(Math.PI);
      ctx.fillText(label, 0, 0);
      ctx.restore();
    }
    ctx.strokeStyle = '#fff';
    ctx.strokeRect(0, 0, w, h);
  } else {
    ctx.fillStyle = pal.surface;
    ctx.fillRect(0, 0, w, h);
    if (showGrid) grid(8);
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2 * px;
    ctx.strokeRect(0, 0, w, h);
  }
  // 1-step grid, only when zoomed in enough to be useful
  if (showGrid && view.scale >= 9) {
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = 0.14;
    for (let x = 0; x <= w + 1e-6; x++) line(x, 0, x, h, 1);
    for (let y = 0; y <= h + 1e-6; y++) line(0, y, w, y, 1);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}
