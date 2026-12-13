import { idbBlobs } from './storage';

/** Audio/file storage: OPFS when available, IndexedDB blobs otherwise. All async. */
export function hasOpfs(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory;
}

async function dir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('compas-files', { create: true });
}

export async function writeFile(name: string, blob: Blob): Promise<void> {
  if (!hasOpfs()) return idbBlobs.put(name, blob);
  const fh = await (await dir()).getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(blob);
  await w.close();
}

export async function readFile(name: string): Promise<Blob | undefined> {
  if (!hasOpfs()) return idbBlobs.get(name);
  try {
    return await (await (await dir()).getFileHandle(name)).getFile();
  } catch {
    return undefined;
  }
}

export async function deleteFile(name: string): Promise<void> {
  if (!hasOpfs()) return idbBlobs.delete(name);
  try {
    await (await dir()).removeEntry(name);
  } catch {
    /* already gone */
  }
}
