import type { AnalysisIn, AnalysisOut } from './analysis.worker';
import type { AssignOptions } from './assign';
import type { FixSuggestion, Issue } from './collisions';
import type { Pt } from './geometry';
import type { Project } from './model';

type Distribute<T> = T extends unknown ? Omit<T, 'id'> : never;

/** Talks to the analysis Web Worker (created on first use, kept for the session). */
export class AnalysisClient {
  private worker: Worker | undefined;
  private seq = 0;
  private waiting = new Map<number, { resolve: (o: AnalysisOut) => void; reject: (e: Error) => void }>();

  private ask(msg: Distribute<AnalysisIn>): Promise<AnalysisOut> {
    if (!this.worker) {
      const w = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<AnalysisOut>) => {
        const p = this.waiting.get(e.data.id);
        this.waiting.delete(e.data.id);
        if (!p) return;
        if (e.data.type === 'error') p.reject(new Error(e.data.message));
        else p.resolve(e.data);
      };
      w.onerror = (e) => {
        for (const p of this.waiting.values()) p.reject(new Error(e.message || 'worker'));
        this.waiting.clear();
      };
      this.worker = w;
    }
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.worker!.postMessage({ ...msg, id } as AnalysisIn);
    });
  }

  async analyze(project: Project, force = false) {
    const o = await this.ask({ type: 'analyze', project, force });
    if (o.type !== 'issues') throw new Error('bad reply');
    return { issues: o.issues, recomputed: o.recomputed, ms: o.ms };
  }
  async fix(project: Project, issue: Issue): Promise<FixSuggestion | null> {
    const o = await this.ask({ type: 'fix', project, issue });
    if (o.type !== 'fix') throw new Error('bad reply');
    return o.fix;
  }
  async assign(from: Pt[], to: Pt[], opts: AssignOptions): Promise<number[]> {
    const o = await this.ask({ type: 'assign', from, to, opts });
    if (o.type !== 'assign') throw new Error('bad reply');
    return o.result;
  }
  dispose() {
    this.worker?.terminate();
    this.worker = undefined;
    for (const p of this.waiting.values()) p.reject(new Error('disposed'));
    this.waiting.clear();
  }
}
