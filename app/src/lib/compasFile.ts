import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import { migrateProject, SCHEMA_VERSION, venueSize, type Project } from './model';
import { sanitizeSegments } from './tempo';
import { MAX_COORD, MAX_COUNTS, MAX_PERFORMERS, MAX_SETS } from './sanitize';
import type { StoredTemplate } from './storage';
import { sanitizeBands, portablePiece, type Band } from './bands';

/** `.compas` = a zip with `project.json` ({format, version, project}) and optionally `audio/<file>`. */
export const COMPAS_EXT = '.compas';
export const COMPAS_MIME = 'application/x-compas+zip';
export const FORMAT = 'compas';

export interface ImportLimits {
  /** Size of the archive itself. */
  maxFile: number;
  /** Everything unzipped together (the zip-bomb cap). */
  maxUncompressed: number;
  maxJson: number;
  maxEntries: number;
}
export const DEFAULT_LIMITS: ImportLimits = {
  maxFile: 520 * 1024 * 1024,
  maxUncompressed: 600 * 1024 * 1024,
  maxJson: 32 * 1024 * 1024,
  maxEntries: 8,
};

export type ImportErrorCode = 'notZip' | 'noProject' | 'badJson' | 'schema' | 'newer' | 'tooBig' | 'tooMany';
export class ImportError extends Error {
  constructor(readonly code: ImportErrorCode) {
    super(code);
  }
}

export interface AudioPayload {
  name: string;
  type: string;
  bytes: Uint8Array;
}
export interface Unpacked {
  project: Project;
  audio?: AudioPayload;
  /** The author's custom shape templates (optional `templates.json`), already sanitized. */
  templates?: StoredTemplate[];
  /** Band(s) the show was made from (optional `band.json`), sanitized; pieces carry no audio. */
  bands?: Band[];
  /** The author made the file for students: open it in the viewer by default (a hint, nothing more). */
  mode?: 'viewer';
}

export const MAX_TEMPLATES = 200;
const MAX_TPL_STROKES = 60;
const MAX_TPL_PTS = 2000;
const MAX_TPL_JSON = 4 * 1024 * 1024;

// eslint-disable-next-line no-control-regex
const safeName = (n: string) => n.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(0, 120) || 'audio';

/** Zip a project (and its audio). The audio is stored, not deflated: it is already compressed. */
export function packCompas(
  project: Project,
  audio?: AudioPayload,
  templates?: StoredTemplate[],
  bands?: Band[],
  viewer = false,
): Uint8Array {
  const doc = { format: FORMAT, version: SCHEMA_VERSION, ...(viewer ? { mode: 'viewer' } : {}), project };
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 | 6 }]> = {
    'project.json': [strToU8(JSON.stringify(doc)), { level: 6 }],
  };
  if (templates?.length)
    files['templates.json'] = [
      strToU8(JSON.stringify({ format: FORMAT, templates: templates.slice(0, MAX_TEMPLATES) })),
      { level: 6 },
    ];
  if (bands?.length)
    files['band.json'] = [
      strToU8(
        JSON.stringify({
          format: 'compasband',
          version: 2,
          bands: bands.slice(0, 20).map((b) => ({ ...b, pieces: b.pieces?.map((p) => portablePiece(p)) })),
        }),
      ),
      { level: 6 },
    ];
  if (audio) files[`audio/${safeName(audio.name)}`] = [audio.bytes, { level: 0 }];
  return zipSync(files);
}

const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Copy of parsed JSON without the keys that could reach Object.prototype (`__proto__`, `constructor`, `prototype`). */
export function stripUnsafeKeys(v: unknown, depth = 0): unknown {
  if (depth > 12) throw new ImportError('schema');
  if (Array.isArray(v)) return v.map((x) => stripUnsafeKeys(x, depth + 1));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (!BAD_KEYS.has(k)) out[k] = stripUnsafeKeys(x, depth + 1);
    return out;
  }
  return v;
}
const int = (v: unknown, lo: number, hi: number, dflt: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt;
const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : v);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** Throws ImportError('schema') unless `raw` looks like a project; returns it migrated to the current schema. */
export function validateProject(input: unknown): Project {
  const raw = stripUnsafeKeys(input);
  if (!isObj(raw)) throw new ImportError('schema');
  const ver = raw.schemaVersion;
  if (ver !== undefined && !num(ver)) throw new ImportError('schema');
  if (num(ver) && (ver as number) > SCHEMA_VERSION) throw new ImportError('newer');
  if (typeof raw.id !== 'string' || !raw.id || raw.id.length > 100) throw new ImportError('schema');
  if (typeof raw.name !== 'string') throw new ImportError('schema');
  const venue = raw.venue;
  if (!isObj(venue)) throw new ImportError('schema');
  const okVenue =
    (venue.type === 'field' && venue.variant === 'football') ||
    (venue.type === 'street' && num(venue.width) && num(venue.length)) ||
    (venue.type === 'stage' && num(venue.width) && num(venue.depth));
  if (!okVenue) throw new ImportError('schema');
  const { w, h } = venueSize(venue as unknown as Project['venue']);
  if (w <= 0 || h <= 0 || w > 100000 || h > 100000) throw new ImportError('schema');
  if (!Array.isArray(raw.performers) || !Array.isArray(raw.sets)) throw new ImportError('schema');
  if (raw.performers.length > MAX_PERFORMERS || raw.sets.length > MAX_SETS) throw new ImportError('tooMany');
  for (const pf of raw.performers) {
    if (
      !isObj(pf) ||
      typeof pf.id !== 'string' ||
      typeof pf.label !== 'string' ||
      typeof pf.color !== 'string'
    )
      throw new ImportError('schema');
    pf.label = clip(pf.label, 60);
    if (pf.name !== undefined) pf.name = typeof pf.name === 'string' ? clip(pf.name, 60) : undefined;
  }
  if (raw.bandId !== undefined && !(typeof raw.bandId === 'string' && raw.bandId.length <= 100))
    delete raw.bandId;
  for (const s of raw.sets) {
    if (!isObj(s) || typeof s.id !== 'string' || !isObj(s.positions)) throw new ImportError('schema');
    s.counts = int(s.counts, 1, MAX_COUNTS, 16);
    s.hold = int(s.hold, 0, MAX_COUNTS, 0);
    s.name = typeof s.name === 'string' ? s.name.slice(0, 100) : '';
    for (const pos of Object.values(s.positions)) {
      if (!isObj(pos) || !num(pos.x) || !num(pos.y)) throw new ImportError('schema');
      if (Math.abs(pos.x as number) > MAX_COORD || Math.abs(pos.y as number) > MAX_COORD)
        throw new ImportError('schema');
      const c = pos.ctrl;
      if (
        c !== undefined &&
        !(
          isObj(c) &&
          num(c.x) &&
          num(c.y) &&
          Math.abs(c.x as number) <= MAX_COORD &&
          Math.abs(c.y as number) <= MAX_COORD
        )
      ) {
        delete pos.ctrl;
        delete pos.path;
      }
      if (pos.path !== undefined && pos.path !== 'curve' && pos.path !== 'straight') delete pos.path;
      if (
        pos.facing !== undefined &&
        pos.facing !== 'move' &&
        pos.facing !== 'front' &&
        pos.facing !== 'back'
      )
        delete pos.facing;
    }
  }
  if (new Set(raw.performers.map((x) => (x as { id: string }).id)).size !== raw.performers.length)
    throw new ImportError('schema');
  if (isObj(raw.settings) && typeof raw.settings.autoFacing !== 'boolean') delete raw.settings.autoFacing;
  const now = Date.now();
  const m = raw.music;
  const music = isObj(m)
    ? {
        ...m,
        offset:
          typeof m.offset === 'number' && Number.isFinite(m.offset)
            ? Math.min(1e5, Math.max(0, m.offset))
            : 0,
        countUnit: m.countUnit === 0.5 ? 0.5 : 1,
        segments: sanitizeSegments(
          Array.isArray(m.segments) ? (m.segments as never[]).filter(isObj) : undefined,
        ),
      }
    : undefined;
  const p = {
    ...raw,
    name: (raw.name as string).slice(0, 200),
    ...(music ? { music } : {}),
    createdAt: num(raw.createdAt) ? raw.createdAt : now,
    updatedAt: num(raw.updatedAt) ? raw.updatedAt : now,
    sections: Array.isArray(raw.sections) ? raw.sections : [],
  } as unknown as Project;
  return migrateProject(p);
}

/** Read and validate a `.compas` archive. Never allocates more than `limits` says. */
export function unpackCompas(bytes: Uint8Array, limits: ImportLimits = DEFAULT_LIMITS): Unpacked {
  if (bytes.length > limits.maxFile) throw new ImportError('tooBig');
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new ImportError('notZip');
  let total = 0;
  let entries = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter(f) {
        entries++;
        if (entries > limits.maxEntries) throw new ImportError('tooMany');
        total += f.originalSize;
        if (total > limits.maxUncompressed) throw new ImportError('tooBig');
        if (f.name === 'project.json' && f.originalSize > limits.maxJson) throw new ImportError('tooBig');
        if ((f.name === 'templates.json' || f.name === 'band.json') && f.originalSize > MAX_TPL_JSON)
          return false;
        return (
          f.name === 'project.json' ||
          f.name === 'templates.json' ||
          f.name === 'band.json' ||
          f.name.startsWith('audio/')
        );
      },
    });
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError('notZip');
  }
  // the headers can lie: check what really came out
  let real = 0;
  for (const f of Object.values(files)) real += f.length;
  if (real > limits.maxUncompressed) throw new ImportError('tooBig');
  const json = files['project.json'];
  if (!json) throw new ImportError('noProject');
  let doc: unknown;
  try {
    doc = JSON.parse(strFromU8(json));
  } catch {
    throw new ImportError('badJson');
  }
  if (!isObj(doc) || (doc.format !== undefined && doc.format !== FORMAT)) throw new ImportError('schema');
  if (typeof doc.version === 'number' && doc.version > SCHEMA_VERSION) throw new ImportError('newer');
  // a bare project is accepted too (older files, hand made)
  const project = validateProject(isObj(doc.project) ? doc.project : doc);
  const audioKey = Object.keys(files).find((k) => k.startsWith('audio/') && files[k].length > 0);
  let audio: AudioPayload | undefined;
  if (audioKey) {
    const name = project.music?.audio?.name ?? audioKey.slice(6);
    audio = { name, type: project.music?.audio?.type || 'audio/mpeg', bytes: files[audioKey] };
  }
  return {
    project,
    audio,
    templates: parseTemplates(files['templates.json']),
    bands: parseBands(files['band.json']),
    ...(doc.mode === 'viewer' ? { mode: 'viewer' as const } : {}),
  };
}

const pts = (v: unknown, budget: { n: number }) => {
  if (!Array.isArray(v)) return [];
  const out: { x: number; y: number }[] = [];
  for (const p of v) {
    if (budget.n <= 0) break;
    if (isObj(p) && num(p.x) && num(p.y)) {
      out.push({
        x: Math.max(-MAX_COORD, Math.min(MAX_COORD, p.x as number)),
        y: Math.max(-MAX_COORD, Math.min(MAX_COORD, p.y as number)),
      });
      budget.n--;
    }
  }
  return out;
};

/** Sanitize a list of templates from a file: capped counts and sizes, only known fields. Never throws. */
export function sanitizeTemplates(raw: unknown): StoredTemplate[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: StoredTemplate[] = [];
  const seen = new Set<string>();
  for (const r of list.slice(0, MAX_TEMPLATES)) {
    if (!isObj(r) || typeof r.id !== 'string' || !r.id || r.id.length > 100 || seen.has(r.id)) continue;
    const budget = { n: MAX_TPL_PTS };
    const strokes = Array.isArray(r.strokes)
      ? r.strokes
          .slice(0, MAX_TPL_STROKES)
          .filter(isObj)
          .map((s) => ({ pts: pts(s.pts, budget), ...(s.closed === true ? { closed: true } : {}) }))
          .filter((s) => s.pts.length > 0)
      : [];
    const points = pts(r.points, budget);
    if (!strokes.length && points.length < 2) continue;
    const outline = pts(r.outline, budget);
    seen.add(r.id);
    out.push({
      id: r.id,
      name: String(clip(r.name, 60) || 'Template'),
      ...(strokes.length ? { strokes } : { points }),
      ...(outline.length > 2 ? { outline } : {}),
      aspect:
        num(r.aspect) && (r.aspect as number) > 0.05 && (r.aspect as number) < 20 ? (r.aspect as number) : 1,
      group: 'custom',
      createdAt: num(r.createdAt) ? (r.createdAt as number) : Date.now(),
    });
  }
  return out;
}

function parseTemplates(bytes?: Uint8Array): StoredTemplate[] | undefined {
  if (!bytes || !bytes.length) return undefined;
  try {
    const doc = stripUnsafeKeys(JSON.parse(strFromU8(bytes)));
    const list = sanitizeTemplates(isObj(doc) ? doc.templates : doc);
    return list.length ? list : undefined;
  } catch {
    return undefined; // templates are optional: a bad file never blocks the project
  }
}

function parseBands(bytes?: Uint8Array): Band[] | undefined {
  if (!bytes || !bytes.length) return undefined;
  try {
    const doc = JSON.parse(strFromU8(bytes));
    const list = sanitizeBands(isObj(doc) ? doc.bands : doc).map((b) => ({
      ...b,
      pieces: b.pieces?.map((p) => portablePiece(p, true)),
    })) as Band[];
    return list.length ? list : undefined;
  } catch {
    return undefined; // band info is optional: a bad file never blocks the project
  }
}

/** Plain JSON of a project, for debugging (no audio). */
export const projectJson = (p: Project): string =>
  JSON.stringify({ format: FORMAT, version: SCHEMA_VERSION, project: p }, null, 2);

/** File name for a project: letters, digits, dashes. */
export function exportName(p: Project, ext = COMPAS_EXT): string {
  const base = p.name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${base || 'compas'}${ext}`;
}
