import { inflateSync, strFromU8, strToU8 } from 'fflate';
import { SCHEMA_VERSION, type Project, type Venue } from './model';
import { ImportError, stripUnsafeKeys, validateProject } from './compasFile';

/** Shared pieces of the two link formats (1: whole show, 2: one performer in detail). See shareCodec.ts. */
export const SHARE_FORMAT = 1;
/** Format 2: one performer at full precision, the rest of the band simplified. */
export const FOCUS_FORMAT = 2;
/** Resolution of the focus performer's path in format 2 (a thousandth of a step: what the sheets show, exactly). */
export const FOCUS_QUANT = 1000;
/** Positions are stored in multiples of 1/8 step. */
export const QUANT = 8;

// hard limits for what a link may ask us to allocate
export const MAX_DATA_CHARS = 400_000;
export const MAX_INFLATED = 2 * 1024 * 1024;
export const MAX_HEADER = 256 * 1024;
export const MAX_PERFORMERS = 1000;
export const MAX_SETS = 500;
export const MAX_CELLS = 200_000;
export const MAX_COORD_Q = 100_000 * QUANT;
export const MAX_COORD_FOCUS = 100_000 * 1000;

export type ShareErrorCode = 'badBase64' | 'corrupt' | 'tooBig' | 'schema' | 'newer';
export class ShareError extends Error {
  constructor(readonly code: ShareErrorCode) {
    super(code);
  }
}

// ---- base64url ---------------------------------------------------------------------------------
export function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromBase64Url(s: string): Uint8Array {
  if (s.length > MAX_DATA_CHARS || !/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1)
    throw new ShareError('badBase64');
  const b = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  try {
    const bin = atob(b);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    throw new ShareError('badBase64');
  }
}

// ---- varints -----------------------------------------------------------------------------------
export class Writer {
  bytes: number[] = [];
  uvar(n: number) {
    while (n >= 128) {
      this.bytes.push((n % 128) | 128);
      n = Math.floor(n / 128);
    }
    this.bytes.push(n);
  }
  svar(n: number) {
    this.uvar(n >= 0 ? n * 2 : -n * 2 - 1);
  }
}
export class Reader {
  pos = 0;
  constructor(readonly b: Uint8Array) {}
  uvar(): number {
    let n = 0;
    let mul = 1;
    for (let i = 0; i < 6; i++) {
      if (this.pos >= this.b.length) throw new ShareError('corrupt');
      const c = this.b[this.pos++];
      n += (c & 127) * mul;
      if (c < 128) return n;
      mul *= 128;
    }
    throw new ShareError('corrupt');
  }
  svar(): number {
    const u = this.uvar();
    return u % 2 ? -(u + 1) / 2 : u / 2;
  }
}

export const q = (v: number) =>
  Math.max(-MAX_COORD_Q, Math.min(MAX_COORD_Q, Math.round((Number.isFinite(v) ? v : 0) * QUANT)));

// ---- header ------------------------------------------------------------------------------------
type VenueCode = [0] | [1, number, number] | [2, number, number];
export interface Header {
  /** schema version of the project the link was made from */
  sv: number;
  n?: string;
  v: VenueCode;
  /** sets: [counts, hold, name?, anchor measure?] */
  s: [number, number, string?, number?][];
  /** sections: [name, prefix, color] */
  g: [string, string, string][];
  /** performers: [label, section index, color?, instrument?] */
  f: [string, number, string?, string?, string?][];
  /** quantized curve control points: [set, performer index in `f`, x, y] (absolute, in `QUANT` or, format 2, 1/FOCUS_QUANT steps) */
  k?: [number, number, number, number][];
  /** facing while walking into a set: [set, performer index, 1 front | 2 back | 3 move] (explicit choices only) */
  fa?: [number, number, number][];
  /** automatic facing switched off */
  af?: 0;
  /** music: offset, countUnit, playIntro, segments, audio hint */
  m?: { o?: number; u?: 1 | 0.5; i?: 1; g: [number, number, number, number?][]; a?: [string, number] };
  sm?: number;
  e?: 1;
  /** names left out */
  x?: 1;
  /** director's language */
  l?: string;
  /** format 2 only: how many performers the whole show has */
  fc?: number;
  /** format 2 only: the others' positions are multiples of 1/fq step */
  fq?: number;
}

export function venueCode(v: Venue): VenueCode {
  if (v.type === 'field') return [0];
  if (v.type === 'street') return [1, v.width, v.length];
  return [2, v.width, v.depth];
}
export function venueFrom(c: unknown): Venue {
  if (!Array.isArray(c)) throw new ShareError('schema');
  if (c[0] === 0) return { type: 'field', variant: 'football' };
  if (c[0] === 1 && typeof c[1] === 'number' && typeof c[2] === 'number')
    return { type: 'street', width: c[1], length: c[2] };
  if (c[0] === 2 && typeof c[1] === 'number' && typeof c[2] === 'number')
    return { type: 'stage', width: c[1], depth: c[2] };
  throw new ShareError('schema');
}

const COLOR = /^#[0-9a-fA-F]{6}$/;
export const color = (v: unknown, fallback = '#8888aa') =>
  typeof v === 'string' && COLOR.test(v) ? v : fallback;
export const text = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');
export const posInt = (v: unknown, hi: number, dflt: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(0, Math.round(v))) : dflt;

// ---- types -------------------------------------------------------------------------------------
export interface ShareOptions {
  /** Keep the show name, set names and performer labels (default true). Off: generic names. */
  names?: boolean;
  /** The director's UI language: the viewer uses it unless the viewer picked one in settings. */
  lang?: 'es' | 'en';
}

export interface SharedShow {
  /** Valid project (new id), ready to play, view or save. */
  project: Project;
  /** Music file the author used: lets the viewer check a local file. */
  audioHint?: { name: string; duration: number };
  /** The author left names out. */
  anonymous: boolean;
  /** The director's language, when the link carries it (older links do not). */
  lang?: 'es' | 'en';
  /** Per-performer link: id of the performer the link is for (exact data), the others are simplified. */
  focus?: string;
  /** Per-performer link: how many performers of the whole show the link carries. */
  simplified?: { shown: number; total: number };
}

// ---- header pieces shared by both formats ---------------------------------------------------------
export function commonHeader(p: Project, names: boolean, lang?: 'es' | 'en'): Header {
  const h: Header = {
    sv: SCHEMA_VERSION,
    v: venueCode(p.venue),
    s: p.sets.map((s, i) => {
      const row: [number, number, string?, number?] = [i === 0 ? 0 : s.counts, s.hold || 0];
      const anchor = i > 0 && s.anchorMeasure !== undefined ? s.anchorMeasure : undefined;
      if ((names && s.name) || anchor !== undefined) row.push(names ? s.name : '');
      if (anchor !== undefined) row.push(anchor);
      return row;
    }),
    g: p.sections.map((s) => [names ? s.name : '', s.prefix, s.color]),
    f: [],
  };
  if (names) h.n = p.name;
  else h.x = 1;
  if (lang === 'es' || lang === 'en') h.l = lang;
  if (p.sets[0]?.startMeasure && p.sets[0].startMeasure > 1) h.sm = p.sets[0].startMeasure;
  if (p.settings.easing === 'ease') h.e = 1;
  if (p.settings.autoFacing === false) h.af = 0;
  if (p.music) {
    const m: NonNullable<Header['m']> = {
      g: p.music.segments.map((s) => {
        const row: [number, number, number, number?] = [s.startMeasure, s.bpm, s.beatsPerMeasure];
        if (s.beatUnit && s.beatUnit !== 4) row.push(s.beatUnit);
        return row;
      }),
    };
    if (p.music.offset) m.o = Math.round(p.music.offset * 1000) / 1000;
    if (p.music.countUnit === 0.5) m.u = 0.5;
    if (p.music.playIntro) m.i = 1;
    if (p.music.audio) m.a = [p.music.audio.name.slice(0, 120), Math.round(p.music.audio.duration * 10) / 10];
    h.m = m;
  }
  return h;
}

/** Row of `Header.f` for a performer. `withName`: the real name goes in (names on, and only for who needs it). */
export function performerRow(
  p: Project,
  pf: Project['performers'][number],
  names: boolean,
  withName: boolean,
) {
  const secIdx = p.sections.findIndex((s) => s.id === pf.section);
  const row: [string, number, string?, string?, string?] = [names ? pf.label : '', secIdx];
  const own = pf.color !== p.sections[secIdx]?.color;
  const pname = names && withName && pf.name ? pf.name : '';
  if (own || pf.instrument || pname) row.push(own ? pf.color : '');
  if (pf.instrument || pname) row.push(pf.instrument ?? '');
  if (pname) row.push(pname);
  return row;
}

/** Assemble the bytes: [format][varint header length][header JSON][body], deflated, base64url. */
export function packShare(
  format: number,
  h: Header,
  body: Uint8Array,
  deflate: (b: Uint8Array) => Uint8Array,
): string {
  const head = strToU8(JSON.stringify(h));
  const hl = new Writer();
  hl.uvar(head.length);
  const out = new Uint8Array(1 + hl.bytes.length + head.length + body.length);
  out[0] = format;
  out.set(hl.bytes, 1);
  out.set(head, 1 + hl.bytes.length);
  out.set(body, 1 + hl.bytes.length + head.length);
  return toBase64Url(deflate(out));
}

export function buildSections(h: Header): Project['sections'] {
  return h.g.slice(0, 200).map((g, i) => ({
    id: `s${i}`,
    name: text(Array.isArray(g) ? g[0] : '', 60) || `${i + 1}`,
    prefix: text(Array.isArray(g) ? g[1] : '', 3),
    color: color(Array.isArray(g) ? g[2] : undefined),
  }));
}

export function buildPerformers(h: Header, sections: Project['sections']): Project['performers'] {
  return h.f.map((f, i) => {
    const row = Array.isArray(f) ? f : [];
    const si = typeof row[1] === 'number' ? row[1] : -1;
    const sec = sections[si];
    const pf: Project['performers'][number] = {
      id: `p${i}`,
      label: text(row[0], 60) || `${sec?.prefix || '#'}${i + 1}`,
      color: color(row[2] || sec?.color),
    };
    if (sec) pf.section = sec.id;
    const instrument = text(row[3], 40);
    if (instrument) pf.instrument = instrument;
    const pname = text(row[4], 60);
    if (pname) pf.name = pname;
    return pf;
  });
}

export function buildSets(h: Header) {
  return h.s.map((s, i) => {
    const row = Array.isArray(s) ? s : [];
    return {
      id: `t${i}`,
      name: text(row[2], 100) || `Set ${i + 1}`,
      counts: i === 0 ? 16 : posInt(row[0], 999, 16),
      hold: posInt(row[1], 999, 0),
      ...(i > 0 && typeof row[3] === 'number' && row[3] >= 1
        ? { anchorMeasure: posInt(row[3], 9999, 1) }
        : {}),
      ...(i === 0 && typeof h.sm === 'number' && h.sm > 1 ? { startMeasure: posInt(h.sm, 9999, 1) } : {}),
      positions: {} as Project['sets'][number]['positions'],
    };
  });
}

/** Curve control points of the header, onto decoded sets (`scale`: ints per step). */
export function applyCurves(
  h: Header,
  sets: ReturnType<typeof buildSets>,
  performers: Project['performers'],
  scale: number,
  maxQ: number,
) {
  if (!Array.isArray(h.k)) return;
  for (const kk of h.k.slice(0, MAX_CELLS)) {
    if (!Array.isArray(kk) || kk.length < 4 || !kk.every((n) => typeof n === 'number' && Number.isFinite(n)))
      continue;
    const pos = sets[kk[0]]?.positions[performers[kk[1]]?.id];
    if (pos && kk[0] > 0 && Math.abs(kk[2]) <= maxQ && Math.abs(kk[3]) <= maxQ) {
      pos.path = 'curve';
      pos.ctrl = { x: kk[2] / scale, y: kk[3] / scale };
    }
  }
}

/** Facing of the header (full links only), onto decoded sets. */
export function applyFacings(
  h: Header,
  sets: ReturnType<typeof buildSets>,
  performers: Project['performers'],
) {
  if (!Array.isArray(h.fa)) return;
  for (const f of h.fa.slice(0, MAX_CELLS)) {
    if (!Array.isArray(f) || f.length < 3) continue;
    const pos = sets[f[0]]?.positions[performers[f[1]]?.id];
    const facing = f[2] === 1 ? 'front' : f[2] === 2 ? 'back' : f[2] === 3 ? 'move' : undefined;
    if (pos && f[0] > 0 && facing) pos.facing = facing;
  }
}

export const FACING_CODE = { front: 1, back: 2, move: 3 } as const;

/** Validate everything decoded into a project, plus the hints the viewer needs. */
export function finishProject(
  h: Header,
  sections: Project['sections'],
  performers: Project['performers'],
  sets: ReturnType<typeof buildSets>,
): SharedShow {
  const anonymous = h.x === 1;
  const m = h.m && typeof h.m === 'object' ? h.m : undefined;
  const segs = Array.isArray(m?.g) ? m.g.slice(0, 200) : [];
  const music = {
    offset: typeof m?.o === 'number' && Number.isFinite(m.o) ? Math.min(1e5, Math.max(0, m.o)) : 0,
    countUnit: m?.u === 0.5 ? (0.5 as const) : (1 as const),
    ...(m?.i === 1 ? { playIntro: true } : {}),
    segments: segs.map((g) => ({
      startMeasure: Array.isArray(g) ? (g[0] as number) : NaN,
      bpm: Array.isArray(g) ? (g[1] as number) : NaN,
      beatsPerMeasure: Array.isArray(g) ? (g[2] as number) : NaN,
      ...(Array.isArray(g) && typeof g[3] === 'number' ? { beatUnit: g[3] } : {}),
    })),
  };
  const first = music.segments[0];
  const project = validateProject({
    schemaVersion: SCHEMA_VERSION,
    id: `shared-${Math.random().toString(36).slice(2, 10)}`,
    name: anonymous ? 'Compas' : text(h.n, 200) || 'Compas',
    venue: venueFrom(h.v),
    sections,
    performers,
    sets,
    music,
    settings: {
      showGrid: true,
      snap: 'step',
      showGhost: true,
      showPaths: true,
      tempo: first && Number.isFinite(first.bpm) ? first.bpm : 120,
      easing: h.e === 1 ? 'ease' : 'none',
      autoFacing: h.af !== 0,
    },
  });
  const a = m?.a;
  const audioHint =
    Array.isArray(a) && typeof a[0] === 'string' && typeof a[1] === 'number' && Number.isFinite(a[1])
      ? { name: a[0].slice(0, 120), duration: Math.max(0, Math.min(1e5, a[1])) }
      : undefined;
  const lang = h.l === 'es' || h.l === 'en' ? h.l : undefined;
  return { project, audioHint, anonymous, ...(lang ? { lang } : {}) };
}

/** Inflate and read the header of a link; the reader stays at the start of the body. */
export function openShare(data: string): { raw: Uint8Array; r: Reader; h: Header; format: number } {
  const packed = fromBase64Url(data);
  let raw: Uint8Array;
  try {
    // a fixed output buffer: a bomb cannot grow it, it just fills it
    raw = inflateSync(packed, { out: new Uint8Array(MAX_INFLATED + 1) });
  } catch {
    throw new ShareError('corrupt');
  }
  if (raw.length > MAX_INFLATED) throw new ShareError('tooBig');
  const format = raw[0];
  if (format !== SHARE_FORMAT && format !== FOCUS_FORMAT)
    throw new ShareError(format > FOCUS_FORMAT ? 'newer' : 'corrupt');
  const r = new Reader(raw);
  r.pos = 1;
  const hlen = r.uvar();
  if (hlen > MAX_HEADER || r.pos + hlen > raw.length) throw new ShareError('corrupt');
  let h: Header;
  try {
    h = stripUnsafeKeys(JSON.parse(strFromU8(raw.subarray(r.pos, r.pos + hlen)))) as Header;
  } catch (e) {
    throw e instanceof ImportError ? new ShareError('schema') : new ShareError('corrupt');
  }
  r.pos += hlen;
  if (!h || typeof h !== 'object' || !Array.isArray(h.s) || !Array.isArray(h.f) || !Array.isArray(h.g))
    throw new ShareError('schema');
  if (typeof h.sv === 'number' && h.sv > SCHEMA_VERSION) throw new ShareError('newer');
  return { raw, r, h, format };
}
