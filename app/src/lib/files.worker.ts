/// <reference lib="webworker" />
import { runJob, type JobRequest, type JobResult } from './jobs';
import { ImportError } from './compasFile';

export type WorkerIn = { id: number; req: JobRequest };
export type WorkerOut =
  | { id: number; type: 'progress'; done: number; total: number }
  | { id: number; type: 'done'; result: JobResult }
  | { id: number; type: 'error'; code: string };

self.onmessage = async (e: MessageEvent<WorkerIn>) => {
  const { id, req } = e.data;
  try {
    const result = await runJob(req, (done, total) =>
      (self as unknown as Worker).postMessage({ id, type: 'progress', done, total } satisfies WorkerOut),
    );
    const transfer: Transferable[] = [];
    if ('bytes' in result) transfer.push(result.bytes.buffer as ArrayBuffer);
    else if ('band' in result) {
      for (const a of Object.values(result.band.audio)) transfer.push(a.bytes.buffer as ArrayBuffer);
    } else if (result.unpacked.audio) transfer.push(result.unpacked.audio.bytes.buffer as ArrayBuffer);
    (self as unknown as Worker).postMessage({ id, type: 'done', result } satisfies WorkerOut, transfer);
  } catch (err) {
    const code = err instanceof ImportError ? err.code : err instanceof Error ? err.message : 'error';
    (self as unknown as Worker).postMessage({ id, type: 'error', code } satisfies WorkerOut);
  }
};
