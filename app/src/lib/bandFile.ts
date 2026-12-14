import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { sanitizeBands, portablePiece, MAX_BANDS, MAX_BAND_PIECES, type Band, type BandPiece } from './bands';
import { DEFAULT_LIMITS, ImportError, type AudioPayload, type ImportLimits } from './compasFile';

/**
 * `.compasband` = a zip with `band.json` ({format, version, bands}) and optionally `audio/<pieceId>` per piece.
 * A bare JSON file with the same document is read too (older, hand made). Never trusts sizes from the headers.
 */
export const BAND_EXT = '.compasband';
export const BAND_MIME = 'application/x-compasband+zip';
export const BAND_FORMAT = 'compasband';
export const BAND_VERSION = 2;
const MAX_BAND_JSON = 4 * 1024 * 1024;
const ENTRY = /^audio\/[A-Za-z0-9._-]{1,100}$/;

export interface BandUnpacked {
  bands: Band[];
  /** Audio by piece id (only pieces that had a file in the archive). */
  audio: Record<string, AudioPayload>;
}

/** A band as it travels: pieces keep their tempo map and info, never a local audio id. */
export function portableBand(b: Band): Band {
  return { ...b, pieces: b.pieces?.map((p) => portablePiece(p)) } as Band;
}

export function packBands(bands: Band[], audio: Record<string, AudioPayload> = {}): Uint8Array {
  const doc = { format: BAND_FORMAT, version: BAND_VERSION, bands: bands.map(portableBand) };
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 | 6 }]> = {
    'band.json': [strToU8(JSON.stringify(doc)), { level: 6 }],
  };
  for (const [pid, a] of Object.entries(audio)) files[`audio/${pid}`] = [a.bytes, { level: 0 }];
  return zipSync(files);
}

function readDoc(bytes: Uint8Array): Band[] {
  let doc: unknown;
  try {
    doc = JSON.parse(strFromU8(bytes));
  } catch {
    throw new ImportError('badJson');
  }
  if (!doc || typeof doc !== 'object') throw new ImportError('schema');
  const d = doc as Record<string, unknown>;
  if (d.format !== undefined && d.format !== BAND_FORMAT) throw new ImportError('schema');
  if (typeof d.version === 'number' && d.version > BAND_VERSION) throw new ImportError('newer');
  const bands = sanitizeBands(Array.isArray(d.bands) ? d.bands : Array.isArray(doc) ? doc : [d]);
  if (!bands.length) throw new ImportError('schema');
  return bands;
}

export function unpackBands(bytes: Uint8Array, limits: ImportLimits = DEFAULT_LIMITS): BandUnpacked {
  if (bytes.length > limits.maxFile) throw new ImportError('tooBig');
  if (bytes.length > 0 && (bytes[0] === 0x7b || bytes[0] === 0x5b)) {
    if (bytes.length > MAX_BAND_JSON) throw new ImportError('tooBig');
    return { bands: readDoc(bytes).map((b) => ({ ...b, pieces: b.pieces?.map(dropAudio) })), audio: {} };
  }
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new ImportError('notZip');
  let total = 0;
  let entries = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter(f) {
        entries++;
        if (entries > MAX_BANDS + MAX_BAND_PIECES * 4 + 1) throw new ImportError('tooMany');
        total += f.originalSize;
        if (total > limits.maxUncompressed) throw new ImportError('tooBig');
        if (f.name === 'band.json' && f.originalSize > MAX_BAND_JSON) throw new ImportError('tooBig');
        return f.name === 'band.json' || ENTRY.test(f.name);
      },
    });
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError('notZip');
  }
  let real = 0;
  for (const f of Object.values(files)) real += f.length;
  if (real > limits.maxUncompressed) throw new ImportError('tooBig');
  if (!files['band.json']) throw new ImportError('noProject');
  const bands = readDoc(files['band.json']);
  const audio: Record<string, AudioPayload> = {};
  for (const b of bands)
    b.pieces = b.pieces?.map((p) => {
      const bytesOf = files[`audio/${p.id}`];
      if (bytesOf?.length) {
        audio[p.id] = { name: p.audio?.name ?? p.title, type: p.audio?.type || 'audio/mpeg', bytes: bytesOf };
        return dropAudioId(p);
      }
      return dropAudio(p);
    });
  return { bands, audio };
}

const dropAudioId = (p: BandPiece) => portablePiece(p);
const dropAudio = (p: BandPiece) => portablePiece(p, true);

/** File name for a band export. */
export function bandFileName(b: Pick<Band, 'name'>): string {
  const base = b.name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${base || 'banda'}${BAND_EXT}`;
}
