import type { Unpacked } from './compasFile';
import { deleteFile, readFile, writeFile } from './opfs';
import type { Project } from './model';
import { showStore, type ReceivedShow } from './storage';

/**
 * "Shows recibidos": shows a student opened from a `.compas` file. They live apart from the editable projects
 * (own IndexedDB store), with the embedded audio in the file store (OPFS), so they open again without the file.
 */
export const showAudioKey = (id: string) => `show-${id.slice(0, 60)}-audio`;
/** localStorage key of "who am I" for a received show (cleared with the show). */
export const showWhoKey = (id: string) => `compas.viewer.show.${id}`;

/** Keep a show from a file. Receiving the same show again (same id) replaces it. */
export async function addReceivedShow(u: Unpacked, now = Date.now()): Promise<ReceivedShow> {
  const project = structuredClone(u.project) as Project;
  const id = project.id;
  const old = await showStore.get(id);
  let audioFile: string | undefined;
  let audio: ReceivedShow['audio'];
  if (u.audio) {
    audioFile = showAudioKey(id);
    await writeFile(audioFile, new Blob([u.audio.bytes as BlobPart], { type: u.audio.type }));
    audio = { name: u.audio.name, type: u.audio.type, size: u.audio.bytes.length };
  } else if (old?.audioFile) {
    await deleteFile(old.audioFile);
  }
  if (project.music) {
    delete project.music.audioId;
    if (u.audio) project.music.audio = { duration: 0, ...project.music.audio, ...audio! };
    else delete project.music.audio;
  }
  const rec: ReceivedShow = {
    id,
    name: project.name,
    receivedAt: now,
    project,
    ...(audioFile ? { audioFile, audio } : {}),
  };
  await showStore.put(rec);
  return rec;
}

export const listReceivedShows = () => showStore.list();
export const getReceivedShow = (id: string) => showStore.get(id);

/** The embedded audio of a received show, as a file the audio engine can load. */
export async function loadShowAudio(s: ReceivedShow): Promise<File | undefined> {
  if (!s.audioFile || !s.audio) return undefined;
  const blob = await readFile(s.audioFile);
  return blob ? new File([blob], s.audio.name, { type: s.audio.type || blob.type }) : undefined;
}

/** Remove a received show with its audio file and the remembered "who am I". */
export async function removeReceivedShow(id: string): Promise<void> {
  const s = await showStore.get(id);
  if (s?.audioFile) await deleteFile(s.audioFile);
  await showStore.delete(id);
  try {
    localStorage.removeItem(showWhoKey(id));
  } catch {
    /* no localStorage (tests) or blocked */
  }
}
