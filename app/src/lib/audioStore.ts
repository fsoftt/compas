import type { Band } from './bands';
import { deleteFile, readFile, writeFile } from './opfs';
import { bandStore, deleteProject, getProject, listProjects, peaksStore } from './storage';
import { newId, type AudioInfo } from './model';
import { PEAKS_VERSION, type Peaks } from './peaks';

/** Audio files live only on this device: OPFS (IndexedDB blobs where OPFS is missing), never uploaded. */
export const newAudioId = (projectId: string) => `audio-${projectId}-${newId().slice(0, 8)}`;

export async function saveAudio(audioId: string, blob: Blob): Promise<void> {
  await writeFile(audioId, blob);
}

export const loadAudio = (audioId: string) => readFile(audioId);

export async function removeAudio(audioId: string | undefined): Promise<void> {
  if (!audioId) return;
  await deleteFile(audioId);
  await peaksStore.delete(audioId);
}

/** Peaks are valid for the stored file only: same duration (within a sample or two) and format version. */
export function peaksMatch(peaks: Peaks | undefined, info: AudioInfo | undefined): peaks is Peaks {
  return !!peaks && peaks.v === PEAKS_VERSION && !!info && Math.abs(peaks.duration - info.duration) < 0.05;
}

export async function cachedPeaks(audioId: string, info: AudioInfo | undefined): Promise<Peaks | undefined> {
  const p = await peaksStore.get(audioId);
  return peaksMatch(p, info) ? p : undefined;
}

/** Delete a project together with its audio file and cached peaks. */
export async function deleteProjectAndAudio(id: string): Promise<void> {
  const p = await getProject(id);
  await deleteProject(id);
  await releaseAudio(p?.music?.audioId);
}

// ---- shared audio: reference counting --------------------------------------------------------------------------
// One audio file can be used by several projects and band pieces (a show made from a band piece shares the band's
// file instead of copying it). The file and its peaks go away only when nothing else refers to it.

export interface AudioUser {
  /** A project that must not count (it is being deleted or is detaching from the audio). */
  exceptProject?: string;
  /** A band piece that must not count (same). */
  exceptPiece?: { bandId: string; pieceId: string };
  /** A whole band that must not count. */
  exceptBand?: string;
}

/** Whether any stored project or band piece (other than the excluded ones) uses this audio id. */
export async function isAudioUsed(audioId: string, except: AudioUser = {}): Promise<boolean> {
  for (const p of await listProjects())
    if (p.id !== except.exceptProject && p.music?.audioId === audioId) return true;
  for (const b of await bandStore.list()) {
    if (b.id === except.exceptBand) continue;
    for (const pc of b.pieces ?? []) {
      if (pc.audioId !== audioId) continue;
      if (except.exceptPiece && except.exceptPiece.bandId === b.id && except.exceptPiece.pieceId === pc.id)
        continue;
      return true;
    }
  }
  return false;
}

/** Remove the audio file and its peaks, unless another project or piece still uses it. Returns whether it was removed. */
export async function releaseAudio(audioId: string | undefined, except: AudioUser = {}): Promise<boolean> {
  if (!audioId) return false;
  if (await isAudioUsed(audioId, except)) return false;
  await removeAudio(audioId);
  return true;
}

/** Delete a band together with the audio of its pieces that no project uses. */
export async function deleteBandAndAudio(id: string): Promise<void> {
  const b = await bandStore.get(id);
  await bandStore.delete(id);
  for (const pc of b?.pieces ?? []) await releaseAudio(pc.audioId);
}

/** Delete one piece of a band; its audio stays when a project (or another piece) uses it. */
export async function deletePieceAndAudio(bandId: string, pieceId: string): Promise<Band | undefined> {
  const b = await bandStore.get(bandId);
  if (!b) return undefined;
  const piece = b.pieces?.find((x) => x.id === pieceId);
  const next = await bandStore.put({ ...b, pieces: (b.pieces ?? []).filter((x) => x.id !== pieceId) });
  await releaseAudio(piece?.audioId);
  return next;
}
