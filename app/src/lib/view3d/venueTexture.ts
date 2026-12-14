import { venueSize, type Venue } from '../model';
import { drawVenue } from '../venueRenderer';
import { fitView } from '../viewport';

/** Floor texture: the 2D venue drawing (lines, yard numbers...) rendered once to a canvas. */
export function venueCanvas(venue: Venue, maxSide = 2048): HTMLCanvasElement {
  const { w, h } = venueSize(venue);
  // pixels per step: sharp lines on small venues, bounded on long streets
  const ppu = Math.max(1, Math.min(40, maxSide / Math.max(w, h)));
  const cw = Math.max(16, Math.min(maxSide, Math.ceil(w * ppu)));
  const ch = Math.max(16, Math.min(maxSide, Math.ceil(h * ppu)));
  const c = document.createElement('canvas');
  c.width = cw;
  c.height = ch;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const view = fitView(w, h, cw, ch, 0);
  const wood = venue.type === 'stage';
  drawVenue(
    ctx,
    venue,
    view,
    cw,
    ch,
    1,
    {
      bg: wood ? '#4a3a2a' : '#2a2a33',
      surface: wood ? '#6b5338' : '#2a2a33',
      line: '#ffffff',
      accent: '#e8b64c',
      text: '#ffffff',
    },
    venue.type === 'stage',
  );
  return c;
}
