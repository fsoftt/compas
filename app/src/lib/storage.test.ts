import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  _resetDb,
  deleteProject,
  getProject,
  idbBlobs,
  listProjects,
  renameProject,
  saveProject,
} from './storage';
import { createProject, defaultVenue } from './model';

beforeEach(async () => {
  await _resetDb();
  globalThis.indexedDB = new IDBFactory();
});

describe('storage', () => {
  it('saves, gets and lists newest first', async () => {
    const a = await saveProject(createProject('A', defaultVenue('street'), 1));
    await new Promise((r) => setTimeout(r, 5));
    const b = await saveProject(createProject('B', defaultVenue('field')));
    expect((await getProject(a.id))?.name).toBe('A');
    expect((await listProjects()).map((p) => p.name)).toEqual(['B', 'A']);
    expect(b.updatedAt).toBeGreaterThan(a.updatedAt);
  });
  it('renames', async () => {
    const p = await saveProject(createProject('A', defaultVenue('stage')));
    await renameProject(p.id, ' Z ');
    expect((await getProject(p.id))?.name).toBe('Z');
  });
  it('deletes', async () => {
    const p = await saveProject(createProject('A', defaultVenue('stage')));
    await deleteProject(p.id);
    expect(await getProject(p.id)).toBeUndefined();
    expect(await listProjects()).toEqual([]);
  });
  it('stores blobs in the idb fallback', async () => {
    await idbBlobs.put('a.mp3', new Blob(['hi']));
    expect(await idbBlobs.get('a.mp3')).toBeDefined();
    await idbBlobs.delete('a.mp3');
    expect(await idbBlobs.get('a.mp3')).toBeUndefined();
  });
});
