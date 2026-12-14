import {
  createProject,
  newId,
  venueSize,
  type Music,
  type Performer,
  type Project,
  type Section,
  type Venue,
} from './model';
import { sanitizeSegments } from './tempo';
import { nextLabelNumber, placeBlock } from './placement';
import { presetById } from './presets';
import { defaultRegion } from './viewport';
import type { ProjectCommand } from './commands';
import type { Pt } from './geometry';

/**
 * A band ("banda") = a roster (musicians per instrument, optional named members) plus a repertoire of
 * pieces ("obras": one audio file and its tempo map each). Pure logic: no storage, no DOM.
 */
export interface BandEntry {
  /** Instrument id: a preset id (also the section id) or a custom slug. */
  instrument: string;
  count: number;
  sectionName?: string;
  prefix?: string;
  color?: string;
}

export interface BandMember {
  label?: string;
  name: string;
  instrument: string;
}

export interface BandAudio {
  name: string;
  size: number;
  duration: number;
  type: string;
}

export interface BandPiece {
  id: string;
  title: string;
  composer?: string;
  /** Key of the audio in the file store. Shared (never copied) with projects that use the piece. */
  audioId?: string;
  audio?: BandAudio;
  /** Tempo map: same fields as a project's music, without audio. */
  music: Pick<Music, 'offset' | 'countUnit' | 'segments'>;
}

export interface Band {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  entries: BandEntry[];
  members?: BandMember[];
  pieces?: BandPiece[];
}

export const MAX_BAND_TOTAL = 300;
export const MAX_BANDS = 100;
export const MAX_BAND_ENTRIES = 40;
export const MAX_BAND_MEMBERS = 300;
export const MAX_BAND_PIECES = 100;

export type NameOf = (instrument: string) => string;

// ---- sanitizing (never throws) ---------------------------------------------------------------------------------
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const COLOR = /^#[0-9a-fA-F]{6}$/;
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const ID = /^[A-Za-z0-9._-]{1,100}$/;

/** Names that are special on plain objects: never used as an id or an instrument key. */
const RESERVED = new Set(['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty']);

function cleanId(v: unknown): string {
  return typeof v === 'string' && ID.test(v) && !RESERVED.has(v) ? v : newId();
}

function cleanPiece(r: unknown): BandPiece | undefined {
  if (!isObj(r)) return undefined;
  const mu = isObj(r.music) ? r.music : {};
  const piece: BandPiece = {
    id: cleanId(r.id),
    title: str(r.title, 100) || 'Obra',
    music: {
      offset: fin(mu.offset) ? Math.min(1e5, Math.max(0, mu.offset)) : 0,
      countUnit: mu.countUnit === 0.5 ? 0.5 : 1,
      segments: sanitizeSegments(
        Array.isArray(mu.segments) ? (mu.segments as never[]).filter(isObj) : undefined,
      ),
    },
  };
  const composer = str(r.composer, 100);
  if (composer) piece.composer = composer;
  if (typeof r.audioId === 'string' && ID.test(r.audioId) && !RESERVED.has(r.audioId))
    piece.audioId = r.audioId;
  if (isObj(r.audio) && fin(r.audio.duration)) {
    piece.audio = {
      name: str(r.audio.name, 120) || 'audio',
      size: fin(r.audio.size) ? Math.max(0, r.audio.size) : 0,
      duration: Math.min(1e5, Math.max(0, r.audio.duration)),
      type: str(r.audio.type, 60) || 'audio/mpeg',
    };
  }
  return piece;
}

/** One band from untrusted data: only known fields, strings clipped, total musicians capped. Undefined when unusable. */
export function sanitizeBand(raw: unknown): Band | undefined {
  if (!isObj(raw)) return undefined;
  const entries: BandEntry[] = [];
  let total = 0;
  const seen = new Set<string>();
  for (const e of (Array.isArray(raw.entries) ? raw.entries : []).slice(0, MAX_BAND_ENTRIES * 2)) {
    if (!isObj(e) || entries.length >= MAX_BAND_ENTRIES) continue;
    const instrument = str(e.instrument, 40);
    if (!instrument || RESERVED.has(instrument) || seen.has(instrument)) continue;
    let count = fin(e.count) ? Math.round(e.count) : 0;
    count = Math.max(0, Math.min(MAX_BAND_TOTAL - total, count));
    seen.add(instrument);
    total += count;
    const out: BandEntry = { instrument, count };
    const sn = str(e.sectionName, 60);
    if (sn) out.sectionName = sn;
    const pf = str(e.prefix, 4);
    if (pf) out.prefix = pf;
    if (typeof e.color === 'string' && COLOR.test(e.color)) out.color = e.color;
    entries.push(out);
  }
  const members: BandMember[] = [];
  for (const m of (Array.isArray(raw.members) ? raw.members : []).slice(0, MAX_BAND_MEMBERS)) {
    if (!isObj(m)) continue;
    const name = str(m.name, 60);
    const instrument = str(m.instrument, 40);
    if (!name || !instrument) continue;
    const label = str(m.label, 8);
    members.push({ ...(label ? { label } : {}), name, instrument });
  }
  const pieces: BandPiece[] = [];
  const pids = new Set<string>();
  for (const p of (Array.isArray(raw.pieces) ? raw.pieces : []).slice(0, MAX_BAND_PIECES)) {
    const piece = cleanPiece(p);
    if (!piece || pids.has(piece.id)) continue;
    pids.add(piece.id);
    pieces.push(piece);
  }
  const now = Date.now();
  return {
    id: cleanId(raw.id),
    name: str(raw.name, 80) || 'Banda',
    createdAt: fin(raw.createdAt) ? raw.createdAt : now,
    updatedAt: fin(raw.updatedAt) ? raw.updatedAt : now,
    entries,
    ...(members.length ? { members } : {}),
    ...(pieces.length ? { pieces } : {}),
  };
}

/** A list of bands from untrusted data (deduped by id, capped). */
export function sanitizeBands(raw: unknown): Band[] {
  const out: Band[] = [];
  const ids = new Set<string>();
  for (const r of (Array.isArray(raw) ? raw : []).slice(0, MAX_BANDS)) {
    const b = sanitizeBand(r);
    if (b && !ids.has(b.id)) {
      ids.add(b.id);
      out.push(b);
    }
  }
  return out;
}

// ---- basic helpers --------------------------------------------------------------------------------------------
export const bandTotal = (b: Pick<Band, 'entries'>): number => b.entries.reduce((n, e) => n + e.count, 0);

export function emptyBand(name: string, now = Date.now()): Band {
  return { id: newId(), name: name.trim() || 'Banda', createdAt: now, updatedAt: now, entries: [] };
}

/** The project section an entry stands for. */
export function entrySection(e: BandEntry, nameOf: NameOf): Section {
  const preset = presetById(e.instrument);
  return {
    id: e.instrument,
    name: e.sectionName?.trim() || nameOf(e.instrument),
    prefix: e.prefix?.trim() || preset?.prefix || 'P',
    color: e.color || preset?.color || '#ffffff',
  };
}

/** Members of an instrument that fit in `count` spots, in order. */
export function membersFor(b: Band, instrument: string, count: number): BandMember[] {
  return (b.members ?? []).filter((m) => m.instrument === instrument).slice(0, count);
}

/** Entries of a band, resized so that the named members fit (a band with 3 names for 2 spots gets 3 spots). */
export function growToMembers(b: Band): Band {
  const need = new Map<string, number>();
  for (const m of b.members ?? []) need.set(m.instrument, (need.get(m.instrument) ?? 0) + 1);
  const entries = b.entries.map((e) => ({ ...e, count: Math.max(e.count, need.get(e.instrument) ?? 0) }));
  return { ...b, entries };
}

/** Parse "Ana\nLuis, Marta" style text into names (one per line; trims, drops empties and repeats of the same line). */
export function parseNames(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().slice(0, 60))
    .filter(Boolean)
    .slice(0, MAX_BAND_MEMBERS);
}

// ---- creating a project from a band ---------------------------------------------------------------------------
/**
 * Performers and sections of a band, placed as one non-overlapping block per section.
 * Labels are prefix + 1..n; named members fill the first spots of their instrument (a member's own label wins).
 */
export function buildFromBand(
  band: Band,
  venue: Venue,
  nameOf: NameOf,
): { sections: Section[]; performers: Performer[]; points: Pt[] } {
  const { w, h } = venueSize(venue);
  const region = defaultRegion(venue);
  const center = { x: region.x + region.w / 2, y: Math.min(h, Math.max(0, region.y + region.h / 2)) };
  const sections: Section[] = [];
  const performers: Performer[] = [];
  const points: Pt[] = [];
  for (const e of band.entries) {
    if (e.count < 1) continue;
    const sec = entrySection(e, nameOf);
    sections.push(sec);
    const pts = placeBlock(e.count, center, points, 2, 2, { w, h });
    const people = membersFor(band, e.instrument, e.count);
    for (let i = 0; i < e.count; i++) {
      const person = people[i];
      const pf: Performer = {
        id: newId(),
        label: person?.label || `${sec.prefix}${i + 1}`,
        instrument: e.instrument,
        section: sec.id,
        color: sec.color,
      };
      if (person) pf.name = person.name;
      performers.push(pf);
      points.push(pts[i]);
    }
  }
  return { sections, performers, points };
}

export function projectFromBand(
  band: Band,
  name: string,
  venue: Venue,
  nameOf: NameOf,
  piece?: BandPiece,
): Project {
  const p = createProject(name, venue);
  const { sections, performers, points } = buildFromBand(band, venue, nameOf);
  p.sections = sections;
  p.performers = performers;
  p.sets[0].positions = Object.fromEntries(
    performers.map((pf, i) => [pf.id, { x: points[i].x, y: points[i].y }]),
  );
  p.bandId = band.id;
  if (piece) applyPieceToProject(p, piece);
  return p;
}

/** Copy a piece's tempo map and audio reference into a project. The audio bytes stay shared (same audioId). */
export function applyPieceToProject(p: Project, piece: BandPiece): void {
  const m: Music = {
    offset: piece.music.offset,
    countUnit: piece.music.countUnit,
    segments: structuredClone(piece.music.segments),
  };
  if (piece.audioId && piece.audio) {
    m.audioId = piece.audioId;
    m.audio = { ...piece.audio };
  }
  p.music = m;
  p.settings.tempo = m.segments[0].bpm;
}

// ---- saving a band from a project ---------------------------------------------------------------------------
/** Band entries (and named members) of the performers of a project. Counts are capped at the band total limit. */
export function bandFromProject(p: Project, name: string, now = Date.now()): Band {
  const entries: BandEntry[] = [];
  let total = 0;
  const members: BandMember[] = [];
  for (const sec of p.sections) {
    const pfs = p.performers.filter((x) => x.section === sec.id);
    if (!pfs.length || entries.length >= MAX_BAND_ENTRIES) continue;
    const count = Math.min(pfs.length, MAX_BAND_TOTAL - total);
    if (count < 1) break;
    total += count;
    entries.push({ instrument: sec.id, count, sectionName: sec.name, prefix: sec.prefix, color: sec.color });
    pfs.slice(0, count).forEach((pf, i) => {
      if (pf.name)
        members.push({
          ...(pf.label !== `${sec.prefix}${i + 1}` ? { label: pf.label } : {}),
          name: pf.name,
          instrument: sec.id,
        });
    });
  }
  const b = emptyBand(name, now);
  b.entries = entries;
  if (members.length) b.members = members.slice(0, MAX_BAND_MEMBERS);
  return b;
}

// ---- applying a band to a project ---------------------------------------------------------------------------
export interface DiffRow {
  instrument: string;
  have: number;
  want: number;
  add: number;
  remove: number;
}
export interface BandDiff {
  rows: DiffRow[];
  addTotal: number;
  removeTotal: number;
}

/** What it takes to make a project match a band: performers to add, and extras that exist only in the project. */
export function diffBand(p: Pick<Project, 'performers' | 'sections'>, band: Band): BandDiff {
  const rows: DiffRow[] = [];
  const known = new Set<string>();
  for (const e of band.entries) {
    known.add(e.instrument);
    const have = p.performers.filter((x) => x.section === e.instrument).length;
    rows.push({
      instrument: e.instrument,
      have,
      want: e.count,
      add: Math.max(0, e.count - have),
      remove: Math.max(0, have - e.count),
    });
  }
  for (const sec of p.sections) {
    if (known.has(sec.id)) continue;
    const have = p.performers.filter((x) => x.section === sec.id).length;
    if (have) rows.push({ instrument: sec.id, have, want: 0, add: 0, remove: have });
  }
  return {
    rows,
    addTotal: rows.reduce((n, r) => n + r.add, 0),
    removeTotal: rows.reduce((n, r) => n + r.remove, 0),
  };
}

/** Deep copy that also works on Svelte state proxies (structuredClone does not). */
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

interface Snapshot {
  performers: Performer[];
  sections: Section[];
  positions: Record<string, Project['sets'][number]['positions']>;
  bandId: string | undefined;
}

/**
 * One undo step: add the performers a band needs (never touches existing ones unless `removeExtras`, which drops
 * the highest-numbered performers of oversized sections and the sections the band does not have).
 * New ones are placed as blocks near the middle without touching what is in `setId`.
 */
export function applyBandCommand(
  band: Band,
  nameOf: NameOf,
  opts: { removeExtras?: boolean; setId?: string } = {},
): ProjectCommand & { added: string[] } {
  let snap: Snapshot | undefined;
  const cmd: ProjectCommand & { added: string[] } = {
    label: 'applyBand',
    added: [],
    apply(p) {
      snap = {
        performers: plain(p.performers),
        sections: plain(p.sections),
        positions: Object.fromEntries(p.sets.map((s) => [s.id, plain(s.positions)])),
        bandId: p.bandId,
      };
      cmd.added = [];
      const ref = p.sets.find((s) => s.id === opts.setId) ?? p.sets[0];
      const { w, h } = venueSize(p.venue);
      const region = defaultRegion(p.venue);
      const center = { x: region.x + region.w / 2, y: Math.min(h, Math.max(0, region.y + region.h / 2)) };
      const taken: Pt[] = Object.values(ref.positions).map((q) => ({ x: q.x, y: q.y }));
      const known = new Set<string>();
      for (const e of band.entries) {
        known.add(e.instrument);
        let sec = p.sections.find((s) => s.id === e.instrument);
        const mine = () => p.performers.filter((x) => x.section === e.instrument);
        const have = mine().length;
        if (have > e.count && opts.removeExtras) {
          const drop = mine().slice(e.count);
          dropPerformers(p, new Set(drop.map((x) => x.id)));
        }
        const need = e.count - mine().length;
        if (need > 0) {
          if (!sec) {
            sec = entrySection(e, nameOf);
            p.sections.push(sec);
          }
          const start = nextLabelNumber(
            mine().map((x) => x.label),
            sec.prefix,
          );
          const pts = placeBlock(need, center, taken, 2, 2, { w, h });
          const people = membersFor(band, e.instrument, e.count);
          const startIdx = mine().length;
          for (let i = 0; i < need; i++) {
            const person = people[startIdx + i];
            const labelTaken = person?.label && p.performers.some((x) => x.label === person.label);
            const pf: Performer = {
              id: newId(),
              label: person?.label && !labelTaken ? person.label : `${sec.prefix}${start + i}`,
              instrument: e.instrument,
              section: sec.id,
              color: sec.color,
            };
            if (person) pf.name = person.name;
            p.performers.push(pf);
            cmd.added.push(pf.id);
            for (const s of p.sets) s.positions[pf.id] = { x: pts[i].x, y: pts[i].y };
            taken.push(pts[i]);
          }
        }
        // names for spots that still have none (in order)
        const people = membersFor(band, e.instrument, e.count);
        mine().forEach((pf, i) => {
          if (!pf.name && people[i]) pf.name = people[i].name;
        });
      }
      if (opts.removeExtras) {
        for (const sec of [...p.sections]) {
          if (known.has(sec.id)) continue;
          dropPerformers(p, new Set(p.performers.filter((x) => x.section === sec.id).map((x) => x.id)));
          p.sections = p.sections.filter((s) => s.id !== sec.id);
        }
      }
      p.bandId = band.id;
    },
    revert(p) {
      if (!snap) return;
      p.performers = plain(snap.performers);
      p.sections = plain(snap.sections);
      for (const s of p.sets) if (snap.positions[s.id]) s.positions = plain(snap.positions[s.id]);
      if (snap.bandId === undefined) delete p.bandId;
      else p.bandId = snap.bandId;
    },
  };
  return cmd;
}

function dropPerformers(p: Project, ids: Set<string>) {
  if (!ids.size) return;
  p.performers = p.performers.filter((x) => !ids.has(x.id));
  for (const s of p.sets) for (const id of ids) delete s.positions[id];
}

/** Add or replace a piece in a band (by id). */
export function withPiece(b: Band, piece: BandPiece, now = Date.now()): Band {
  const pieces = [...(b.pieces ?? [])];
  const i = pieces.findIndex((x) => x.id === piece.id);
  if (i >= 0) pieces[i] = piece;
  else pieces.push(piece);
  return { ...b, pieces, updatedAt: now };
}

/** Merge imported bands into the ones we have: skip ids and names (case-insensitive) already there. */
export function mergeBandLists(
  have: Band[],
  incoming: Band[],
): { add: Band[]; remap: Record<string, string> } {
  const ids = new Set(have.map((b) => b.id));
  const byName = new Map(have.map((b) => [b.name.trim().toLowerCase(), b.id]));
  const add: Band[] = [];
  const remap: Record<string, string> = {};
  for (const b of incoming) {
    const n = b.name.trim().toLowerCase();
    if (ids.has(b.id)) continue;
    const same = byName.get(n);
    if (same) {
      remap[b.id] = same;
      continue;
    }
    add.push(b);
    ids.add(b.id);
    byName.set(n, b.id);
  }
  return { add, remap };
}

/** A piece without the local audio id (and optionally without the audio info), for files and sharing. */
export function portablePiece(p: BandPiece, dropInfo = false): BandPiece {
  const c = { ...p };
  delete c.audioId;
  if (dropInfo) delete c.audio;
  return c;
}
