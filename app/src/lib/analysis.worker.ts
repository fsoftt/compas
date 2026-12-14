/// <reference lib="webworker" />
import { assign, type AssignOptions } from './assign';
import { CollisionAnalyzer, suggestFix, type FixSuggestion, type Issue } from './collisions';
import type { Pt } from './geometry';
import type { Project } from './model';

/** Heavy math off the UI thread: collision analysis (incremental), fix suggestions and performer assignment. */
export type AnalysisIn =
  | { id: number; type: 'analyze'; project: Project; force?: boolean }
  | { id: number; type: 'fix'; project: Project; issue: Issue }
  | { id: number; type: 'assign'; from: Pt[]; to: Pt[]; opts: AssignOptions };

export type AnalysisOut =
  | { id: number; type: 'issues'; issues: Issue[]; recomputed: number; ms: number }
  | { id: number; type: 'fix'; fix: FixSuggestion | null; ms: number }
  | { id: number; type: 'assign'; result: number[]; ms: number }
  | { id: number; type: 'error'; message: string };

const analyzer = new CollisionAnalyzer();

self.onmessage = (e: MessageEvent<AnalysisIn>) => {
  const m = e.data;
  const post = (o: AnalysisOut) => (self as unknown as Worker).postMessage(o);
  const t0 = performance.now();
  try {
    if (m.type === 'analyze') {
      const issues = analyzer.update(m.project, m.force);
      post({ id: m.id, type: 'issues', issues, recomputed: analyzer.recomputed, ms: performance.now() - t0 });
    } else if (m.type === 'fix') {
      post({ id: m.id, type: 'fix', fix: suggestFix(m.project, m.issue), ms: performance.now() - t0 });
    } else {
      post({ id: m.id, type: 'assign', result: assign(m.from, m.to, m.opts), ms: performance.now() - t0 });
    }
  } catch (err) {
    post({ id: m.id, type: 'error', message: err instanceof Error ? err.message : 'error' });
  }
};
