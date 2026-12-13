import type { Peaks } from './peaks';
import type { BpmEstimate } from './bpm';
import type { WorkerReply, WorkerRequest } from './audio.worker';

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;

/** Decodes audio (async, the browser does it off the main thread) and runs the maths in a Web Worker. */
export class AudioAnalyzer {
  private worker?: Worker;
  private seq = 0;
  private pending = new Map<number, { resolve: (r: WorkerReply) => void; reject: (e: Error) => void }>();
  /** Whether the worker holds the decoded audio of the current file (needed for the tempo suggestion). */
  hasAudio = false;

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./audio.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<WorkerReply>) => {
      const p = this.pending.get(e.data.id);
      this.pending.delete(e.data.id);
      p?.resolve(e.data);
    };
    w.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new Error(e.message || 'worker error'));
      this.pending.clear();
    };
    this.worker = w;
    return w;
  }

  private call(
    msg: DistributiveOmit<WorkerRequest, 'id'>,
    transfer: Transferable[] = [],
  ): Promise<WorkerReply> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ensure().postMessage({ ...msg, id }, transfer);
    });
  }

  /** Decode a file to channel data. Rejects when the format cannot be decoded. */
  async decode(blob: Blob): Promise<{ channels: Float32Array[]; sampleRate: number; duration: number }> {
    const bytes = await blob.arrayBuffer();
    const Ctx =
      globalThis.OfflineAudioContext ??
      (globalThis as never as { webkitOfflineAudioContext: typeof OfflineAudioContext })
        .webkitOfflineAudioContext;
    const ctx = new Ctx(1, 1, 44100);
    const buf = await ctx.decodeAudioData(bytes);
    const channels: Float32Array[] = [];
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const a = new Float32Array(buf.length);
      buf.copyFromChannel(a, c);
      channels.push(a);
    }
    return { channels, sampleRate: buf.sampleRate, duration: buf.duration };
  }

  /** Decode and compute peaks in the worker. */
  async analyze(blob: Blob): Promise<{ peaks: Peaks; duration: number }> {
    const d = await this.decode(blob);
    const r = await this.call(
      { type: 'peaks', channels: d.channels, sampleRate: d.sampleRate },
      d.channels.map((c) => c.buffer),
    );
    if (!r.ok || !r.peaks) throw new Error(r.ok ? 'no peaks' : r.error);
    this.hasAudio = true;
    return { peaks: r.peaks, duration: d.duration };
  }

  /** Tempo suggestion; decodes the file again when the worker has not seen it (peaks came from the cache). */
  async suggestTempo(blob: Blob): Promise<BpmEstimate | undefined> {
    if (!this.hasAudio) await this.analyze(blob);
    const r = await this.call({ type: 'bpm' });
    if (!r.ok) throw new Error(r.error);
    return r.bpm ?? undefined;
  }

  /** Forget the decoded audio (file replaced or removed). */
  reset() {
    this.hasAudio = false;
  }

  dispose() {
    this.worker?.terminate();
    this.worker = undefined;
    this.pending.clear();
    this.hasAudio = false;
  }
}
