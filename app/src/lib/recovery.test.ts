import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { _resetDb, getProject, saveProject } from './storage';
import { createProject, defaultVenue } from './model';
import {
  clearDirtySnapshot,
  dirtyKey,
  loadProject,
  pickNewest,
  readDirtySnapshot,
  writeDirtySnapshot,
  type KV,
} from './recovery';

function fakeKv(): KV & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

beforeEach(async () => {
  await _resetDb();
  globalThis.indexedDB = new IDBFactory();
});

describe('dirty snapshot', () => {
  it('round-trips and clears', () => {
    const kv = fakeKv();
    const p = createProject('A', defaultVenue('stage'), 1);
    expect(writeDirtySnapshot(p, 50, kv)).toBe(true);
    expect(readDirtySnapshot(p.id, kv)?.t).toBe(50);
    clearDirtySnapshot(p.id, kv);
    expect(readDirtySnapshot(p.id, kv)).toBeUndefined();
  });
  it('ignores garbage and mismatched ids; survives a full storage', () => {
    const kv = fakeKv();
    kv.setItem(dirtyKey('x'), '{not json');
    expect(readDirtySnapshot('x', kv)).toBeUndefined();
    const p = createProject('A', defaultVenue('stage'));
    kv.setItem(dirtyKey('y'), JSON.stringify({ t: 1, project: p }));
    expect(readDirtySnapshot('y', kv)).toBeUndefined();
    const full: KV = {
      ...kv,
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(writeDirtySnapshot(p, 1, full)).toBe(false);
  });
  it('pickNewest: snapshot wins only when strictly newer', () => {
    const stored = { ...createProject('old', defaultVenue('stage'), 1), updatedAt: 100 };
    const fresh = { ...stored, name: 'new' };
    expect(pickNewest(stored, { t: 101, project: fresh })?.name).toBe('new');
    expect(pickNewest(stored, { t: 101, project: fresh })?.updatedAt).toBe(101);
    expect(pickNewest(stored, { t: 100, project: fresh })).toBe(stored);
    expect(pickNewest(stored, { t: 50, project: fresh })).toBe(stored);
    expect(pickNewest(stored, undefined)).toBe(stored);
    expect(pickNewest(undefined, { t: 999, project: fresh })).toBeUndefined();
  });
  it('loadProject recovers newer unsaved edits, persists them and drops the snapshot', async () => {
    const kv = fakeKv();
    const p = await saveProject(createProject('Saved', defaultVenue('stage'), 1), 100);
    writeDirtySnapshot({ ...p, name: 'Edited' }, 200, kv);
    const got = await loadProject(p.id, kv);
    expect(got?.name).toBe('Edited');
    expect((await getProject(p.id))?.name).toBe('Edited');
    expect(kv.map.size).toBe(0);
  });
  it('loadProject keeps the stored copy when it is newer, and drops the stale snapshot', async () => {
    const kv = fakeKv();
    const p = await saveProject(createProject('Saved', defaultVenue('stage'), 1), 300);
    writeDirtySnapshot({ ...p, name: 'Stale' }, 200, kv);
    expect((await loadProject(p.id, kv))?.name).toBe('Saved');
    expect(kv.map.size).toBe(0);
  });
  it('loadProject does not resurrect a deleted project', async () => {
    const kv = fakeKv();
    const p = createProject('Gone', defaultVenue('stage'), 1);
    writeDirtySnapshot(p, 500, kv);
    expect(await loadProject(p.id, kv)).toBeUndefined();
    expect(kv.map.size).toBe(0);
  });
});
