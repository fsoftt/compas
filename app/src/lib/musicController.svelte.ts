import { AudioAnalyzer } from './audioAnalysis';
import type { AudioEngine } from './audioEngine';
import { cachedPeaks, loadAudio, newAudioId, releaseAudio, saveAudio } from './audioStore';
import { checkAudioFile } from './audioFile';
import type { EditorStore } from './editorState.svelte';
import type { AudioInfo } from './model';
import { peaksStore } from './storage';
import type { BpmEstimate } from './bpm';
import type { BandPiece } from './bands';

export type MusicError = '' | 'unsupported' | 'empty' | 'tooBig' | 'decode' | 'storage' | 'load';

/** Loads, replaces and removes the project's audio and keeps the player, the peaks and the store in step. */
export class MusicController {
  busy = $state(false);
  error = $state<MusicError>('');
  /** The picked file is over 50 MB (loaded anyway, the UI warns). */
  large = $state(false);
  suggesting = $state(false);
  suggestion = $state<BpmEstimate | null | undefined>(undefined);
  readonly analyzer = new AudioAnalyzer();
  private seq = 0;

  constructor(
    private store: EditorStore,
    private engine: AudioEngine,
  ) {}

  private canPlay = (mime: string) => {
    try {
      return document.createElement('audio').canPlayType(mime) !== '';
    } catch {
      return true;
    }
  };

  /** Open the project's saved audio (if any): the file, then the cached peaks or a fresh analysis. */
  async init() {
    const m = this.store.music;
    if (!m.audioId) return;
    const mine = ++this.seq;
    this.busy = true;
    try {
      const raw = await loadAudio(m.audioId);
      if (!raw) {
        this.error = 'load';
        return;
      }
      const blob = new Blob([raw], { type: m.audio?.type || raw.type });
      await this.engine.load(blob);
      if (mine !== this.seq) return;
      this.store.audioReady = true;
      if (this.store.speed < 0.5 || this.store.speed > 1.5) this.store.speed = 1;
      let peaks = await cachedPeaks(m.audioId, m.audio);
      if (!peaks) {
        this.store.peaks = null;
        peaks = (await this.analyzer.analyze(blob)).peaks;
        void peaksStore.put(m.audioId, peaks).catch(() => {});
      }
      if (mine === this.seq) this.store.peaks = peaks;
    } catch {
      this.error = 'load';
      this.store.audioReady = false;
    } finally {
      if (mine === this.seq) this.busy = false;
    }
  }

  /** Pick a file: validate, decode, store, load. Nothing changes when it fails. */
  async pick(file: File) {
    this.error = '';
    this.large = false;
    const check = checkAudioFile(file, this.canPlay);
    if (!check.ok) {
      this.error = check.reason;
      return;
    }
    const mine = ++this.seq;
    this.busy = true;
    this.suggestion = undefined;
    try {
      let decoded;
      try {
        decoded = await this.analyzer.analyze(file);
      } catch {
        this.error = 'decode';
        return;
      }
      const old = this.store.music.audioId;
      const id = newAudioId(this.store.project.id);
      try {
        await saveAudio(id, file);
      } catch {
        this.error = 'storage';
        return;
      }
      void peaksStore.put(id, decoded.peaks).catch(() => {});
      const blob = new Blob([file], { type: check.mime });
      await this.engine.load(blob);
      if (mine !== this.seq) return;
      const info: AudioInfo = {
        name: file.name,
        size: file.size,
        duration: decoded.duration,
        type: check.mime,
      };
      this.store.pause();
      this.store.setAudio(id, info);
      this.store.peaks = decoded.peaks;
      this.store.audioReady = true;
      if (this.store.speed < 0.5 || this.store.speed > 1.5) this.store.speed = 1;
      this.large = check.warn;
      await this.store.flush();
      void releaseAudio(old);
    } catch {
      this.error = 'load';
    } finally {
      if (mine === this.seq) this.busy = false;
    }
  }

  async remove() {
    const id = this.store.music.audioId;
    this.seq++;
    this.store.pause();
    this.engine.unload();
    this.analyzer.reset();
    this.store.audioReady = false;
    this.store.peaks = undefined;
    this.store.setAudio(undefined, undefined);
    this.error = '';
    this.large = false;
    this.suggestion = undefined;
    await this.store.flush();
    await releaseAudio(id);
  }

  /**
   * Use a band piece: its tempo map and audio. The audio is shared with the band (same id, no copy);
   * the project's own previous audio is released unless something else uses it.
   */
  async usePiece(piece: BandPiece) {
    const old = this.store.music.audioId;
    this.seq++;
    this.store.pause();
    this.engine.unload();
    this.store.audioReady = false;
    this.store.peaks = undefined;
    this.error = '';
    this.suggestion = undefined;
    this.store.updateMusic((mu) => {
      mu.offset = piece.music.offset;
      mu.countUnit = piece.music.countUnit;
      mu.segments = structuredClone(piece.music.segments);
      if (piece.audioId && piece.audio) {
        mu.audioId = piece.audioId;
        mu.audio = { ...piece.audio };
      } else {
        delete mu.audioId;
        delete mu.audio;
      }
    });
    await this.store.flush();
    if (old && old !== piece.audioId) await releaseAudio(old);
    await this.init();
  }

  /** Ask the worker for a tempo estimate. Shown as a suggestion only. */
  async suggest() {
    const id = this.store.music.audioId;
    if (!id) return;
    this.suggesting = true;
    this.suggestion = undefined;
    try {
      const raw = await loadAudio(id);
      if (!raw) return;
      this.suggestion = (await this.analyzer.suggestTempo(raw)) ?? null;
    } catch {
      this.suggestion = null;
    } finally {
      this.suggesting = false;
    }
  }

  dispose() {
    this.seq++;
    this.analyzer.dispose();
  }
}
