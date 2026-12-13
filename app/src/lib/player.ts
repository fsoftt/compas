import type { AudioEngine } from './audioEngine';
import { clampRate } from './audioEngine';
import type { EditorStore } from './editorState.svelte';
import type { Metronome } from './metronome';
import { MAX_BPM, MIN_BPM } from './tempo';

export const MIN_TEMPO = MIN_BPM;
export const MAX_TEMPO = MAX_BPM;
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2];
/** How far ahead (real seconds) clicks are handed to the audio clock. */
export const CLICK_LOOKAHEAD = 0.12;

/**
 * Advances the store's clock in requestAnimationFrame while `store.playing` is true.
 * With music loaded the audio element is the master clock: the animation time is derived from the
 * (smoothed, latency-compensated) audio time through the tempo map. Without music, or once the music
 * has ended, the clock runs on the page's timer at the tempo map's pace.
 */
export class Player {
  private raf = 0;
  private last = 0;
  private lastClick = 0;
  private audioMode = false;
  /** Animation clock at the end of the last frame: where the audio was when playback stopped. */
  private lastTo = NaN;
  /** Audio time (seconds) handed to the output now; the reference for scheduling clicks. */
  fedSec = 0;
  /** Test hook: the last frame's clocks, taken together (rAF time, raw audio time, animation time in audio seconds). */
  sample: { wall: number; audio: number; anim: number } | undefined;

  constructor(
    private store: EditorStore,
    private engine: AudioEngine,
    private clicker?: Metronome,
  ) {}

  /** Speed in effect: music is limited to 0.5x..1.5x. */
  rate(): number {
    return this.audioMode ? clampRate(this.store.speed) : this.store.speed;
  }

  start() {
    if (this.raf) return;
    const s = this.store;
    this.last = performance.now();
    this.lastClick = Math.floor(s.time + 1e-9);
    this.audioMode = this.engine.hasAudio;
    this.lastTo = s.time;
    if (this.audioMode) {
      // state left over from the last run must not make the first frames think the music is over
      this.engine.ended = false;
      this.engine.failed = false;
      this.engine.smoother.reset();
      // with "play intro" a start from the top plays the audio from its very beginning; the dots wait for measure 1
      const intro = !!s.music.playIntro && s.time <= 1e-9;
      void this.engine.start(intro ? 0 : s.tempo.countToSec(s.time), this.rate(), intro ? undefined : s.time);
    }
    this.raf = requestAnimationFrame(this.frame);
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.engine.hasAudio) {
      // the audio stopped where the last frame left the clock, not at the (possibly scrubbed) clock of now
      const c = this.lastTo;
      this.engine.pause(
        Number.isFinite(c) ? c : undefined,
        Number.isFinite(c) ? this.store.tempo.countToSec(c) : undefined,
      );
    }
    this.lastTo = NaN;
    this.audioMode = false;
  }

  private frame = (now: number) => {
    this.raf = 0;
    const s = this.store;
    if (!s.playing) return;
    const eng = this.engine;
    const tempo = s.tempo;
    const total = s.total;
    const from = s.time;
    // the clock was moved from outside (timeline / waveform scrub) while playing: carry on from the new spot
    if (Number.isFinite(this.lastTo) && Math.abs(from - this.lastTo) > 1e-6) {
      this.lastClick = Math.floor(from + 1e-9);
      this.lastTo = from;
      if (this.audioMode) {
        eng.seek(tempo.countToSec(from));
        eng.smoother.reset();
      }
    }
    // a long gap (tab was hidden) must not teleport the show
    const dt = Math.min(0.25, Math.max(0, (now - this.last) / 1000));
    this.last = now;

    if (this.audioMode && (eng.failed || eng.ended)) {
      // music is over (or could not play): carry on with the page's clock from here
      eng.pause();
      this.audioMode = false;
    }

    let to: number;
    let wrapped = false;
    const rate = this.rate();
    if (this.audioMode) {
      if (!eng.running) {
        // waiting for the browser to start the audio: hold still
        this.raf = requestAnimationFrame(this.frame);
        return;
      }
      eng.setRate(rate);
      this.fedSec = eng.smoother.update(eng.rawTime(), now, rate);
      to = Math.max(from, tempo.secToCount(this.fedSec - eng.latency()));
    } else {
      this.fedSec = tempo.countToSec(from) + dt * rate;
      to = tempo.secToCount(this.fedSec);
    }

    if (to >= total) {
      this.scheduleClicks(total, rate);
      if (s.loop && total > 0) {
        wrapped = true;
        to = this.audioMode ? 0 : to - total;
        this.lastClick = 0;
        if (this.audioMode) {
          eng.loopSeek(tempo.countToSec(0), rate);
        }
      } else {
        to = total;
      }
    } else {
      this.scheduleClicks(to, rate);
    }
    s.seek(to);
    this.lastTo = to;
    if (this.audioMode)
      this.sample = { wall: now, audio: eng.rawTime() - eng.latency(), anim: tempo.countToSec(to) };
    if (to >= total && !wrapped) s.playing = false;
    else this.raf = requestAnimationFrame(this.frame);
  };

  /**
   * Hand the clicks of every whole count up to `lookahead` seconds ahead of `to` to the audio clock.
   * Accent on the downbeat of every measure of the tempo map.
   */
  private scheduleClicks(to: number, rate: number) {
    const s = this.store;
    const tempo = s.tempo;
    const upTo = Math.min(s.total, Math.max(to, tempo.secToCount(this.fedSec + CLICK_LOOKAHEAD * rate)));
    const last = Math.floor(upTo + 1e-9);
    if (!this.clicker || !s.metronome) {
      this.lastClick = Math.max(this.lastClick, last);
      return;
    }
    const ctx = this.engine.ctx;
    // without music the visuals are not delayed by the output, so the click is sent that much earlier
    const early = this.audioMode ? 0 : this.engine.latency();
    for (let n = this.lastClick + 1; n <= last; n++) {
      const pos = tempo.positionAtCount(n);
      const when = ctx ? ctx.currentTime + (tempo.countToSec(n) - this.fedSec) / rate - early : 0;
      this.clicker.tickAt(when, pos.beat === 1 && pos.frac < 0.01, n, tempo.countToSec(n));
    }
    this.lastClick = Math.max(this.lastClick, last);
  }
}
