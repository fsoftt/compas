/** Tempo estimate from the audio: onset envelope and a comb-filter search. A suggestion, never applied silently. */

export const BPM_MIN = 60;
export const BPM_MAX = 200;
const ENV_RATE = 200; // onset envelope frames per second
const MAX_SECONDS = 120;

export interface BpmEstimate {
  bpm: number;
  /** Best score relative to the average score over all tempos, > 1; higher = clearer pulse. */
  confidence: number;
}

/** Positive energy changes of the signal, `ENV_RATE` frames per second, lightly smoothed. */
export function onsetEnvelope(samples: Float32Array, sampleRate: number): Float32Array {
  const hop = Math.max(1, Math.round(sampleRate / ENV_RATE));
  const n = Math.min(Math.floor(samples.length / hop), MAX_SECONDS * ENV_RATE);
  const energy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++) sum += Math.abs(samples[j]);
    energy[i] = sum / hop;
  }
  const flux = new Float32Array(n);
  for (let i = 1; i < n; i++) flux[i] = Math.max(0, energy[i] - energy[i - 1]);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = 0.25 * (flux[i - 1] ?? 0) + 0.5 * flux[i] + 0.25 * (flux[i + 1] ?? 0);
  }
  return out;
}

/** Mean onset strength on a beat grid of `period` frames, best over the grid's phase. */
function gridScore(env: Float32Array, period: number): number {
  const n = env.length;
  let best = 0;
  const step = Math.max(0.5, period / 64);
  for (let phase = 0; phase < period; phase += step) {
    let sum = 0;
    let count = 0;
    for (let p = phase; p < n - 1; p += period) {
      sum += env[Math.round(p)];
      count++;
    }
    if (count >= 4) best = Math.max(best, sum / count);
  }
  return best;
}

/**
 * Estimate the tempo of `samples` (mono). Undefined for silence or when there are too few onsets.
 * Between equally good tempos (x and x/2) the faster one wins; tempos outside 60..200 are not considered.
 */
export function estimateBpm(samples: Float32Array, sampleRate: number): BpmEstimate | undefined {
  const env = onsetEnvelope(samples, sampleRate);
  if (env.length < ENV_RATE * 4) return undefined;
  let peak = 0;
  for (const v of env) peak = Math.max(peak, v);
  if (peak < 1e-6) return undefined;

  let bestBpm = 0;
  let best = 0;
  let total = 0;
  let count = 0;
  for (let bpm = BPM_MAX; bpm >= BPM_MIN; bpm -= 0.25) {
    const score = gridScore(env, (ENV_RATE * 60) / bpm);
    total += score;
    count++;
    // a mild preference for the usual range, and a margin so ties keep the faster tempo
    const weighted = score * (bpm >= 80 && bpm <= 160 ? 1 : 0.9);
    if (weighted > best * 1.02) {
      best = weighted;
      bestBpm = bpm;
    }
  }
  if (!bestBpm) return undefined;
  // refine: the centre of the plateau of near-best tempos around the winner
  let top = 0;
  const fine: { bpm: number; score: number }[] = [];
  for (let bpm = bestBpm - 1; bpm <= bestBpm + 1.0001; bpm += 0.05) {
    const score = gridScore(env, (ENV_RATE * 60) / bpm);
    fine.push({ bpm, score });
    top = Math.max(top, score);
  }
  const plateau = fine.filter((f) => f.score >= top * 0.97);
  const refined = plateau.reduce((a, f) => a + f.bpm, 0) / plateau.length;
  const mean = total / count;
  return { bpm: Math.round(refined * 10) / 10, confidence: mean > 0 ? best / mean : 0 };
}

/** Test and demo helper: a mono click track (short decaying bursts) at a constant tempo. */
export function clickTrack(bpm: number, seconds: number, sampleRate = 44100, startSec = 0): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate));
  const period = (60 / bpm) * sampleRate;
  const len = Math.round(sampleRate * 0.02);
  for (let k = 0; ; k++) {
    const at = Math.round(startSec * sampleRate + k * period);
    if (at >= out.length) break;
    for (let i = 0; i < len && at + i < out.length; i++) {
      out[at + i] += Math.sin((2 * Math.PI * 1000 * i) / sampleRate) * Math.exp(-i / (len / 4));
    }
  }
  return out;
}
