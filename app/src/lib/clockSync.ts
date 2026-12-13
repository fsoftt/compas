/**
 * Smooths the audio element's `currentTime`, which advances in coarse steps, into a steady clock
 * driven by `performance.now()` and corrected toward every new reading. The audio stays the master:
 * a reading always pulls the estimate toward it, so errors never accumulate (no drift), and a jump
 * larger than `SNAP` (seek, stall) is followed at once.
 */
export const SNAP = 0.1;
export const GAIN = 0.2;

export class ClockSmoother {
  private base = 0;
  private at = 0;
  private lastRaw = NaN;
  private started = false;

  /** Forget everything (after a seek or when playback starts). */
  reset() {
    this.started = false;
    this.lastRaw = NaN;
  }

  /** Estimate at perf time `nowMs`, at playback speed `rate`, without a new reading. */
  now(nowMs: number, rate: number): number {
    return this.base + ((nowMs - this.at) / 1000) * rate;
  }

  /** Feed the latest `currentTime` reading (seconds); returns the smoothed estimate. */
  update(raw: number, nowMs: number, rate: number): number {
    if (!this.started) {
      this.base = raw;
      this.at = nowMs;
      this.lastRaw = raw;
      this.started = true;
      return raw;
    }
    const predicted = this.now(nowMs, rate);
    if (raw !== this.lastRaw) {
      const err = raw - predicted;
      this.lastRaw = raw;
      this.base = Math.abs(err) > SNAP ? raw : predicted + err * GAIN;
      this.at = nowMs;
      return this.base;
    }
    return predicted;
  }
}
