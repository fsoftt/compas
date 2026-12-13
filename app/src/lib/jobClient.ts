import type { WorkerIn, WorkerOut } from './files.worker';
import type { JobRequest, JobResult } from './jobs';

export class JobCancelled extends Error {
  constructor() {
    super('cancelled');
  }
}
export class JobError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export interface Job<T extends JobResult> {
  promise: Promise<T>;
  /** Stops the worker at once (nothing half-written is kept). */
  cancel(): void;
}

/** Run a job in a fresh Web Worker; the PDF / zip libraries are loaded only inside it. */
export function startJob<T extends JobResult = JobResult>(
  req: JobRequest,
  onProgress?: (done: number, total: number) => void,
  transfer: Transferable[] = [],
): Job<T> {
  const worker = new Worker(new URL('./files.worker.ts', import.meta.url), { type: 'module' });
  let settle: { resolve: (v: T) => void; reject: (e: Error) => void };
  const promise = new Promise<T>((resolve, reject) => (settle = { resolve, reject }));
  worker.onmessage = (e: MessageEvent<WorkerOut>) => {
    const m = e.data;
    if (m.type === 'progress') onProgress?.(m.done, m.total);
    else {
      worker.terminate();
      if (m.type === 'done') settle.resolve(m.result as T);
      else settle.reject(new JobError(m.code));
    }
  };
  worker.onerror = (e) => {
    worker.terminate();
    settle.reject(new JobError(e.message || 'worker'));
  };
  worker.postMessage({ id: 1, req } satisfies WorkerIn, transfer);
  return {
    promise,
    cancel() {
      worker.terminate();
      settle.reject(new JobCancelled());
    },
  };
}
