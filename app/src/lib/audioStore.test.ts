import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { _resetDb, getProject, peaksStore, saveProject } from './storage';
import {
  cachedPeaks,
  deleteProjectAndAudio,
  loadAudio,
  newAudioId,
  peaksMatch,
  removeAudio,
  saveAudio,
} from './audioStore';
import { createProject, defaultVenue, type AudioInfo } from './model';
import { buildPeaks } from './peaks';

beforeEach(async () => {
  await _resetDb();
  globalThis.indexedDB = new IDBFactory();
});

const info = (duration: number): AudioInfo => ({ name: 'a.wav', size: 10, duration, type: 'audio/wav' });

describe('audio store', () => {
  it('stores and removes audio and its peaks', async () => {
    const id = newAudioId('p1');
    await saveAudio(id, new Blob(['abc']));
    await peaksStore.put(id, buildPeaks(new Float32Array(44100), 44100));
    expect(await loadAudio(id)).toBeDefined();
    expect(await cachedPeaks(id, info(1))).toBeDefined();
    await removeAudio(id);
    expect(await loadAudio(id)).toBeUndefined();
    expect(await peaksStore.get(id)).toBeUndefined();
    await removeAudio(undefined); // no-op
  });
  it('ids are unique per file so a replaced file never reuses old peaks', () => {
    expect(newAudioId('p')).not.toBe(newAudioId('p'));
    expect(newAudioId('p').startsWith('audio-p-')).toBe(true);
  });
  it('cached peaks must match the file', () => {
    const p = buildPeaks(new Float32Array(44100 * 2), 44100);
    expect(peaksMatch(p, info(2))).toBe(true);
    expect(peaksMatch(p, info(3))).toBe(false);
    expect(peaksMatch(p, undefined)).toBe(false);
    expect(peaksMatch(undefined, info(2))).toBe(false);
    expect(peaksMatch({ ...p, v: 0 }, info(2))).toBe(false);
  });
  it('deleting a project deletes its audio and peaks', async () => {
    const proj = createProject('A', defaultVenue('stage'));
    const id = newAudioId(proj.id);
    proj.music = { ...proj.music!, audioId: id, audio: info(1) };
    await saveProject(proj);
    await saveAudio(id, new Blob(['abc']));
    await peaksStore.put(id, buildPeaks(new Float32Array(44100), 44100));
    await deleteProjectAndAudio(proj.id);
    expect(await getProject(proj.id)).toBeUndefined();
    expect(await loadAudio(id)).toBeUndefined();
    expect(await peaksStore.get(id)).toBeUndefined();
  });
});
