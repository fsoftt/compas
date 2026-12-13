/** Waveform peaks: pure functions, run inside a Web Worker for real files. */

/** Samples per peak of each resolution level, finest first. */
export const PEAK_LEVELS = [128, 512, 2048, 8192, 32768];
export const PEAKS_VERSION = 1;

export interface PeakLevel {
  /** Samples summarised by each peak. */
  spp: number;
  /** min, max pairs: data[2i], data[2i + 1]. */
  data: Float32Array;
}

export interface Peaks {
  v: number;
  sampleRate: number;
  /** Samples of the (mono) signal. */
  length: number;
  duration: number;
  levels: PeakLevel[];
}

/** Mono mix of the channels (average). Does not modify the input. */
export function mixMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const n = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(n);
  const k = 1 / channels.length;
  for (const c of channels) for (let i = 0; i < n; i++) out[i] += c[i] * k;
  return out;
}

/** min/max pairs of consecutive blocks of `spp` samples (the last block may be shorter). */
export function computePeaks(samples: Float32Array, spp: number): Float32Array {
  const n = Math.ceil(samples.length / spp);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const end = Math.min(samples.length, (i + 1) * spp);
    let lo = Infinity;
    let hi = -Infinity;
    for (let j = i * spp; j < end; j++) {
      const v = samples[j];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    out[i * 2] = lo;
    out[i * 2 + 1] = hi;
  }
  return out;
}

/** Merge `factor` consecutive peaks into one (coarser level from a finer one). */
export function mergePeaks(data: Float32Array, factor: number): Float32Array {
  const n = Math.ceil(data.length / 2 / factor);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    let lo = Infinity;
    let hi = -Infinity;
    const end = Math.min(data.length / 2, (i + 1) * factor);
    for (let j = i * factor; j < end; j++) {
      if (data[j * 2] < lo) lo = data[j * 2];
      if (data[j * 2 + 1] > hi) hi = data[j * 2 + 1];
    }
    out[i * 2] = lo;
    out[i * 2 + 1] = hi;
  }
  return out;
}

/** All levels: the finest is computed from the samples, each coarser one from the previous. */
export function buildPeaks(samples: Float32Array, sampleRate: number, levels = PEAK_LEVELS): Peaks {
  const out: PeakLevel[] = [];
  levels.forEach((spp, i) => {
    out.push({
      spp,
      data: i === 0 ? computePeaks(samples, spp) : mergePeaks(out[i - 1].data, spp / levels[i - 1]),
    });
  });
  return {
    v: PEAKS_VERSION,
    sampleRate,
    length: samples.length,
    duration: samples.length / sampleRate,
    levels: out,
  };
}

/** Coarsest level that still has at least one peak per pixel (so drawing never looks blocky). */
export function pickLevel(peaks: Peaks, samplesPerPx: number): PeakLevel {
  let best = peaks.levels[0];
  for (const l of peaks.levels) if (l.spp <= samplesPerPx) best = l;
  return best;
}

/**
 * One min/max pair per pixel column for the window starting at `t0` seconds, `secPerPx` per column.
 * Columns outside the audio are 0, 0.
 */
export function peakColumns(peaks: Peaks, t0: number, secPerPx: number, widthPx: number): Float32Array {
  const level = pickLevel(peaks, secPerPx * peaks.sampleRate);
  const out = new Float32Array(widthPx * 2);
  const peakDur = level.spp / peaks.sampleRate;
  const n = level.data.length / 2;
  for (let x = 0; x < widthPx; x++) {
    const a = (t0 + x * secPerPx) / peakDur;
    const b = (t0 + (x + 1) * secPerPx) / peakDur;
    let i0 = Math.floor(a);
    const i1 = Math.max(i0, Math.ceil(b) - 1);
    if (i1 < 0 || i0 >= n) continue;
    i0 = Math.max(0, i0);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = i0; i <= Math.min(n - 1, i1); i++) {
      if (level.data[i * 2] < lo) lo = level.data[i * 2];
      if (level.data[i * 2 + 1] > hi) hi = level.data[i * 2 + 1];
    }
    if (hi >= lo) {
      out[x * 2] = lo;
      out[x * 2 + 1] = hi;
    }
  }
  return out;
}
