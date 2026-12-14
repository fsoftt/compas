import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import {
  _resetDb,
  bandStore,
  getProject,
  idbBlobs,
  listProjects,
  peaksStore,
  saveProject,
  templateStore,
} from './storage';
import {
  deleteBandAndAudio,
  deletePieceAndAudio,
  deleteProjectAndAudio,
  isAudioUsed,
  loadAudio,
  releaseAudio,
  saveAudio,
} from './audioStore';
import { applyPieceToProject, emptyBand, type Band, type BandPiece } from './bands';
import { createProject, defaultVenue } from './model';
import { buildPeaks } from './peaks';
import { commitBandImport, commitImport, exportBands, mergeBands } from './projectIO';
import { packBands, unpackBands } from './bandFile';
import { runJob } from './jobs';
import { ImportError, packCompas, unpackCompas } from './compasFile';
import { zipSync, strToU8 } from 'fflate';

// no real Worker in tests: run the job inline
vi.mock('./jobClient', async () => {
  const { runJob } = await import('./jobs');
  return {
    startJob: (req: Parameters<typeof runJob>[0]) => ({ promise: runJob(req), cancel() {} }),
  };
});

beforeEach(async () => {
  await _resetDb();
  globalThis.indexedDB = new IDBFactory();
});

const piece = (id: string, audioId?: string): BandPiece => ({
  id,
  title: id,
  ...(audioId ? { audioId, audio: { name: `${id}.wav`, size: 3, duration: 2, type: 'audio/wav' } } : {}),
  music: { offset: 0, countUnit: 1, segments: [{ startMeasure: 1, bpm: 120, beatsPerMeasure: 4 }] },
});
const bandWith = (name: string, ...pieces: BandPiece[]): Band => ({
  ...emptyBand(name),
  entries: [{ instrument: 'trumpet', count: 2 }],
  pieces,
});
const projectUsing = (audioId: string) => {
  const p = createProject('P', defaultVenue('street'));
  p.music!.audioId = audioId;
  p.music!.audio = { name: 'a.wav', size: 3, duration: 2, type: 'audio/wav' };
  return p;
};
const put = (id: string) => saveAudio(id, new Blob(['abc'], { type: 'audio/wav' }));

describe('band store', () => {
  it('CRUD', async () => {
    const b = await bandStore.put(emptyBand('NGL'));
    expect((await bandStore.get(b.id))?.name).toBe('NGL');
    await bandStore.put({ ...b, name: 'NGL2' });
    expect((await bandStore.list()).map((x) => x.name)).toEqual(['NGL2']);
    await bandStore.delete(b.id);
    expect(await bandStore.list()).toEqual([]);
  });
});

describe('DB upgrade 3 -> 4', () => {
  it('keeps projects, templates, blobs and peaks, and adds bands', async () => {
    const old = await openDB('compas', 3, {
      upgrade(d) {
        const s = d.createObjectStore('projects', { keyPath: 'id' });
        s.createIndex('by-updated', 'updatedAt');
        d.createObjectStore('blobs');
        d.createObjectStore('peaks');
        d.createObjectStore('templates', { keyPath: 'id' });
      },
    });
    const p = createProject('Viejo', defaultVenue('field'), 5);
    await old.put('projects', p);
    await old.put('templates', {
      id: 't1',
      name: 'T',
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
      aspect: 1,
      group: 'custom',
      createdAt: 1,
    });
    await old.put('blobs', new Blob(['hi']), 'a.mp3');
    const peaks = buildPeaks(new Float32Array(44100), 44100);
    await old.put('peaks', peaks, 'a.mp3');
    old.close();

    expect((await listProjects()).map((x) => x.name)).toEqual(['Viejo']);
    expect((await getProject(p.id))?.venue.type).toBe('field');
    expect((await templateStore.list()).map((x) => x.id)).toEqual(['t1']);
    expect(await idbBlobs.get('a.mp3')).toBeDefined();
    expect((await peaksStore.get('a.mp3'))?.duration).toBeCloseTo(peaks.duration);
    expect(await bandStore.list()).toEqual([]);
    await bandStore.put(emptyBand('Nueva'));
    expect(await bandStore.list()).toHaveLength(1);
  });
});

describe('shared audio reference counting', () => {
  it('a project made from a piece shares the file; deleting the project keeps it', async () => {
    await put('audio-band-1');
    const b = await bandStore.put(bandWith('NGL', piece('p1', 'audio-band-1')));
    const proj = projectUsing('audio-band-1');
    applyPieceToProject(proj, b.pieces![0]);
    await saveProject(proj);
    expect(await isAudioUsed('audio-band-1')).toBe(true);
    await deleteProjectAndAudio(proj.id);
    expect(await loadAudio('audio-band-1')).toBeDefined();
  });
  it('deleting a piece keeps the file while a project uses it, then removes it with the project', async () => {
    await put('audio-x');
    await peaksStore.put('audio-x', buildPeaks(new Float32Array(44100), 44100));
    const b = await bandStore.put(bandWith('NGL', piece('p1', 'audio-x')));
    const proj = await saveProject(projectUsing('audio-x'));
    await deletePieceAndAudio(b.id, 'p1');
    expect((await bandStore.get(b.id))?.pieces).toEqual([]);
    expect(await loadAudio('audio-x')).toBeDefined();
    expect(await peaksStore.get('audio-x')).toBeDefined();
    await deleteProjectAndAudio(proj.id);
    expect(await loadAudio('audio-x')).toBeUndefined();
    expect(await peaksStore.get('audio-x')).toBeUndefined();
  });
  it('deleting an unused piece removes its file and peaks', async () => {
    await put('audio-y');
    await peaksStore.put('audio-y', buildPeaks(new Float32Array(44100), 44100));
    const b = await bandStore.put(bandWith('NGL', piece('p1', 'audio-y')));
    await deletePieceAndAudio(b.id, 'p1');
    expect(await loadAudio('audio-y')).toBeUndefined();
    expect(await peaksStore.get('audio-y')).toBeUndefined();
  });
  it('deleting a band removes only the audio nobody else uses', async () => {
    await put('a1');
    await put('a2');
    await put('a3');
    const b1 = await bandStore.put(bandWith('B1', piece('p1', 'a1'), piece('p2', 'a2')));
    await bandStore.put(bandWith('B2', piece('q1', 'a3'), piece('q2', 'a2')));
    await saveProject(projectUsing('a1'));
    await deleteBandAndAudio(b1.id);
    expect(await loadAudio('a1')).toBeDefined(); // project
    expect(await loadAudio('a2')).toBeDefined(); // other band
    expect(await loadAudio('a3')).toBeDefined();
    expect(await bandStore.get(b1.id)).toBeUndefined();
  });
  it('detaching a project from the band audio (replace/remove) never touches the band file', async () => {
    await put('shared');
    await bandStore.put(bandWith('NGL', piece('p1', 'shared')));
    const proj = await saveProject(projectUsing('shared'));
    // the project switches to its own new audio, then releases the old id
    await put('own');
    await saveProject({ ...proj, music: { ...proj.music!, audioId: 'own' } });
    expect(await releaseAudio('shared')).toBe(false);
    expect(await loadAudio('shared')).toBeDefined();
    expect(await loadAudio('own')).toBeDefined();
  });
  it('releaseAudio removes a file nothing uses and honours exceptions', async () => {
    await put('solo');
    const proj = await saveProject(projectUsing('solo'));
    expect(await releaseAudio('solo')).toBe(false);
    expect(await releaseAudio('solo', { exceptProject: proj.id })).toBe(true);
    expect(await loadAudio('solo')).toBeUndefined();
    expect(await releaseAudio(undefined)).toBe(false);
  });
  it('a piece used only by itself counts as used until it is excluded', async () => {
    await put('own-piece');
    const b = await bandStore.put(bandWith('B', piece('p', 'own-piece')));
    expect(await isAudioUsed('own-piece')).toBe(true);
    expect(await isAudioUsed('own-piece', { exceptPiece: { bandId: b.id, pieceId: 'p' } })).toBe(false);
    expect(await isAudioUsed('own-piece', { exceptBand: b.id })).toBe(false);
  });
});

describe('.compasband files', () => {
  const wav = (n: number) => ({ name: 'a.wav', type: 'audio/wav', bytes: new Uint8Array(n).fill(7) });
  it('round trips a band with audio through the job runner', async () => {
    const b = bandWith('NGL', piece('p1', 'audio-1'), piece('p2'));
    b.members = [{ name: 'Ana', instrument: 'trumpet' }];
    const res = await runJob({ kind: 'packBand', bands: [b], audio: { p1: wav(100) } });
    const un = (
      (await runJob({ kind: 'unpackBand', bytes: (res as { bytes: Uint8Array }).bytes })) as {
        band: ReturnType<typeof unpackBands>;
      }
    ).band;
    expect(un.bands[0].name).toBe('NGL');
    expect(un.bands[0].members).toEqual([{ name: 'Ana', instrument: 'trumpet' }]);
    expect(un.bands[0].pieces?.map((p) => p.audioId)).toEqual([undefined, undefined]);
    expect(Object.keys(un.audio)).toEqual(['p1']);
    expect(un.audio.p1.bytes.length).toBe(100);
  });
  it('exportBands + commitBandImport store the audio under new ids and skip duplicates', async () => {
    await put('audio-src');
    const b = await bandStore.put(bandWith('NGL', piece('p1', 'audio-src')));
    const ex = await exportBands([b], true);
    const bytes = (await ex.job.promise).bytes;
    expect(ex.filename).toBe('NGL.compasband');
    // import into a clean device
    await _resetDb();
    globalThis.indexedDB = new IDBFactory();
    const u = unpackBands(bytes);
    expect(await commitBandImport(u)).toBe(1);
    const got = (await bandStore.list())[0];
    expect(got.pieces![0].audioId).toBeTruthy();
    expect(got.pieces![0].audioId).not.toBe('audio-src');
    expect(await loadAudio(got.pieces![0].audioId!)).toBeDefined();
    expect(await commitBandImport(u)).toBe(0); // same id
    expect(await bandStore.list()).toHaveLength(1);
  });
  it('without audio the pieces keep tempo only', async () => {
    await put('audio-src');
    const b = await bandStore.put(bandWith('NGL', piece('p1', 'audio-src')));
    const bytes = (await (await exportBands([b], false)).job.promise).bytes;
    const u = unpackBands(bytes);
    expect(u.audio).toEqual({});
    expect(u.bands[0].pieces![0].audio).toBeUndefined();
  });
  it('reads a bare JSON band and refuses junk', () => {
    const json = strToU8(
      JSON.stringify({ bands: [{ id: 'a', name: 'X', entries: [{ instrument: 'tuba', count: 2 }] }] }),
    );
    expect(unpackBands(json).bands[0].entries[0].count).toBe(2);
    expect(() => unpackBands(strToU8('{ not json'))).toThrow(ImportError);
    expect(() => unpackBands(new Uint8Array([1, 2, 3, 4, 5]))).toThrow(ImportError);
    expect(() => unpackBands(strToU8('{"bands":[]}'))).toThrow(ImportError);
    const noJson = zipSync({ 'audio/p1': new Uint8Array(4) });
    expect(() => unpackBands(noJson)).toThrow(ImportError);
  });
  it('is zip-bomb safe and caps counts', () => {
    const bomb = zipSync({ 'band.json': strToU8('{"bands":[]}'), 'audio/p1': new Uint8Array(3_000_000) });
    expect(() =>
      unpackBands(bomb, { maxFile: 1e9, maxUncompressed: 1_000_000, maxJson: 1e6, maxEntries: 8 }),
    ).toThrow(ImportError);
    const huge = packBands([{ ...bandWith('X'), entries: [{ instrument: 'tuba', count: 99999 }] }]);
    expect(unpackBands(huge).bands[0].entries[0].count).toBe(300);
    // unknown entries in the zip are ignored
    const odd = zipSync({
      'band.json': strToU8('{"bands":[{"id":"a","name":"X","entries":[]}]}'),
      '../evil': new Uint8Array(4),
    });
    expect(Object.keys(unpackBands(odd).audio)).toEqual([]);
  });
});

describe('.compas with band info', () => {
  it('carries the band and merges it on import, remapping by name', async () => {
    const existing = await bandStore.put(bandWith('NGL'));
    const incoming = { ...bandWith('NGL', piece('p1', 'audio-zzz')), id: 'foreign' };
    const proj = createProject('S', defaultVenue('street'));
    proj.bandId = 'foreign';
    const u = unpackCompas(packCompas(proj, undefined, undefined, [incoming]));
    expect(u.bands?.[0].pieces?.[0].audioId).toBeUndefined();
    expect(u.project.bandId).toBe('foreign');
    const saved = await commitImport(u, 'copy');
    expect(await bandStore.list()).toHaveLength(1);
    expect((await getProject(saved.id))?.bandId).toBe(existing.id);
    // a band we do not have is added
    const u2 = unpackCompas(packCompas(proj, undefined, undefined, [{ ...incoming, name: 'Otra' }]));
    await commitImport(u2, 'copy');
    expect(await bandStore.list()).toHaveLength(2);
    expect(await mergeBands(undefined)).toEqual({});
  });
  it('a project without band info imports as before', () => {
    const proj = createProject('S', defaultVenue('street'));
    expect(unpackCompas(packCompas(proj)).bands).toBeUndefined();
  });
});
