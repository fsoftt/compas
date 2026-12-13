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
) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, cw, ch);
  ctx.save();
  ctx.translate(view.ox, view.oy);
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
    ctx.strokeStyle = pal.line;
    for (let x = 0; x <= w + 1e-6; x += every) line(x, 0, x, h, 0.6);
    for (let y = 0; y <= h + 1e-6; y += every) line(0, y, w, y, 0.6);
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
    ctx.strokeStyle = pal.line;
    for (let x = 0; x <= w; x += 8) line(x, 0, x, h, 0.5);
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
    // hash marks (every yard)
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    const hashY = [h * 0.37, h * 0.63];
    for (let yd = 0; yd <= 100; yd++) {
      const x = ez + yd * STEPS_PER_YARD;
      for (const y of hashY) line(x, y - 0.6, x, y + 0.6, 0.8);
      line(x, 0, x, 0.8, 0.8);
      line(x, h - 0.8, x, h, 0.8);
    }
    ctx.strokeStyle = '#fff';
    ctx.strokeRect(0, 0, w, h);
  } else {
    ctx.fillStyle = pal.surface;
    ctx.fillRect(0, 0, w, h);
    grid(8);
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2 * px;
    ctx.strokeRect(0, 0, w, h);
  }
  ctx.restore();
}
