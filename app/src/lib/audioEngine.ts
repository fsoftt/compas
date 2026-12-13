import { ClockSmoother } from './clockSync';

/** Speeds the music can play at (pitch is preserved by the media element). */
export const MUSIC_MIN_RATE = 0.5;
export const MUSIC_MAX_RATE = 1.5;
export const clampRate = (r: number) => Math.min(MUSIC_MAX_RATE, Math.max(MUSIC_MIN_RATE, r));

/**
 * The page's audio: one AudioContext shared by the music and the metronome clicks, so both sit on the
 * same clock. The music plays through an <audio> element (keeps pitch at 0.5x..1.5x) routed into the
 * context; its `currentTime` is the master clock for the animation.
 */
export class AudioEngine {
  ctx: AudioContext | undefined;
  readonly el: HTMLAudioElement;
  readonly smoother = new ClockSmoother();
  private musicGain: GainNode | undefined;
  private clickGain: GainNode | undefined;
  private url: string | undefined;
  private musicVol = 1;
  private clickVol = 1;
  /** Seconds of the loaded file (0 when none). */
  duration = 0;
  /** The element is actually producing sound (after `playing`, before pause / end). */
  running = false;
  /** The browser refused to play (autoplay policy, decode error): the animation falls back to its own clock. */
  failed = false;
  ended = false;

  constructor() {
    this.el = new Audio();
    this.el.preload = 'auto';
    this.el.addEventListener('playing', () => (this.running = true));
    this.el.addEventListener('pause', () => (this.running = false));
    this.el.addEventListener('ended', () => {
      this.running = false;
      this.ended = true;
    });
    this.el.addEventListener('error', () => {
      this.running = false;
      this.failed = true;
    });
  }

  get hasAudio() {
    return !!this.url;
  }

  /** Create / resume the context. Call from a user gesture (autoplay rules). */
  async prime(): Promise<void> {
    try {
      if (!this.ctx) {
        const Ctx =
          globalThis.AudioContext ??
          (globalThis as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.ctx = new Ctx();
        this.musicGain = this.ctx.createGain();
        this.clickGain = this.ctx.createGain();
        this.musicGain.gain.value = this.musicVol;
        this.clickGain.gain.value = this.clickVol;
        this.musicGain.connect(this.ctx.destination);
        this.clickGain.connect(this.ctx.destination);
        this.ctx.createMediaElementSource(this.el).connect(this.musicGain);
      }
      if (this.ctx.state === 'suspended') await this.ctx.resume();
    } catch {
      /* no Web Audio: the element plays on its own */
    }
  }

  /** Where clicks connect (their own gain, so music and click volumes are independent). */
  get clickBus(): AudioNode | undefined {
    return this.clickGain ?? this.ctx?.destination;
  }

  setMusicVolume(v: number) {
    this.musicVol = Math.min(1, Math.max(0, v));
    if (this.musicGain) this.musicGain.gain.value = this.musicVol;
    else this.el.volume = this.musicVol;
  }
  setClickVolume(v: number) {
    this.clickVol = Math.min(1, Math.max(0, v));
    if (this.clickGain) this.clickGain.gain.value = this.clickVol;
  }

  /** Output delay between the audio clock and sound reaching the ears (0 when the browser does not say). */
  latency(): number {
    const c = this.ctx;
    if (!c) return 0;
    const out = typeof c.outputLatency === 'number' && c.outputLatency > 0 ? c.outputLatency : 0;
    return out || 0;
  }

  async load(blob: Blob): Promise<void> {
    this.unload();
    this.url = URL.createObjectURL(blob);
    this.failed = false;
    this.ended = false;
    this.el.src = this.url;
    await new Promise<void>((resolve, reject) => {
      const ok = () => {
        cleanup();
        resolve();
      };
      const bad = () => {
        cleanup();
        reject(new Error('audio load failed'));
      };
      const cleanup = () => {
        this.el.removeEventListener('loadedmetadata', ok);
        this.el.removeEventListener('error', bad);
      };
      this.el.addEventListener('loadedmetadata', ok);
      this.el.addEventListener('error', bad);
    });
    this.duration = Number.isFinite(this.el.duration) ? this.el.duration : 0;
  }

  unload() {
    this.el.pause();
    this.el.removeAttribute('src');
    this.el.load();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = undefined;
    this.duration = 0;
    this.running = false;
    this.ended = false;
    this.failed = false;
  }

  /** Move the playhead (paused or playing). */
  seek(sec: number) {
    if (!this.url) return;
    const t = Math.min(Math.max(0, sec), this.duration || sec);
    if (Math.abs(this.el.currentTime - t) > 0.0005) this.el.currentTime = t;
    this.smoother.reset();
    this.ended = false;
  }

  /** Start playing from `sec` at `rate`. Resolves when playback was requested; `running` follows `playing`. */
  async start(sec: number, rate: number): Promise<void> {
    if (!this.url) return;
    await this.prime();
    this.failed = false;
    this.seek(sec);
    this.el.playbackRate = clampRate(rate);
    this.el.preservesPitch = true;
    this.smoother.reset();
    try {
      await this.el.play();
    } catch {
      this.failed = true;
      this.running = false;
    }
  }

  pause() {
    this.el.pause();
    this.running = false;
  }

  setRate(rate: number) {
    const r = clampRate(rate);
    if (this.el.playbackRate !== r) this.el.playbackRate = r;
  }

  /** Raw media clock in seconds. */
  rawTime(): number {
    return this.el.currentTime;
  }

  close() {
    this.unload();
    void this.ctx?.close();
    this.ctx = undefined;
    this.musicGain = this.clickGain = undefined;
  }
}
