import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { PDFDocument } from 'pdf-lib';
import { runJob } from './jobs';
import { commitImport, duplicateProject } from './projectIO';
import { templateStore } from './storage';
import { _resetDb, getProject, listProjects, saveProject } from './storage';
import { deleteProjectAndAudio, loadAudio, saveAudio } from './audioStore';
import { createProject, defaultVenue, newSet, type Project } from './model';

beforeEach(async () => {
  await _resetDb();
  globalThis.indexedDB = new IDBFactory();
});

function make(): Project {
  const p = createProject('Show', defaultVenue('stage'));
  p.performers = [{ id: 'a', label: 'T1', color: '#f00' }];
  p.sets = [p.sets[0], newSet('Dos', 8)];
  p.sets[0].positions = { a: { x: 1, y: 1 } };
  p.sets[1].positions = { a: { x: 9, y: 4 } };
  return p;
}

describe('job runner (worker logic)', () => {
  it('sheets, overview, pack and unpack', async () => {
    const p = make();
    const ticks: number[] = [];
    const s = await runJob(
      { kind: 'sheets', project: p, scope: { kind: 'all' }, opts: { pageSize: 'a4', lang: 'en' } },
      (d) => ticks.push(d),
    );
    expect('bytes' in s && (await PDFDocument.load(s.bytes)).getPageCount()).toBe(1);
    expect(ticks).toEqual([1]);
    const o = await runJob({ kind: 'overview', project: p, opts: { pageSize: 'letter', lang: 'es' } });
    expect('bytes' in o && (await PDFDocument.load(o.bytes)).getPageCount()).toBe(2);
    const z = await runJob({ kind: 'pack', project: p });
    const u = await runJob({ kind: 'unpack', bytes: 'bytes' in z ? z.bytes : new Uint8Array() });
    expect('unpacked' in u && u.unpacked.project).toEqual(p);
  });
});

describe('import commit and duplicate', () => {
  it('replace keeps the id and swaps the audio; copy gets a new id', async () => {
    const p = make();
    p.music!.audioId = 'audio-old';
    await saveAudio('audio-old', new Blob(['old']));
    await saveProject(p, p.updatedAt);
    const incoming = {
      project: { ...p, name: 'Nuevo' },
      audio: { name: 'a.mp3', type: 'audio/mpeg', bytes: new Uint8Array([1, 2, 3]) },
    };
    const rep = await commitImport(incoming, 'replace');
    expect(rep.id).toBe(p.id);
    expect((await listProjects()).length).toBe(1);
    expect(await loadAudio('audio-old')).toBeUndefined();
    expect((await loadAudio(rep.music!.audioId!))!.size).toBe(3);
    const cp = await commitImport(incoming, 'copy', '(copy)');
    expect(cp.id).not.toBe(p.id);
    expect(cp.name).toBe('Nuevo (copy)');
    expect((await listProjects()).length).toBe(2);
    // updatedAt of the file is kept
    expect(rep.updatedAt).toBe(p.updatedAt);
  });
  it('without audio, no audio is referenced', async () => {
    const p = make();
    p.music!.audioId = 'x';
    const out = await commitImport({ project: p }, 'copy');
    expect(out.music!.audioId).toBeUndefined();
  });
  it('duplicate shares the audio id and the file survives until the last user goes', async () => {
    const p = make();
    p.music!.audioId = 'audio-1';
    await saveAudio('audio-1', new Blob(['abc']));
    await saveProject(p);
    const d = (await duplicateProject(p.id, '(copia)'))!;
    expect(d.id).not.toBe(p.id);
    expect(d.name).toBe('Show (copia)');
    expect(d.music!.audioId).toBe('audio-1');
    expect((await loadAudio('audio-1'))!.size).toBe(3);
    await deleteProjectAndAudio(p.id);
    expect((await loadAudio('audio-1'))!.size).toBe(3);
    await deleteProjectAndAudio(d.id);
    expect(await loadAudio('audio-1')).toBeUndefined();
    await saveProject(p);
    expect((await getProject(p.id))!.music!.audioId).toBe('audio-1');
    expect(d.sets).toEqual(p.sets);
    expect(await duplicateProject('nope', 'x')).toBeUndefined();
  });
});

describe('templates travel with the file', () => {
  const t = (id: string, name: string, createdAt = 1) => ({
    id,
    name,
    points: [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ],
    aspect: 2,
    group: 'custom' as const,
    createdAt,
  });
  it('export includes them and import merges without duplicates', async () => {
    await templateStore.put(t('a', 'Flecha'));
    await templateStore.put(t('b', 'Onda'));
    const p = make();
    // run the pack by hand (no worker in unit tests)
    const z = await runJob({ kind: 'pack', project: p, templates: await templateStore.list() });
    const u = await runJob({ kind: 'unpack', bytes: 'bytes' in z ? z.bytes : new Uint8Array() });
    const unpacked = 'unpacked' in u ? u.unpacked : { project: p };
    expect(unpacked.templates?.map((x) => x.id).sort()).toEqual(['a', 'b']);
    // another device: has "flecha" under a different id, nothing else
    await _resetDb();
    globalThis.indexedDB = new IDBFactory();
    await templateStore.put(t('z', 'flecha'));
    await commitImport(unpacked, 'copy');
    await commitImport(unpacked, 'copy');
    const names = (await templateStore.list()).map((x) => x.name).sort();
    expect(names).toEqual(['Onda', 'flecha']);
  });
});
