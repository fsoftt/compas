/// <reference lib="webworker" />
import { buildPeaks, mixMono } from './peaks';
import { estimateBpm } from './bpm';

/** Heavy audio maths off the main thread: waveform peaks and the tempo suggestion. */
export type WorkerRequest =
  { id: number; type: 'peaks'; channels: Float32Array[]; sampleRate: number } | { id: number; type: 'bpm' };

export type WorkerReply =
  | {
      id: number;
      ok: true;
      peaks?: ReturnType<typeof buildPeaks>;
      bpm?: ReturnType<typeof estimateBpm> | null;
    }
  | { id: number; ok: false; error: string };

let mono: Float32Array | undefined;
let rate = 44100;

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const m = e.data;
  try {
    if (m.type === 'peaks') {
      mono = mixMono(m.channels);
      rate = m.sampleRate;
      const peaks = buildPeaks(mono, rate);
      (self as unknown as Worker).postMessage({ id: m.id, ok: true, peaks } satisfies WorkerReply, [
        ...peaks.levels.map((l) => l.data.buffer),
      ]);
    } else if (m.type === 'bpm') {
      if (!mono) throw new Error('no audio loaded');
      const bpm = estimateBpm(mono, rate) ?? null;
      (self as unknown as Worker).postMessage({ id: m.id, ok: true, bpm } satisfies WorkerReply);
    }
  } catch (err) {
    (self as unknown as Worker).postMessage({
      id: m.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies WorkerReply);
  }
};
