import { bounds, type Pt } from './geometry';

/**
 * Shape templates: vector paths in a normalised box (x from -0.5 to 0.5, y down, height 1/aspect), turned into
 * evenly spaced points for any number of performers.
 */
export interface Stroke {
  pts: Pt[];
  closed?: boolean;
}

export interface Template {
  id: string;
  name: string;
  /** Paths of the shape (letters, outlines, spirals ...). */
  strokes?: Stroke[];
  /** A saved formation: fixed points (used when `strokes` is absent). */
  points?: Pt[];
  /** width / height of the box. */
  aspect: number;
  /** Closed outline that can be filled with a grid of performers. */
  outline?: Pt[];
  group: 'shape' | 'letter' | 'digit' | 'text' | 'custom';
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

// ---- distribution along paths -----------------------------------------------------------------------------------

export function strokeLength(s: Stroke): number {
  let len = 0;
  for (let i = 1; i < s.pts.length; i++) len += dist(s.pts[i - 1], s.pts[i]);
  if (s.closed && s.pts.length > 2) len += dist(s.pts[s.pts.length - 1], s.pts[0]);
  return len;
}

/** Point at arc length `at` along the stroke (closed strokes wrap). */
function pointAlong(s: Stroke, at: number): Pt {
  const pts = s.closed && s.pts.length > 2 ? [...s.pts, s.pts[0]] : s.pts;
  let rest = at;
  for (let i = 1; i < pts.length; i++) {
    const seg = dist(pts[i - 1], pts[i]);
    if (rest <= seg || i === pts.length - 1) {
      const f = seg > 0 ? Math.min(1, Math.max(0, rest / seg)) : 0;
      return {
        x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f,
        y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f,
      };
    }
    rest -= seg;
  }
  return { ...pts[0] };
}

/** n points evenly spaced along the strokes (shared out by length; closed loops do not repeat their first point). */
export function distributeAlong(strokes: Stroke[], n: number): Pt[] {
  if (n <= 0) return [];
  const live = strokes
    .map((s) => ({ s, len: strokeLength(s) }))
    .filter((x) => x.len > 1e-9 && x.s.pts.length > 1);
  if (!live.length) {
    const p = strokes[0]?.pts[0] ?? { x: 0, y: 0 };
    return Array.from({ length: n }, () => ({ ...p }));
  }
  const open = live.filter((x) => !x.s.closed).length;
  const total = live.reduce((a, x) => a + x.len, 0);
  const counts = new Array<number>(live.length).fill(0);
  if (n <= open) {
    // fewer performers than open strokes: one at the middle of the longest strokes
    live
      .map((x, i) => ({ i, len: x.len }))
      .sort((a, b) => b.len - a.len)
      .slice(0, n)
      .forEach((x) => (counts[x.i] = 1));
  } else {
    const d = total / (n - open);
    const q = live.map((x) => x.len / d + (x.s.closed ? 0 : 1));
    q.forEach((v, i) => (counts[i] = Math.floor(v)));
    let missing = n - counts.reduce((a, b) => a + b, 0);
    const order = q.map((v, i) => ({ i, f: v - Math.floor(v) })).sort((a, b) => b.f - a.f);
    for (let k = 0; missing > 0; k = (k + 1) % order.length, missing--) counts[order[k].i]++;
    // rounding can overshoot when every fraction was dropped: trim the largest
    while (counts.reduce((a, b) => a + b, 0) > n) {
      const imax = counts.indexOf(Math.max(...counts));
      counts[imax]--;
    }
  }
  const out: Pt[] = [];
  const spots: { x: (typeof live)[number]; at: number }[] = [];
  live.forEach((x, i) => {
    const k = counts[i];
    if (k <= 0) return;
    if (k === 1) {
      spots.push({ x, at: x.len / 2 });
      return;
    }
    for (let j = 0; j < k; j++) spots.push({ x, at: x.s.closed ? (x.len * j) / k : (x.len * j) / (k - 1) });
  });
  // strokes that cross or touch (X, 4, 8...) can land two performers on the same spot: slide the later one along its stroke
  const near = (n > 1 ? total / Math.max(1, n - open) : total) * 0.5;
  const clear = (p: Pt) => out.reduce((m, q) => Math.min(m, dist(p, q)), Infinity);
  for (const sp of spots) {
    let p = pointAlong(sp.x.s, sp.at);
    if (clear(p) < near) {
      let best = { p, c: clear(p) };
      for (const dAt of [near, -near, near * 2, -near * 2]) {
        const at = sp.x.s.closed
          ? (sp.at + dAt + sp.x.len) % sp.x.len
          : Math.min(sp.x.len, Math.max(0, sp.at + dAt));
        const q = pointAlong(sp.x.s, at);
        const c = clear(q);
        if (c > best.c) best = { p: q, c };
      }
      p = best.p;
    }
    out.push(p);
  }
  return out;
}

// ---- grid fill --------------------------------------------------------------------------------------------------

export function polygonArea(poly: Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function lattice(poly: Pt[], s: number): Pt[] {
  const b = bounds(poly)!;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const rowH = s * 0.866;
  const rows = Math.ceil(b.h / rowH / 2) + 1;
  const cols = Math.ceil(b.w / s / 2) + 1;
  const out: Pt[] = [];
  for (let r = -rows; r <= rows; r++) {
    for (let c = -cols; c <= cols; c++) {
      const p = { x: cx + (c + (Math.abs(r) % 2) * 0.5) * s, y: cy + r * rowH };
      if (pointInPolygon(p, poly)) out.push(p);
    }
  }
  return out;
}

/** Evenly spread subset of `pts` (farthest point sampling, starting at the point farthest from the middle). */
function spread(pts: Pt[], n: number): Pt[] {
  if (pts.length <= n) return pts;
  const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
  const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
  let start = 0;
  pts.forEach((p, i) => {
    if (Math.hypot(p.x - cx, p.y - cy) > Math.hypot(pts[start].x - cx, pts[start].y - cy)) start = i;
  });
  const chosen = [start];
  const near = pts.map((p) => dist(p, pts[start]));
  while (chosen.length < n) {
    let best = -1;
    for (let i = 0; i < pts.length; i++) if (best < 0 || near[i] > near[best]) best = i;
    chosen.push(best);
    for (let i = 0; i < pts.length; i++) near[i] = Math.min(near[i], dist(pts[i], pts[best]));
  }
  return chosen.sort((a, b) => a - b).map((i) => pts[i]);
}

/** n points filling a polygon on a staggered grid (closest to the polygon's own spacing that fits n). */
export function fillPolygon(poly: Pt[], n: number): Pt[] {
  if (n <= 0 || poly.length < 3) return [];
  const area = polygonArea(poly);
  if (area < 1e-12) return Array.from({ length: n }, () => ({ ...poly[0] }));
  let s = Math.sqrt((area * 1.1547) / n); // hex packing: area per point = s^2 * sqrt(3)/2
  let pts = lattice(poly, s);
  for (let k = 0; pts.length < n && k < 60; k++) {
    s *= 0.94;
    pts = lattice(poly, s);
  }
  return spread(pts, n);
}

// ---- stroke font ------------------------------------------------------------------------------------------------

type P = [number, number];
const D = Math.PI / 180;
/** Ellipse arc; angles in degrees, 0 = right, 90 = down. */
function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n = 14): P[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = (a0 + ((a1 - a0) * i) / n) * D;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)] as P;
  });
}
const ring = (cx: number, cy: number, rx: number, ry: number, n = 20): P[] =>
  arc(cx, cy, rx, ry, 0, 360 - 360 / n, n - 1);

/** Glyphs on a 4 x 6 grid (y down). Each entry: open strokes, or { c: closed stroke }. */
type G = (P[] | { c: P[] })[];
const GLYPHS: Record<string, G> = {
  A: [
    [
      [0, 6],
      [2, 0],
      [4, 6],
    ],
    [
      [0.8, 4],
      [3.2, 4],
    ],
  ],
  B: [
    [[0, 6], [0, 0], [2.6, 0], ...arc(2.6, 1.5, 1.4, 1.5, -90, 90), [0, 3]],
    [[0.4, 3], [2.8, 3], ...arc(2.8, 4.5, 1.2, 1.5, -90, 90), [0.4, 6]],
  ],
  C: [arc(2, 3, 2, 3, -45, -315)],
  D: [[[0, 0], [0, 6], [1.6, 6], ...arc(1.6, 3, 2.4, 3, 90, -90), [0, 0]]],
  E: [
    [
      [4, 0],
      [0, 0],
      [0, 6],
      [4, 6],
    ],
    [
      [0.5, 3],
      [3, 3],
    ],
  ],
  F: [
    [
      [4, 0],
      [0, 0],
      [0, 6],
    ],
    [
      [0.5, 3],
      [3, 3],
    ],
  ],
  G: [[...arc(2, 3, 2, 3, -45, -360), [2.2, 3]]],
  H: [
    [
      [0, 0],
      [0, 6],
    ],
    [
      [4, 0],
      [4, 6],
    ],
    [
      [0.5, 3],
      [3.5, 3],
    ],
  ],
  I: [
    [
      [1, 0],
      [3, 0],
    ],
    [
      [2, 0.5],
      [2, 5.5],
    ],
    [
      [1, 6],
      [3, 6],
    ],
  ],
  J: [[[3.5, 0], [3.5, 4.2], ...arc(2, 4.2, 1.5, 1.8, 0, 180)]],
  K: [
    [
      [0, 0],
      [0, 6],
    ],
    [
      [4, 0],
      [0.5, 3.5],
      [4, 6],
    ],
  ],
  L: [
    [
      [0, 0],
      [0, 6],
      [4, 6],
    ],
  ],
  M: [
    [
      [0, 6],
      [0, 0],
      [2, 3.6],
      [4, 0],
      [4, 6],
    ],
  ],
  N: [
    [
      [0, 6],
      [0, 0],
      [4, 6],
      [4, 0],
    ],
  ],
  O: [{ c: ring(2, 3, 2, 3) }],
  P: [[[0, 6], [0, 0], [2.6, 0], ...arc(2.6, 1.7, 1.4, 1.7, -90, 90), [0, 3.4]]],
  Q: [
    { c: ring(2, 3, 2, 3) },
    [
      [2.6, 4.4],
      [4, 6],
    ],
  ],
  R: [
    [[0, 6], [0, 0], [2.6, 0], ...arc(2.6, 1.7, 1.4, 1.7, -90, 90), [0, 3.4]],
    [
      [1.8, 3.6],
      [4, 6],
    ],
  ],
  S: [[...arc(2, 1.5, 1.9, 1.5, -30, -270), ...arc(2, 4.5, 1.9, 1.5, -90, 150)]],
  T: [
    [
      [0, 0],
      [4, 0],
    ],
    [
      [2, 0.5],
      [2, 6],
    ],
  ],
  U: [[[0, 0], [0, 4.2], ...arc(2, 4.2, 2, 1.8, 180, 0), [4, 0]]],
  V: [
    [
      [0, 0],
      [2, 6],
      [4, 0],
    ],
  ],
  W: [
    [
      [0, 0],
      [1, 6],
      [2, 2.4],
      [3, 6],
      [4, 0],
    ],
  ],
  X: [
    [
      [0, 0],
      [4, 6],
    ],
    [
      [4, 0],
      [0, 6],
    ],
  ],
  Y: [
    [
      [0, 0],
      [2, 3],
      [4, 0],
    ],
    [
      [2, 3.5],
      [2, 6],
    ],
  ],
  Z: [
    [
      [0, 0],
      [4, 0],
      [0, 6],
      [4, 6],
    ],
  ],
  '0': [{ c: ring(2, 3, 1.9, 3) }],
  '1': [
    [
      [0.8, 1.2],
      [2.2, 0],
      [2.2, 6],
    ],
  ],
  '2': [[...arc(2, 1.7, 1.8, 1.7, 180, 400), [0, 6], [4, 6]]],
  '3': [[...arc(2, 1.5, 1.7, 1.5, 200, 450), ...arc(2, 4.5, 2, 1.5, -90, 150)]],
  '4': [
    [
      [3, 6],
      [3, 0],
      [0, 4.2],
      [4, 4.2],
    ],
  ],
  '5': [[[3.6, 0], [0.5, 0], [0.6, 2.7], ...arc(1.9, 4.2, 2, 1.8, -125, 145)]],
  '6': [
    { c: ring(2, 4.2, 1.9, 1.8) },
    [
      [3.4, 0.4],
      [0.9, 2.4],
      [0.2, 4],
    ],
  ],
  '7': [
    [
      [0, 0],
      [4, 0],
      [1.6, 6],
    ],
  ],
  '8': [{ c: ring(2, 1.5, 1.6, 1.5) }, { c: ring(2, 4.5, 1.9, 1.5) }],
  '9': [
    { c: ring(2, 1.8, 1.9, 1.8) },
    [
      [3.8, 2],
      [3.1, 3.8],
      [0.6, 5.6],
    ],
  ],
  '-': [
    [
      [0.5, 3],
      [3.5, 3],
    ],
  ],
};

export const GLYPH_W = 4;
export const GLYPH_H = 6;
const ADVANCE = 5.6;
const SPACE = 3;

/** Characters the text tool can draw. */
export const TEXT_CHARS = Object.keys(GLYPHS).join('') + ' ';

const toStrokes = (g: G, dx: number): Stroke[] =>
  g.map((s) => {
    const closed = !Array.isArray(s);
    const raw = Array.isArray(s) ? s : s.c;
    const pts: Pt[] = [];
    for (const [x, y] of raw) {
      const p = { x: x + dx, y };
      if (!pts.length || dist(pts[pts.length - 1], p) > 1e-6) pts.push(p);
    }
    // a stroke that ends where it began is a loop: one performer there, not two on the same spot
    if (!closed && pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < 1e-6)
      return { pts: pts.slice(0, -1), closed: true };
    return { pts, closed };
  });

/** Center and scale strokes into the template box (width 1, centered on the origin); returns the aspect. */
function normalize(strokes: Stroke[], forceAspect?: number): { strokes: Stroke[]; aspect: number } {
  const all = strokes.flatMap((s) => s.pts);
  const b = bounds(all)!;
  const w = Math.max(b.w, 1e-9);
  const aspect = forceAspect ?? Math.min(60, Math.max(0.02, b.w / Math.max(b.h, 1e-9)));
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  return {
    aspect,
    strokes: strokes.map((s) => ({
      ...s,
      pts: s.pts.map((p) => ({ x: (p.x - cx) / w, y: (p.y - cy) / w })),
    })),
  };
}

/** Strokes of a short text, laid out left to right. Unknown characters are skipped. Empty when nothing can be drawn. */
export function textStrokes(text: string): { strokes: Stroke[]; aspect: number } | null {
  const strokes: Stroke[] = [];
  let x = 0;
  let any = false;
  for (const ch of text.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').slice(0, 24)) {
    if (ch === ' ') {
      x += SPACE;
      continue;
    }
    const g = GLYPHS[ch];
    if (!g) continue;
    strokes.push(...toStrokes(g, x));
    x += ADVANCE;
    any = true;
  }
  if (!any) return null;
  return normalize(strokes);
}

function glyphTemplate(ch: string): Template {
  const t = textStrokes(ch)!;
  return {
    id: `glyph:${ch}`,
    name: ch,
    strokes: t.strokes,
    aspect: t.aspect,
    group: /\d/.test(ch) ? 'digit' : 'letter',
  };
}

/** A template that draws `text` (not stored anywhere). */
export function textTemplate(text: string): Template | null {
  const t = textStrokes(text);
  return t
    ? { id: `text:${text.toUpperCase()}`, name: text, strokes: t.strokes, aspect: t.aspect, group: 'text' }
    : null;
}

// ---- built-in shapes --------------------------------------------------------------------------------------------

const poly = (pts: P[]): Pt[] => pts.map(([x, y]) => ({ x, y }));

function shape(
  id: string,
  name: string,
  strokes: Stroke[],
  opts: { outline?: boolean; aspect?: number } = {},
): Template {
  const n = normalize(strokes, opts.aspect);
  return {
    id,
    name,
    strokes: n.strokes,
    aspect: n.aspect,
    outline: opts.outline ? n.strokes[0].pts : undefined,
    group: 'shape',
  };
}

function build(): Template[] {
  const star: P[] = Array.from({ length: 10 }, (_, i) => {
    const r = i % 2 ? 0.4 : 1;
    const a = (-90 + i * 36) * D;
    return [r * Math.cos(a), r * Math.sin(a)];
  });
  const heart: P[] = Array.from({ length: 48 }, (_, i) => {
    const t = (i / 48) * Math.PI * 2;
    return [
      16 * Math.sin(t) ** 3,
      -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)),
    ];
  });
  const k = 0.33;
  const plus: P[] = [
    [-k, -1],
    [k, -1],
    [k, -k],
    [1, -k],
    [1, k],
    [k, k],
    [k, 1],
    [-k, 1],
    [-k, k],
    [-1, k],
    [-1, -k],
    [-k, -k],
  ];
  const spiral: P[] = Array.from({ length: 121 }, (_, i) => {
    const t = i / 120;
    const a = t * Math.PI * 2 * 2.5 - Math.PI / 2;
    return [t * Math.cos(a), t * Math.sin(a)];
  });
  const closed = (pts: P[]): Stroke => ({ pts: poly(pts), closed: true });
  const circ = (r: number): Stroke => ({ pts: poly(ring(0, 0, r, r, 48)), closed: true });
  return [
    shape('star', 'star', [closed(star)], { outline: true }),
    shape('heart', 'heart', [closed(heart)], { outline: true }),
    shape(
      'arrow',
      'arrow',
      [
        closed([
          [-0.25, 1],
          [-0.25, 0],
          [-0.6, 0],
          [0, -1],
          [0.6, 0],
          [0.25, 0],
          [0.25, 1],
        ]),
      ],
      { outline: true },
    ),
    shape(
      'diamond',
      'diamond',
      [
        closed([
          [0, -1],
          [0.6, 0],
          [0, 1],
          [-0.6, 0],
        ]),
      ],
      { outline: true },
    ),
    shape('cross', 'cross', [closed(plus)], { outline: true }),
    shape('spiral', 'spiral', [{ pts: poly(spiral) }]),
    shape('wedge', 'wedge', [
      {
        pts: poly([
          [-1, -1],
          [0, 1],
          [1, -1],
        ]),
      },
    ]),
    shape(
      'front',
      'front',
      [
        {
          pts: poly([
            [-1, 0],
            [1, 0],
          ]),
        },
      ],
      { aspect: 40 },
    ),
    shape(
      'diagonal',
      'diagonal',
      [
        {
          pts: poly([
            [-1, -1],
            [1, 1],
          ]),
        },
      ],
      { aspect: 1 },
    ),
    shape('concentric', 'concentric', [circ(1), circ(0.66), circ(0.33)], { outline: true }),
  ];
}

let cache: Template[] | undefined;
/** Built-in templates: shapes, then letters A-Z and digits 0-9. */
export function builtinTemplates(): Template[] {
  cache ??= [
    ...build(),
    ...[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(glyphTemplate),
    ...[...'0123456789'].map(glyphTemplate),
  ];
  return cache;
}

export const templateById = (id: string): Template | undefined => builtinTemplates().find((t) => t.id === id);

// ---- using a template -------------------------------------------------------------------------------------------

/** Points of a saved formation resampled to n: the farthest-point subset when fewer, midpoints of the loneliest when more. */
export function resamplePoints(pts: Pt[], n: number): Pt[] {
  if (n <= 0) return [];
  if (pts.length === 0) return Array.from({ length: n }, () => ({ x: 0, y: 0 }));
  if (n === pts.length) return pts.map((p) => ({ ...p }));
  if (n < pts.length) return spread(pts, n).map((p) => ({ ...p }));
  const out = pts.map((p) => ({ ...p }));
  while (out.length < n) {
    // add a point beside the one whose nearest neighbour is farthest away (the sparsest spot)
    let bi = 0;
    let bd = -1;
    let bn = 0;
    for (let i = 0; i < out.length; i++) {
      let nd = Infinity;
      let nj = i;
      for (let j = 0; j < out.length; j++) {
        if (i === j) continue;
        const d = dist(out[i], out[j]);
        if (d < nd) {
          nd = d;
          nj = j;
        }
      }
      if (nd > bd) {
        bd = nd;
        bi = i;
        bn = nj;
      }
    }
    if (bi === bn) out.push({ x: out[bi].x + 0.01, y: out[bi].y });
    else out.push({ x: (out[bi].x + out[bn].x) / 2, y: (out[bi].y + out[bn].y) / 2 });
  }
  return out;
}

/** n points of the template in its own box (x in -0.5..0.5, y down). */
export function templatePoints(t: Template, n: number, fill = false): Pt[] {
  if (n <= 0) return [];
  if (fill && t.outline) return fillPolygon(t.outline, n);
  if (t.strokes) return distributeAlong(t.strokes, n);
  return resamplePoints(t.points ?? [], n);
}

/** Template points in the world: scaled to `width` steps, rotated by `angle` (radians) around `center`. */
export function placeTemplate(norm: Pt[], center: Pt, width: number, angle: number): Pt[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return norm.map((p) => {
    const x = p.x * width;
    const y = p.y * width;
    return { x: center.x + x * c - y * s, y: center.y + x * s + y * c };
  });
}

/** Width (steps) that puts neighbours about `spacing` apart for n performers. */
export function suggestWidth(t: Template, n: number, fill: boolean, spacing = 2): number {
  if (n < 2) return spacing * 2;
  let w: number;
  if (fill && t.outline) {
    const a = polygonArea(t.outline);
    w = Math.sqrt((n * spacing * spacing * 0.866) / Math.max(1e-9, a));
  } else if (t.strokes) {
    const live = t.strokes.map(strokeLength);
    const open = t.strokes.filter((s, i) => !s.closed && live[i] > 0).length;
    const len = live.reduce((a, b) => a + b, 0);
    w = (spacing * Math.max(1, n - open)) / Math.max(1e-9, len);
  } else {
    const pts = t.points ?? [];
    let near = Infinity;
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++) near = Math.min(near, dist(pts[i], pts[j]));
    w =
      Number.isFinite(near) && near > 0
        ? (spacing / near) * (pts.length === n ? 1 : Math.sqrt(n / pts.length))
        : spacing * Math.sqrt(n);
  }
  return Math.max(4, Math.round(w * 2) / 2);
}

/** A reusable template from the positions of a formation (the id is made by the caller). */
export function templateFromFormation(id: string, name: string, pts: Pt[]): Template {
  const b = bounds(pts) ?? { x: 0, y: 0, w: 0, h: 0 };
  const w = Math.max(b.w, b.h * 0.02, 1e-6);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  return {
    id,
    name,
    points: pts.map((p) => ({ x: (p.x - cx) / w, y: (p.y - cy) / w })),
    aspect: Math.min(60, Math.max(0.02, b.w / Math.max(b.h, 1e-9))),
    group: 'custom',
  };
}
