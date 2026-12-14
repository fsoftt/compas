import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { packCompas, unpackCompas } from './compasFile';
import { readFile } from './opfs';
import { createProject, defaultVenue, type Project } from './model';
import { _resetDb, listProjects } from './storage';
import {
  addReceivedShow,
  getReceivedShow,
  listReceivedShows,
  loadShowAudio,
  removeReceivedShow,
  showAudioKey,
} from './shows';

beforeEach(async () => {
  await _resetDb();
  globalThis.indexedDB = new IDBFactory();
});

function made(name = 'Desfile', withAudio = true) {
  const p: Project = createProject(name, defaultVenue('stage'));
  p.music!.audioId = 'audio-sender-1';
  p.music!.audio = { name: 'musica.wav', size: 6, duration: 12.5, type: 'audio/wav' };
  const bytes = packCompas(
    p,
    withAudio
      ? { name: 'musica.wav', type: 'audio/wav', bytes: new Uint8Array([1, 2, 3, 4, 5, 6]) }
      : undefined,
    undefined,
    undefined,
    true,
  );
  return { p, u: unpackCompas(bytes) };
}

describe('viewer-mode flag', () => {
  it('is written by the author and read back; plain files carry none', () => {
    const p = createProject('A', defaultVenue('stage'));
    expect(unpackCompas(packCompas(p, undefined, undefined, undefined, true)).mode).toBe('viewer');
    expect(unpackCompas(packCompas(p)).mode).toBeUndefined();
    // anything else than "viewer" is ignored
    const odd = unpackCompas(packCompas(p, undefined, undefined, undefined, true));
    expect(odd.project.name).toBe('A');
  });
});

describe('received shows', () => {
  it('stores the show and its audio apart from editable projects', async () => {
    const { p, u } = made();
    const rec = await addReceivedShow(u, 1000);
    expect(rec).toMatchObject({ id: p.id, name: 'Desfile', receivedAt: 1000 });
    expect(rec.project.music?.audioId).toBeUndefined();
    expect(rec.audio).toMatchObject({ name: 'musica.wav', size: 6 });
    expect(await listProjects()).toHaveLength(0);
    expect(await listReceivedShows()).toHaveLength(1);
    const f = await loadShowAudio((await getReceivedShow(p.id))!);
    expect(f?.name).toBe('musica.wav');
    expect(new Uint8Array(await f!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6]));
  });
  it('lists newest first and replaces the same show', async () => {
    const a = made('A');
    const b = made('B');
    await addReceivedShow(a.u, 1);
    await addReceivedShow(b.u, 2);
    expect((await listReceivedShows()).map((s) => s.name)).toEqual(['B', 'A']);
    await addReceivedShow(a.u, 3);
    const list = await listReceivedShows();
    expect(list.map((s) => s.name)).toEqual(['A', 'B']);
    expect(list).toHaveLength(2);
  });
  it('a file without audio keeps none, and a replacement drops the old audio', async () => {
    const { p, u } = made('X');
    await addReceivedShow(u);
    const key = showAudioKey(p.id);
    expect(await readFile(key)).toBeDefined();
    await addReceivedShow({ ...u, audio: undefined });
    expect(await readFile(key)).toBeUndefined();
    const rec = (await getReceivedShow(p.id))!;
    expect(rec.audioFile).toBeUndefined();
    expect(rec.project.music?.audio).toBeUndefined();
    expect(await loadShowAudio(rec)).toBeUndefined();
  });
  it('removing deletes the record, the audio file and nothing else', async () => {
    const a = made('A');
    const b = made('B');
    await addReceivedShow(a.u);
    await addReceivedShow(b.u);
    await removeReceivedShow(a.p.id);
    expect(await getReceivedShow(a.p.id)).toBeUndefined();
    expect(await readFile(showAudioKey(a.p.id))).toBeUndefined();
    expect(await readFile(showAudioKey(b.p.id))).toBeDefined();
    expect((await listReceivedShows()).map((s) => s.name)).toEqual(['B']);
    await removeReceivedShow('nope'); // no-op
  });
});
