import { setAt } from './animation';
import type { EditorStore } from './editorState.svelte';
import type { Metronome } from './metronome';

export const MIN_TEMPO = 20;
export const MAX_TEMPO = 300;
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2];

/** Advances the store's clock in requestAnimationFrame while `store.playing` is true. */
export class Player {
  private raf = 0;
  private last = 0;

  constructor(
    private store: EditorStore,
    private clicker?: Metronome,
  ) {}

  /** Counts per second at the current tempo and speed. */
  rate(): number {
    const bpm = Math.min(MAX_TEMPO, Math.max(MIN_TEMPO, this.store.project.settings.tempo || 120));
    return (bpm / 60) * this.store.speed;
  }

  start() {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private frame = (now: number) => {
    this.raf = 0;
    const s = this.store;
    if (!s.playing) return;
    // a long gap (tab was hidden) must not teleport the show
    const dt = Math.min(0.25, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const total = s.total;
    const from = s.time;
    let to = from + dt * this.rate();
    let wrapped = false;
    if (to >= total) {
      if (s.loop && total > 0) {
        to -= total;
        wrapped = true;
      } else {
        to = total;
      }
    }
    this.click(from, wrapped ? total : to);
    if (wrapped) this.click(0, to);
    s.seek(to);
    if (to >= total && !wrapped) s.playing = false;
    else this.raf = requestAnimationFrame(this.frame);
  };

  /** Tick for every whole count passed in (from, to]; accent on count 1 of a set's move. */
  private click(from: number, to: number) {
    if (!this.clicker || !this.store.metronome) return;
    for (let n = Math.floor(from + 1e-9) + 1; n <= Math.floor(to + 1e-9); n++) {
      const a = setAt(this.store.tl, n);
      this.clicker.tick(a.hold === 0 && Math.abs(a.countInSet - 1) < 1e-6);
    }
  }
}
