import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import { ImportError, stripUnsafeKeys, validateProject } from './compasFile';
import { SCHEMA_VERSION, venueSize, type Project, type Venue } from './model';

/**
 * Share by link: the whole show (without audio) packed into the URL fragment, which never reaches a server.
 * Binary layout, then deflate, then base64url:
 *   [format byte][varint header length][header JSON][zigzag varints: positions in 1/8 step, delta against the previous set]
 */
export const SHARE_FORMAT = 1;
/** Positions are stored in multiples of 1/8 step. */
export const QUANT = 8;
/** URL length above which some apps (WhatsApp, SMS) may cut a link. */
export const SAFE_URL_LENGTH = 8000;
/** URL length up to which a QR code is still easy to scan from a screen. */
export const QR_MAX_URL_LENGTH = 1800;

// hard limits for what a link may ask us to allocate
export const MAX_DATA_CHARS = 400_000;
export const MAX_INFLATED = 2 * 1024 * 1024;
const MAX_HEADER = 256 * 1024;
const MAX_PERFORMERS = 1000;
const MAX_SETS = 500;
const MAX_CELLS = 200_000;
const MAX_COORD_Q = 100_000 * QUANT;

export type ShareErrorCode = 'badBase64' | 'corrupt' | 'tooBig' | 'schema' | 'newer';
export class ShareError extends Error {
  constructor(readonly code: ShareErrorCode) {
    super(code);
  }
}

export interface ShareOptions {
  /** Keep the show name, set names and performer labels (default true). Off: generic names. */
  names?: boolean;
}

export interface SharedShow {
  /** Valid project (new id), ready to play, view or save. */
  project: Project;
  /** Music file the author used: lets the viewer check a local file. */
  audioHint?: { name: string; duration: number };
  /** The author left names out. */
  anonymous: boolean;
}

// ---- base64url ---------------------------------------------------------------------------------
export function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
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
class Writer {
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
class Reader {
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

const q = (v: number) => Math.max(-MAX_COORD_Q, Math.min(MAX_COORD_Q, Math.round((Number.isFinite(v) ? v : 0) * QUANT)));

// ---- header ------------------------------------------------------------------------------------
type VenueCode = [0] | [1, number, number] | [2, number, number];
interface Header {
  /** schema version of the project the link was made from */
  sv: number;
  n?: string;
  v: VenueCode;
  /** sets: [counts, hold, name?] */
  s: [number, number, string?][];
  /** sections: [name, prefix, color] */
  g: [string, string, string][];
  /** performers: [label, section index, color?, instrument?] */
  f: [string, number, string?, string?][];
  /** quantized curve control points: [set, performer, x, y] (absolute) */
  k?: [number, number, number, number][];
  /** music: offset, countUnit, playIntro, segments, audio hint */
  m?: { o?: number; u?: 1 | 0.5; i?: 1; g: [number, number, number, number?][]; a?: [string, number] };
  sm?: number;
  e?: 1;
  /** names left out */
  x?: 1;
}

function venueCode(v: Venue): VenueCode {
  if (v.type === 'field') return [0];
  if (v.type === 'street') return [1, v.width, v.length];
  return [2, v.width, v.depth];
}
function venueFrom(c: unknown): Venue {
  if (!Array.isArray(c)) throw new ShareError('schema');
  if (c[0] === 0) return { type: 'field', variant: 'football' };
  if (c[0] === 1 && typeof c[1] === 'number' && typeof c[2] === 'number')
    return { type: 'street', width: c[1], length: c[2] };
  if (c[0] === 2 && typeof c[1] === 'number' && typeof c[2] === 'number')
    return { type: 'stage', width: c[1], depth: c[2] };
  throw new ShareError('schema');
}

/** Pack a project into the base64url text that goes after `#/v/`. */
export function encodeShare(p: Project, opts: ShareOptions = {}): string {
  const names = opts.names !== false;
  const secIdx = new Map(p.sections.map((s, i) => [s.id, i]));
  const secColor = (pf: Project['performers'][number]) => p.sections[secIdx.get(pf.section ?? '') ?? -1]?.color;
  const h: Header = {
    sv: SCHEMA_VERSION,
    v: venueCode(p.venue),
    s: p.sets.map((s, i) => {
      const row: [number, number, string?] = [i === 0 ? 0 : s.counts, s.hold || 0];
      if (names && s.name) row.push(s.name);
      return row;
    }),
    g: p.sections.map((s) => [names ? s.name : '', s.prefix, s.color]),
    f: p.performers.map((pf, i) => {
      const row: [string, number, string?, string?] = [
        names ? pf.label : '',
        secIdx.get(pf.section ?? '') ?? -1,
      ];
      const own = pf.color !== secColor(pf);
      if (own || pf.instrument) row.push(own ? pf.color : '');
      if (pf.instrument) row.push(pf.instrument);
      void i;
      return row;
    }),
  };
  if (names) h.n = p.name;
  else h.x = 1;
  if (p.sets[0]?.startMeasure && p.sets[0].startMeasure > 1) h.sm = p.sets[0].startMeasure;
  if (p.settings.easing === 'ease') h.e = 1;
  const k: NonNullable<Header['k']> = [];
  p.sets.forEach((s, si) =>
    p.performers.forEach((pf, pi) => {
      const pos = s.positions[pf.id];
      if (si > 0 && pos?.path === 'curve' && pos.ctrl) k.push([si, pi, q(pos.ctrl.x), q(pos.ctrl.y)]);
    }),
  );
  if (k.length) h.k = k;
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
  const w = new Writer();
  const { w: vw, h: vh } = venueSize(p.venue);
  const prev: { x: number; y: number }[] = p.performers.map(() => ({ x: q(vw / 2), y: q(vh / 2) }));
  p.sets.forEach((s, si) => {
    const cur = p.performers.map((pf, i) => {
      const pos = s.positions[pf.id];
      return pos ? { x: q(pos.x), y: q(pos.y) } : prev[i];
    });
    // all x deltas, then all y deltas: runs of similar numbers deflate better
    for (const axis of ['x', 'y'] as const)
      cur.forEach((c, i) => w.svar(c[axis] - (si === 0 ? 0 : prev[i][axis])));
    cur.forEach((c, i) => (prev[i] = c));
  });
  const head = strToU8(JSON.stringify(h));
  const hl = new Writer();
  hl.uvar(head.length);
  const body = Uint8Array.from(w.bytes);
  const out = new Uint8Array(1 + hl.bytes.length + head.length + body.length);
  out[0] = SHARE_FORMAT;
  out.set(hl.bytes, 1);
  out.set(head, 1 + hl.bytes.length);
  out.set(body, 1 + hl.bytes.length + head.length);
  return toBase64Url(deflateSync(out, { level: 9, mem: 12 }));
}

const COLOR = /^#[0-9a-fA-F]{6}$/;
const color = (v: unknown, fallback = '#8888aa') => (typeof v === 'string' && COLOR.test(v) ? v : fallback);
const text = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');
const posInt = (v: unknown, hi: number, dflt: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(0, Math.round(v))) : dflt;

/** Unpack and validate. Throws ShareError / ImportError (never returns unchecked data). */
export function decodeShare(data: string): SharedShow {
  const packed = fromBase64Url(data);
  let raw: Uint8Array;
  try {
    // a fixed output buffer: a bomb cannot grow it, it just fills it
    raw = inflateSync(packed, { out: new Uint8Array(MAX_INFLATED + 1) });
  } catch {
    throw new ShareError('corrupt');
  }
  if (raw.length > MAX_INFLATED) throw new ShareError('tooBig');
  if (raw[0] !== SHARE_FORMAT) throw new ShareError(raw[0] > SHARE_FORMAT ? 'newer' : 'corrupt');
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
  const nP = h.f.length;
  const nS = h.s.length;
  if (nP > MAX_PERFORMERS || nS > MAX_SETS || nS < 1 || nP * nS > MAX_CELLS) throw new ShareError('tooBig');
  // the body must hold exactly 2 numbers per performer and set: refuse before allocating anything big
  if (raw.length - r.pos < nP * nS * 2) throw new ShareError('corrupt');

  const anonymous = h.x === 1;
  const venue = venueFrom(h.v);
  const sections = h.g.slice(0, 200).map((g, i) => ({
    id: `s${i}`,
    name: text(Array.isArray(g) ? g[0] : '', 60) || `${i + 1}`,
    prefix: text(Array.isArray(g) ? g[1] : '', 3),
    color: color(Array.isArray(g) ? g[2] : undefined),
  }));
  const performers = h.f.map((f, i) => {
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
    return pf;
  });
  const sets = h.s.map((s, i) => {
    const row = Array.isArray(s) ? s : [];
    return {
      id: `t${i}`,
      name: text(row[2], 100) || `Set ${i + 1}`,
      counts: i === 0 ? 16 : posInt(row[0], 999, 16),
      hold: posInt(row[1], 999, 0),
      ...(i === 0 && typeof h.sm === 'number' && h.sm > 1 ? { startMeasure: posInt(h.sm, 9999, 1) } : {}),
      positions: {} as Project['sets'][number]['positions'],
    };
  });
  const cur = performers.map(() => ({ x: 0, y: 0 }));
  sets.forEach((s, si) => {
    for (const axis of ['x', 'y'] as const)
      for (let i = 0; i < nP; i++) {
        cur[i][axis] += r.svar();
        if (Math.abs(cur[i][axis]) > MAX_COORD_Q) throw new ShareError('schema');
      }
    performers.forEach((pf, i) => (s.positions[pf.id] = { x: cur[i].x / QUANT, y: cur[i].y / QUANT }));
    void si;
  });
  if (Array.isArray(h.k))
    for (const kk of h.k.slice(0, MAX_CELLS)) {
      if (!Array.isArray(kk) || kk.length < 4 || !kk.every((n) => typeof n === 'number' && Number.isFinite(n)))
        continue;
      const pos = sets[kk[0]]?.positions[performers[kk[1]]?.id];
      if (pos && kk[0] > 0 && Math.abs(kk[2]) <= MAX_COORD_Q && Math.abs(kk[3]) <= MAX_COORD_Q) {
        pos.path = 'curve';
        pos.ctrl = { x: kk[2] / QUANT, y: kk[3] / QUANT };
      }
    }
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
    venue,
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
    },
  });
  const a = m?.a;
  const audioHint =
    Array.isArray(a) && typeof a[0] === 'string' && typeof a[1] === 'number' && Number.isFinite(a[1])
      ? { name: a[0].slice(0, 120), duration: Math.max(0, Math.min(1e5, a[1])) }
      : undefined;
  return { project, audioHint, anonymous };
}

// ---- URLs --------------------------------------------------------------------------------------
/** Link to the viewer. `performer` (an id of the decoded project, `p<index>`) opens straight on that performer. */
export function shareUrl(data: string, base: string, performer?: string): string {
  return `${base.replace(/#.*$/, '')}#/v/${data}${performer ? `?p=${encodeURIComponent(performer)}` : ''}`;
}

/** Id the decoded project gives performer number `index` (the `?p=` value). */
export const performerLinkId = (index: number) => `p${index}`;

export interface ShareHash {
  data: string;
  performer?: string;
}
/** Parse `#/v/<data>[?p=<id>]`. Returns undefined when it is not a share link. */
export function parseShareHash(hash: string): ShareHash | undefined {
  const m = /^#?\/v\/([^?#]*)(?:\?(.*))?$/.exec(hash);
  if (!m) return undefined;
  let performer: string | undefined;
  if (m[2]) {
    try {
      const p = new URLSearchParams(m[2]).get('p');
      if (p && /^p\d{1,5}$/.test(p)) performer = p;
    } catch {
      /* ignore a malformed query */
    }
  }
  return { data: m[1], performer };
}

/** Stable key of a show (for "remember who I am"): hash of the data part. */
export function showKey(data: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < data.length; i++) {
    h1 = Math.imul(h1 ^ data.charCodeAt(i), 16777619);
    h2 = (Math.imul(h2, 33) + data.charCodeAt(i)) | 0;
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}${data.length.toString(36)}`;
}
