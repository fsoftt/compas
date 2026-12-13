/** Short Web Audio tick for the count click. Created lazily from a user gesture (autoplay rules). */
export class Metronome {
  private ctx: AudioContext | undefined;
  /** Test hook: ticks played so far, and how many were accented. */
  ticks = 0;
  accents = 0;

  /** Call from a click handler so the browser lets the audio context run. */
  prime() {
    try {
      this.ctx ??= new (
        globalThis.AudioContext ??
        (globalThis as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      )();
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch {
      /* no audio available */
    }
  }

  tick(accent: boolean) {
    this.ticks++;
    if (accent) this.accents++;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = accent ? 1568 : 1046;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  close() {
    void this.ctx?.close();
    this.ctx = undefined;
  }
}
