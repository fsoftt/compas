import { AudioAnalyzer } from './audioAnalysis';
import { checkAudioFile } from './audioFile';
import { newAudioId, saveAudio } from './audioStore';
import type { Band, BandPiece } from './bands';
import { newId, type Project } from './model';
import { peaksStore } from './storage';

export type PieceError = 'empty' | 'unsupported' | 'tooBig' | 'decode' | 'storage';

const canPlay = (mime: string) => {
  try {
    return document.createElement('audio').canPlayType(mime) !== '';
  } catch {
    return true;
  }
};

const titleOf = (fileName: string) => fileName.replace(/\.[a-z0-9]+$/i, '').slice(0, 100) || 'Obra';

/**
 * Validate (same rules as the editor), decode and store a file for a band piece. Returns the piece fields for the
 * audio, or an error code. Nothing is stored when it fails.
 */
export async function storePieceAudio(
  bandId: string,
  file: File,
): Promise<{ audioId: string; audio: NonNullable<BandPiece['audio']> } | { error: PieceError }> {
  const check = checkAudioFile(file, canPlay);
  if (!check.ok) return { error: check.reason };
  const analyzer = new AudioAnalyzer();
  try {
    let decoded;
    try {
      decoded = await analyzer.analyze(file);
    } catch {
      return { error: 'decode' };
    }
    const audioId = newAudioId(`band-${bandId.slice(0, 12)}`);
    try {
      await saveAudio(audioId, file);
    } catch {
      return { error: 'storage' };
    }
    void peaksStore.put(audioId, decoded.peaks).catch(() => {});
    return {
      audioId,
      audio: { name: file.name, size: file.size, duration: decoded.duration, type: check.mime },
    };
  } finally {
    analyzer.dispose();
  }
}

/** A new piece from a file (title from the file name). */
export async function pieceFromFile(bandId: string, file: File): Promise<BandPiece | { error: PieceError }> {
  const r = await storePieceAudio(bandId, file);
  if ('error' in r) return r;
  return {
    id: newId(),
    title: titleOf(file.name),
    audioId: r.audioId,
    audio: r.audio,
    music: { offset: 0, countUnit: 1, segments: [{ startMeasure: 1, bpm: 120, beatsPerMeasure: 4 }] },
  };
}

/**
 * Replace the audio of a piece: returns the updated band and the previous audio id. Save the band first, then
 * `releaseAudio(old)` (it stays when a project or another piece uses it).
 */
export async function replacePieceAudio(
  band: Band,
  pieceId: string,
  file: File,
): Promise<{ band: Band; old: string | undefined } | { error: PieceError }> {
  const r = await storePieceAudio(band.id, file);
  if ('error' in r) return r;
  const old = band.pieces?.find((p) => p.id === pieceId)?.audioId;
  const pieces = (band.pieces ?? []).map((p) =>
    p.id === pieceId ? { ...p, audioId: r.audioId, audio: r.audio } : p,
  );
  return { band: { ...band, pieces }, old };
}

/** A piece made from the current project's audio and tempo map. The audio file is shared, not copied. */
export function pieceFromProject(p: Project, title: string): BandPiece | undefined {
  const m = p.music;
  if (!m) return undefined;
  const piece: BandPiece = {
    id: newId(),
    title: title.trim().slice(0, 100) || p.name.slice(0, 100),
    music: { offset: m.offset, countUnit: m.countUnit, segments: structuredClone(m.segments) },
  };
  if (m.audioId && m.audio) {
    piece.audioId = m.audioId;
    piece.audio = { ...m.audio };
  }
  return piece;
}
