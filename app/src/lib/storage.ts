import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { migrateProject, type Project } from './model';
import type { Peaks } from './peaks';
import { sanitizeLoaded } from './sanitize';

/** Migrate and clean a stored record: a corrupted project must open, not hang. */
export const loadRecord = (p: Project): Project => sanitizeLoaded(migrateProject(p));

interface CompasDB extends DBSchema {
  projects: { key: string; value: Project; indexes: { 'by-updated': number } };
  blobs: { key: string; value: Blob };
  /** Waveform peaks per audio file, so reopening a project does not decode the audio again. */
  peaks: { key: string; value: Peaks };
}

let dbPromise: Promise<IDBPDatabase<CompasDB>> | undefined;

function db(): Promise<IDBPDatabase<CompasDB>> {
  dbPromise ??= openDB<CompasDB>('compas', 2, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        const store = d.createObjectStore('projects', { keyPath: 'id' });
        store.createIndex('by-updated', 'updatedAt');
        d.createObjectStore('blobs');
      }
      if (oldVersion < 2) d.createObjectStore('peaks');
    },
  });
  return dbPromise;
}

/** Test helper: drop the cached connection. */
export async function _resetDb(): Promise<void> {
  if (dbPromise) (await dbPromise).close();
  dbPromise = undefined;
}

export async function listProjects(): Promise<Project[]> {
  const all = await (await db()).getAll('projects');
  return all.map(loadRecord).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getProject(id: string): Promise<Project | undefined> {
  const p = await (await db()).get('projects', id);
  return p ? loadRecord(p) : undefined;
}

/** `updatedAt` should be the time the data was captured, so a slow older write cannot look newer than a later snapshot. */
export async function saveProject(p: Project, updatedAt = Date.now()): Promise<Project> {
  const next = { ...p, updatedAt };
  await (await db()).put('projects', next);
  return next;
}

export async function renameProject(id: string, name: string): Promise<void> {
  const p = await getProject(id);
  if (p) await saveProject({ ...p, name: name.trim() });
}

export async function deleteProject(id: string): Promise<void> {
  await (await db()).delete('projects', id);
}

/** Fallback blob store (IndexedDB) used when OPFS is unavailable. */
export const idbBlobs = {
  async put(key: string, blob: Blob) {
    await (await db()).put('blobs', blob, key);
  },
  async get(key: string) {
    return (await db()).get('blobs', key);
  },
  async delete(key: string) {
    await (await db()).delete('blobs', key);
  },
};

/** Cached waveform peaks (IndexedDB), keyed by audio id. */
export const peaksStore = {
  async put(key: string, peaks: Peaks) {
    await (await db()).put('peaks', peaks, key);
  },
  async get(key: string) {
    return (await db()).get('peaks', key);
  },
  async delete(key: string) {
    await (await db()).delete('peaks', key);
  },
};
