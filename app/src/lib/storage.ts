import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { migrateProject, type Project } from './model';
import type { Peaks } from './peaks';
import type { Template } from './templates';
import type { Band } from './bands';
import { sanitizeLoaded } from './sanitize';

/** Migrate and clean a stored record: a corrupted project must open, not hang. */
export const loadRecord = (p: Project): Project => sanitizeLoaded(migrateProject(p));

interface CompasDB extends DBSchema {
  projects: { key: string; value: Project; indexes: { 'by-updated': number } };
  blobs: { key: string; value: Blob };
  /** Waveform peaks per audio file, so reopening a project does not decode the audio again. */
  peaks: { key: string; value: Peaks };
  /** Reusable formations saved by the user (custom templates). */
  templates: { key: string; value: StoredTemplate };
  /** Bands: roster of musicians plus repertoire of pieces. */
  bands: { key: string; value: Band };
  /** Shows received as a file (student mode), apart from the editable projects. */
  shows: { key: string; value: ReceivedShow; indexes: { 'by-received': number } };
}

/** A show someone sent as a `.compas` and the student keeps to watch: read only, with its own audio file. */
export interface ReceivedShow {
  id: string;
  name: string;
  receivedAt: number;
  /** The show (validated; no audio reference of the sender). */
  project: Project;
  /** Where the embedded audio went (file store key) and what it is. */
  audioFile?: string;
  audio?: { name: string; type: string; size: number };
}

export type StoredTemplate = Template & { createdAt: number };

let dbPromise: Promise<IDBPDatabase<CompasDB>> | undefined;

function db(): Promise<IDBPDatabase<CompasDB>> {
  dbPromise ??= openDB<CompasDB>('compas', 5, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        const store = d.createObjectStore('projects', { keyPath: 'id' });
        store.createIndex('by-updated', 'updatedAt');
        d.createObjectStore('blobs');
      }
      if (oldVersion < 2) d.createObjectStore('peaks');
      if (oldVersion < 3) d.createObjectStore('templates', { keyPath: 'id' });
      if (oldVersion < 4) d.createObjectStore('bands', { keyPath: 'id' });
      if (oldVersion < 5)
        d.createObjectStore('shows', { keyPath: 'id' }).createIndex('by-received', 'receivedAt');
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

/** Custom templates: formations the user saved to reuse (IndexedDB, newest first). */
export const templateStore = {
  async list(): Promise<StoredTemplate[]> {
    const all = await (await db()).getAll('templates');
    return all.sort((a, b) => b.createdAt - a.createdAt);
  },
  async put(t: StoredTemplate) {
    await (await db()).put('templates', t);
  },
  async delete(id: string) {
    await (await db()).delete('templates', id);
  },
};

/** Bands (rosters and repertoire), newest first. */
export const bandStore = {
  async list(): Promise<Band[]> {
    const all = await (await db()).getAll('bands');
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  },
  async get(id: string): Promise<Band | undefined> {
    return (await db()).get('bands', id);
  },
  async put(b: Band, updatedAt = Date.now()): Promise<Band> {
    const next = { ...b, updatedAt };
    await (await db()).put('bands', next);
    return next;
  },
  async delete(id: string) {
    await (await db()).delete('bands', id);
  },
};

/** Shows received as a file, newest first. */
export const showStore = {
  async list(): Promise<ReceivedShow[]> {
    const all = await (await db()).getAll('shows');
    return all.sort((a, b) => b.receivedAt - a.receivedAt);
  },
  async get(id: string): Promise<ReceivedShow | undefined> {
    return (await db()).get('shows', id);
  },
  async put(s: ReceivedShow) {
    await (await db()).put('shows', s);
  },
  async delete(id: string) {
    await (await db()).delete('shows', id);
  },
};
