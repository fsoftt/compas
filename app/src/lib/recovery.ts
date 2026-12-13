import { migrateProject, type Project } from './model';
import { getProject, saveProject } from './storage';

/** Minimal Storage interface (localStorage in the app, a Map-backed fake in tests). */
export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export interface DirtySnapshot {
  /** Time the data was captured (same clock as Project.updatedAt). */
  t: number;
  project: Project;
}

export const dirtyKey = (id: string) => `compas.dirty.${id}`;

function defaultKv(): KV | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined; // storage blocked
  }
}

/** Synchronous write used on pagehide, when async IndexedDB writes may never finish. Returns false when it failed. */
export function writeDirtySnapshot(p: Project, t: number, kv: KV | undefined = defaultKv()): boolean {
  if (!kv) return false;
  try {
    kv.setItem(dirtyKey(p.id), JSON.stringify({ t, project: p } satisfies DirtySnapshot));
    return true;
  } catch {
    return false; // quota exceeded
  }
}

export function clearDirtySnapshot(id: string, kv: KV | undefined = defaultKv()) {
  try {
    kv?.removeItem(dirtyKey(id));
  } catch {
    /* ignore */
  }
}

export function readDirtySnapshot(id: string, kv: KV | undefined = defaultKv()): DirtySnapshot | undefined {
  try {
    const raw = kv?.getItem(dirtyKey(id));
    if (!raw) return undefined;
    const s = JSON.parse(raw) as DirtySnapshot;
    if (typeof s?.t !== 'number' || !s.project || s.project.id !== id) return undefined;
    return s;
  } catch {
    return undefined;
  }
}

/** The snapshot wins only when it holds data captured after the stored copy was written. */
export function pickNewest(
  stored: Project | undefined,
  snap: DirtySnapshot | undefined,
): Project | undefined {
  if (!stored) return undefined; // deleted while a stale snapshot lingered
  if (snap && snap.t > stored.updatedAt) return { ...migrateProject(snap.project), updatedAt: snap.t };
  return stored;
}

/** Load a project, recovering unsaved edits from a dirty snapshot when it is newer; then drop the snapshot. */
export async function loadProject(
  id: string,
  kv: KV | undefined = defaultKv(),
): Promise<Project | undefined> {
  const stored = await getProject(id);
  const snap = readDirtySnapshot(id, kv);
  if (!snap) return stored;
  const best = pickNewest(stored, snap);
  if (best && best !== stored) await saveProject(best, best.updatedAt);
  clearDirtySnapshot(id, kv);
  return best;
}
