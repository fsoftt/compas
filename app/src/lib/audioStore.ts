import { deleteFile, readFile, writeFile } from './opfs';
import { deleteProject, getProject, peaksStore } from './storage';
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
  await removeAudio(p?.music?.audioId);
  await deleteProject(id);
}
