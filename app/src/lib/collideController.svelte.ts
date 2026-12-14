import { AnalysisClient } from './analysisClient';
import { collideSettingsOf, countBySet, countByKind, type FixSuggestion, type Issue } from './collisions';
import type { EditorStore } from './editorState.svelte';
import type { Pt } from './geometry';
import type { Project } from './model';

/** Wait after the last edit before analysing again. */
export const COLLIDE_DEBOUNCE_MS = 250;

/** Collision analysis of an open project: debounced, in a worker, incremental. */
export class CollideController {
  issues = $state.raw<Issue[]>([]);
  busy = $state(false);
  /** Milliseconds the last analysis took inside the worker, and how many sets it had to redo. */
  lastMs = $state(0);
  lastRecomputed = $state(0);
  /** Analyses finished (test hook). */
  runs = $state(0);
  counts = $derived(countByKind(this.issues));
  bySet = $derived.by(() => countBySet(this.issues, this.store.project.sets.length));
  /** Where a jump should draw attention for a moment. */
  flash = $state.raw<{ x: number; y: number; until: number } | null>(null);
  /** Suggested fix being previewed. */
  fix = $state.raw<{ issue: Issue; fix: FixSuggestion } | null>(null);
  fixBusy = $state(false);

  private timer: ReturnType<typeof setTimeout> | undefined;
  private seq = 0;
  readonly client: AnalysisClient;

  constructor(
    private store: EditorStore,
    client?: AnalysisClient,
  ) {
    this.client = client ?? new AnalysisClient();
  }

  get settings() {
    return collideSettingsOf(this.store.project);
  }

  private snapshot(): Project {
    return $state.snapshot(this.store.project) as Project;
  }

  /** Analyse after the debounce (call on every change). */
  schedule(immediate = false) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), immediate ? 0 : COLLIDE_DEBOUNCE_MS);
  }

  /** Analyse now; resolves when the (latest) result is in. `force` redoes every set. */
  async run(force = false) {
    clearTimeout(this.timer);
    const mine = ++this.seq;
    this.busy = true;
    try {
      const r = await this.client.analyze(this.snapshot(), force);
      if (mine !== this.seq) return r; // a newer request supersedes this one
      this.issues = r.issues;
      this.lastMs = r.ms;
      this.lastRecomputed = r.recomputed;
      this.runs++;
      // a fix preview of something that is no longer there goes away
      if (this.fix && !r.issues.some((i) => i.key === this.fix!.issue.key)) this.fix = null;
      return r;
    } catch {
      return undefined;
    } finally {
      if (mine === this.seq) this.busy = false;
    }
  }

  focus(x: number, y: number, ms = 2200) {
    this.flash = { x, y, until: performance.now() + ms };
  }

  async preview(issue: Issue) {
    this.fixBusy = true;
    this.fix = null;
    try {
      const f = await this.client.fix(this.snapshot(), issue);
      this.fix = f ? { issue, fix: f } : null;
      return f;
    } finally {
      this.fixBusy = false;
    }
  }
  cancelFix() {
    this.fix = null;
  }
  /** Apply the previewed bow as one undoable change. */
  applyFix(): boolean {
    const f = this.fix;
    if (!f) return false;
    const { fix, issue } = f;
    this.store.pause();
    this.store.goSet(fix.setIndex);
    if (!this.store.editable) return false;
    this.store.setCtrl({ [fix.id]: fix.ctrl as Pt });
    this.store.select([issue.a, ...(issue.b ? [issue.b] : [])]);
    this.fix = null;
    this.schedule(true);
    return true;
  }

  dispose() {
    clearTimeout(this.timer);
    this.seq++;
    this.client.dispose();
  }
}
