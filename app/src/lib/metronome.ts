import type { AudioEngine } from './audioEngine';

/** Short Web Audio tick for the count click. Scheduled on the audio clock, ahead of time. */
export class Metronome {
  /** Test hook: ticks scheduled so far, and how many were accented. */
  ticks = 0;
  accents = 0;
  /** Test hook: the most recent scheduled ticks (audio-context time, accent, count, expected audio second). */
  log: { when: number; accent: boolean; n: number; sec: number }[] = [];

  constructor(private engine: AudioEngine) {}

  /** Call from a click handler so the browser lets the audio context run. */
  prime() {
    void this.engine.prime();
  }

  /** Schedule a tick at audio-context time `when` (seconds; past times play now). */
  tickAt(when: number, accent: boolean, n = 0, sec = 0) {
    this.ticks++;
    if (accent) this.accents++;
    this.log.push({ when, accent, n, sec });
    if (this.log.length > 2000) this.log.splice(0, 500);
    const ctx = this.engine.ctx;
    const bus = this.engine.clickBus;
    if (!ctx || !bus || ctx.state !== 'running') return;
    const t = Math.max(ctx.currentTime, when);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = accent ? 1568 : 1046;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, t + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    osc.connect(gain).connect(bus);
    osc.start(t);
    osc.stop(t + 0.07);
  }

  /** Tick right now. */
  tick(accent: boolean) {
    this.tickAt(this.engine.ctx?.currentTime ?? 0, accent);
  }
}
