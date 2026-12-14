import { STEPS_PER_YARD, stepsToMeters, venueSize, type Venue } from './model';

/** Where a performer stands relative to the venue's reference marks. Pure data; format with formatReadout. */
export type Readout =
  | {
      kind: 'field';
      /** Yard line number (0..50) and side (1 = left half seen from the audience, 2 = right half). */
      yardLine: number;
      side: 1 | 2 | null;
      xDir: 'on' | 'inside' | 'outside' | 'left' | 'right';
      xSteps: number;
      yRef: 'frontSideline' | 'frontHash' | 'backHash' | 'backSideline';
      yDir: 'on' | 'front' | 'behind';
      ySteps: number;
    }
  | {
      kind: 'center';
      /** Stage / arena or street. */
      venue: 'stage' | 'street';
      /** Signed distance from the center, in steps and meters (x along the venue's width/length, y across). */
      x: number;
      y: number;
      xm: number;
      ym: number;
      /** Direction words. Stage (audience view): x left/right, y back/front (y grows toward the audience).
       *  Street (facing the parade direction, +x): x back/ahead, y left/right. */
      xDir: Dir;
      yDir: Dir;
    };

export type Dir = 'neg' | 'on' | 'pos';

const EZ = 10 * STEPS_PER_YARD;
/** Hash rows (NCAA, as drawn by the venue renderer). y grows toward the front sideline (audience). */
export const HASH_BACK = 0.375;
export const HASH_FRONT = 0.625;

const round = (v: number, d = 1) => {
  const k = 10 ** d;
  const r = Math.round(v * k) / k;
  return Object.is(r, -0) ? 0 : r;
};

export function readout(venue: Venue, x: number, y: number): Readout {
  const { w, h } = venueSize(venue);
  if (venue.type === 'field') {
    // yard lines every 5 yd = 8 steps, goal line at x = EZ
    const yd = (x - EZ) / STEPS_PER_YARD;
    // the end zones belong to the goal line: 5 yd behind it is "5 yd outside the goal line", not "on the 0"
    const nearest = Math.min(100, Math.max(0, Math.round(yd / 5) * 5));
    const lineX = EZ + nearest * STEPS_PER_YARD;
    const off = round(x - lineX); // negative = toward the left goal
    const clamped = Math.min(100, Math.max(0, nearest));
    const yardLine = 50 - Math.abs(50 - clamped);
    const side: 1 | 2 | null = clamped === 50 ? null : clamped < 50 ? 1 : 2;
    // inside = toward the 50, outside = toward the nearest goal line
    let xDir: 'on' | 'inside' | 'outside' | 'left' | 'right' = 'on';
    if (off !== 0) {
      const towardCenter = clamped < 50 ? off > 0 : off < 0;
      xDir = clamped === 50 ? (off < 0 ? 'left' : 'right') : towardCenter ? 'inside' : 'outside';
    }
    const refs = [
      { ref: 'frontSideline', y: h },
      { ref: 'frontHash', y: h * HASH_FRONT },
      { ref: 'backHash', y: h * HASH_BACK },
      { ref: 'backSideline', y: 0 },
    ] as const;
    const best = refs.reduce((a, b) => (Math.abs(y - b.y) < Math.abs(y - a.y) ? b : a));
    const dy = round(y - best.y); // positive = toward front
    return {
      kind: 'field',
      yardLine,
      side,
      xDir,
      xSteps: Math.abs(off),
      yRef: best.ref,
      yDir: dy === 0 ? 'on' : dy > 0 ? 'front' : 'behind',
      ySteps: Math.abs(dy),
    };
  }
  const dx = x - w / 2;
  const dy = y - h / 2;
  const dir = (v: number): Dir => (round(v) === 0 ? 'on' : v > 0 ? 'pos' : 'neg');
  return {
    kind: 'center',
    venue: venue.type === 'street' ? 'street' : 'stage',
    xDir: dir(dx),
    yDir: dir(dy),
    x: round(dx),
    y: round(dy),
    xm: round(stepsToMeters(dx)),
    ym: round(stepsToMeters(dy)),
  };
}

type T = (key: string, params?: Record<string, string | number>) => string;

/** Translate a text with a step count: uses the `<key>.one` text ("1 paso") when there is exactly one step. */
function tn(t: T, key: string, steps: number, params: Record<string, string | number>): string {
  if (Math.abs(steps) === 1) {
    const one = t(`${key}.one`, params);
    if (one !== `${key}.one`) return one;
  }
  return t(key, params);
}

/** Human text for a readout, using translation keys `coord.*`. Returns two short lines. */
export function formatReadout(r: Readout, t: T): [string, string] {
  if (r.kind === 'field') {
    const line = !r.side
      ? t('coord.yard50')
      : r.yardLine === 0
        ? t('coord.goalLine', { side: r.side })
        : t('coord.yardSide', { n: r.yardLine, side: r.side });
    const x =
      r.xDir === 'on'
        ? t('coord.xOn', { line })
        : tn(t, `coord.x.${r.xDir}`, r.xSteps, { steps: r.xSteps, line });
    const ref = t(`coord.ref.${r.yRef}`);
    const y =
      r.yDir === 'on'
        ? t('coord.yOn', { ref })
        : tn(t, r.yDir === 'front' ? 'coord.yFront' : 'coord.yBehind', r.ySteps, {
            steps: r.ySteps,
            ref: t(`coord.refOf.${r.yRef}`),
          });
    return [x, y];
  }
  const line = (axis: 'x' | 'y', dir: Dir, steps: number, m: number) =>
    tn(t, `coord.c.${r.venue}.${axis}.${dir}`, steps, { steps: Math.abs(steps), m: Math.abs(m) });
  return [line('x', r.xDir, r.x, r.xm), line('y', r.yDir, r.y, r.ym)];
}
