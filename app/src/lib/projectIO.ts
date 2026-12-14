import { loadAudio, newAudioId, removeAudio, saveAudio } from './audioStore';
import { COMPAS_EXT, exportName, projectJson, type Unpacked } from './compasFile';
import { startJob, type Job } from './jobClient';
import type { JobResult } from './jobs';
import { newId, type Project } from './model';
import { getProject, saveProject, templateStore, type StoredTemplate } from './storage';

/** Zip the project (with or without its audio) in a worker. Cancellable via the returned job. */
export async function exportCompas(
  project: Project,
  withAudio: boolean,
  onProgress?: (d: number, t: number) => void,
  withTemplates = false,
): Promise<{ job: Job<{ bytes: Uint8Array }>; hasAudio: boolean }> {
  const m = project.music;
  let audio;
  let transfer: Transferable[] = [];
  if (withAudio && m?.audioId) {
    const blob = await loadAudio(m.audioId);
    if (blob) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      audio = { name: m.audio?.name ?? 'audio', type: m.audio?.type || blob.type || 'audio/mpeg', bytes };
      transfer = [bytes.buffer];
    }
  }
  const out = structuredClone(project) as Project;
  if (!audio && out.music) {
    delete out.music.audioId;
    delete out.music.audio;
  }
  const templates = withTemplates ? await templateStore.list() : undefined;
  const job = startJob<{ bytes: Uint8Array }>(
    { kind: 'pack', project: out, audio, templates },
    onProgress,
    transfer,
  );
  return { job, hasAudio: !!audio };
}

export const toBlob = (bytes: Uint8Array, type: string) => new Blob([bytes as BlobPart], { type });

/** Unzip and validate in a worker; also reports whether a project with that id is already stored. */
export async function parseImport(
  file: Blob,
): Promise<{ unpacked: Unpacked; existing: Project | undefined; job: Job<JobResult> }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const job = startJob({ kind: 'unpack', bytes }, undefined, [bytes.buffer]);
  const res = (await job.promise) as { unpacked: Unpacked };
  return { unpacked: res.unpacked, existing: await getProject(res.unpacked.project.id), job };
}

/** Merge imported templates into the store; skips ids and names (case-insensitive) already there. Returns how many were added. */
export async function mergeTemplates(list: StoredTemplate[] | undefined): Promise<number> {
  if (!list?.length) return 0;
  const have = await templateStore.list();
  const ids = new Set(have.map((t) => t.id));
  const names = new Set(have.map((t) => t.name.trim().toLowerCase()));
  let added = 0;
  for (const t of list) {
    const n = t.name.trim().toLowerCase();
    if (ids.has(t.id) || names.has(n)) continue;
    if (have.length + added >= 500) break;
    await templateStore.put(t);
    ids.add(t.id);
    names.add(n);
    added++;
  }
  return added;
}

/** Store an imported project: 'replace' keeps its id (and drops the old audio), 'copy' gets a new id and name. */
export async function commitImport(
  u: Unpacked,
  mode: 'replace' | 'copy',
  copySuffix = '(copia)',
): Promise<Project> {
  const p = structuredClone(u.project) as Project;
  const old = mode === 'replace' ? await getProject(p.id) : undefined;
  if (mode === 'copy') {
    p.id = newId();
    p.name = `${p.name} ${copySuffix}`;
    p.createdAt = Date.now();
  }
  const music = (p.music ??= {
    offset: 0,
    countUnit: 1,
    segments: [{ startMeasure: 1, bpm: 120, beatsPerMeasure: 4 }],
  });
  if (u.audio) {
    const id = newAudioId(p.id);
    await saveAudio(id, new Blob([u.audio.bytes as BlobPart], { type: u.audio.type }));
    music.audioId = id;
    music.audio = {
      name: u.audio.name,
      type: u.audio.type,
      size: u.audio.bytes.length,
      duration: music.audio?.duration ?? 0,
    };
  } else {
    delete music.audioId;
    delete music.audio;
  }
  const saved = await saveProject(p, p.updatedAt);
  await mergeTemplates(u.templates);
  if (old?.music?.audioId && old.music.audioId !== music.audioId) await removeAudio(old.music.audioId);
  return saved;
}

/** A copy of a stored project (new id, audio copied under a new key). */
export async function duplicateProject(id: string, suffix: string): Promise<Project | undefined> {
  const src = await getProject(id);
  if (!src) return undefined;
  const p = structuredClone(src) as Project;
  p.id = newId();
  p.name = `${src.name} ${suffix}`;
  p.createdAt = Date.now();
  if (src.music?.audioId && p.music) {
    const blob = await loadAudio(src.music.audioId);
    if (blob) {
      p.music.audioId = newAudioId(p.id);
      await saveAudio(p.music.audioId, blob);
    } else {
      delete p.music.audioId;
      delete p.music.audio;
    }
  }
  return saveProject(p, Date.now());
}

/** Hand a file to the OS share sheet (phones: WhatsApp, Drive...) or download it. */
export async function shareOrDownload(
  blob: Blob,
  filename: string,
  title: string,
  preferShare = true,
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], filename, { type: blob.type });
  if (preferShare && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return 'cancelled';
      // fall through to a plain download
    }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export { COMPAS_EXT, exportName, projectJson };
