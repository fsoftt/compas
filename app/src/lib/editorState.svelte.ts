import type { Pt } from './geometry';
import { bounds } from './geometry';
import { History } from './history';
import {
  addPerformers,
  cloneSet,
  deleteSet,
  editPerformer,
  insertSet,
  movePerformers,
  removePerformers,
  renameSet,
  reorderSet,
  setCounts,
  updateSection,
  type Move,
  type ProjectCommand,
} from './commands';
import {
  DEFAULT_COUNTS,
  newId,
  newSet,
  venueSize,
  type Performer,
  type Project,
  type Section,
} from './model';
import { nextLabelNumber, placeBlock } from './placement';
import { presetById } from './presets';
import { saveProject } from './storage';
import { clearDirtySnapshot, writeDirtySnapshot } from './recovery';
import { defaultRegion } from './viewport';

/** Autosave delay after the last change. */
export const SAVE_DEBOUNCE_MS = 300;

export type SaveState = 'saved' | 'saving' | 'error';

/** Editable state of one open project: model, selection, current set, undo history and autosave. */
export class EditorStore {
  project = $state<Project>() as Project;
  /** Bumped on every change; the renderer and autosave watch it. */
  rev = $state(0);
  selection = $state<string[]>([]);
  curSet = $state(0);
  save = $state<SaveState>('saved');
  canUndo = $state(false);
  canRedo = $state(false);
  /** Bumped when the view should fit the current selection (e.g. after adding performers). */
  focusSeq = $state(0);

  private history = new History<Project>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private dirty = false;
  private saving: Promise<void> = Promise.resolve();

  constructor(p: Project) {
    this.project = p;
  }

  get set() {
    return this.project.sets[Math.min(this.curSet, this.project.sets.length - 1)];
  }
  get prevSet() {
    return this.curSet > 0 ? this.project.sets[this.curSet - 1] : undefined;
  }

  /** Positions of the current set as plain points (id -> point). */
  positions(): Record<string, Pt> {
    return this.set.positions;
  }

  private touch(undone?: ProjectCommand) {
    this.rev++;
    this.canUndo = this.history.canUndo;
    this.canRedo = this.history.canRedo;
    // drop selected ids that no longer exist
    const ids = this.project.performers.map((p) => p.id);
    if (this.selection.some((id) => !ids.includes(id)))
      this.selection = this.selection.filter((id) => ids.includes(id));
    if (this.curSet >= this.project.sets.length) this.curSet = this.project.sets.length - 1;
    // undo/redo of a change in another set: show it
    if (undone?.setId) {
      const i = this.project.sets.findIndex((s) => s.id === undone.setId);
      if (i >= 0) this.curSet = i;
    }
    this.markDirty();
  }

  exec(cmd: ProjectCommand) {
    this.history.exec(this.project, cmd);
    this.touch();
  }
  undo() {
    const c = this.history.undo(this.project);
    if (c) this.touch(c);
  }
  redo() {
    const c = this.history.redo(this.project);
    if (c) this.touch(c);
  }

  /** Non-undoable settings change (grid, snap, ghost...). */
  setSetting<K extends keyof Project['settings']>(key: K, value: Project['settings'][K]) {
    this.project.settings[key] = value;
    this.rev++;
    this.markDirty();
  }

  // ---- autosave -------------------------------------------------------------------------
  private markDirty() {
    this.dirty = true;
    this.save = 'saving';
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), SAVE_DEBOUNCE_MS);
  }

  /** Write now (also used on page hide). Async; never blocks the UI. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    if (!this.dirty) return this.saving;
    this.dirty = false;
    const snap = $state.snapshot(this.project) as Project;
    const stamp = Date.now();
    this.saving = this.saving
      .then(() => saveProject(snap, stamp))
      .then(() => {
        if (!this.dirty) {
          this.save = 'saved';
          clearDirtySnapshot(snap.id);
        }
      })
      .catch(() => {
        this.save = 'error';
      });
    return this.saving;
  }

  /**
   * Page is going away (pagehide / tab hidden): start the async save and also write the project to
   * localStorage synchronously, because an IndexedDB write may never finish. loadProject recovers it.
   */
  flushNow() {
    if (this.dirty || this.save === 'saving') {
      writeDirtySnapshot($state.snapshot(this.project) as Project, Date.now());
    }
    void this.flush();
  }

  // ---- selection ------------------------------------------------------------------------
  select(ids: string[]) {
    this.selection = ids;
  }
  toggle(id: string) {
    this.selection = this.selection.includes(id)
      ? this.selection.filter((x) => x !== id)
      : [...this.selection, id];
  }
  selectAll() {
    this.selection = this.project.performers.map((p) => p.id);
  }

  /** Selected ids in the requested order: selection order or label (natural) order. */
  orderedSelection(by: 'selection' | 'label'): string[] {
    if (by === 'selection') return [...this.selection];
    const label = (id: string) => this.project.performers.find((p) => p.id === id)?.label ?? '';
    return [...this.selection].sort((a, b) => label(a).localeCompare(label(b), undefined, { numeric: true }));
  }

  selectionBounds() {
    const pos = this.positions();
    return bounds(this.selection.filter((id) => pos[id]).map((id) => pos[id]));
  }

  // ---- positions ------------------------------------------------------------------------
  /** Move the given performers to new points in the current set (one undo step). */
  moveTo(targets: Record<string, Pt>, label = 'move', mergeKey?: string) {
    const pos = this.positions();
    const moves: Move[] = [];
    for (const [id, to] of Object.entries(targets)) {
      const from = pos[id];
      if (from && (from.x !== to.x || from.y !== to.y))
        moves.push({ id, from: { x: from.x, y: from.y }, to });
    }
    if (moves.length) this.exec(movePerformers(this.set.id, moves, label, mergeKey));
  }

  nudge(dx: number, dy: number) {
    const pos = this.positions();
    const t: Record<string, Pt> = {};
    for (const id of this.selection) if (pos[id]) t[id] = { x: pos[id].x + dx, y: pos[id].y + dy };
    this.moveTo(t, 'nudge', `nudge:${this.set.id}`);
  }

  // ---- performers -----------------------------------------------------------------------
  /** Add n performers of an instrument. Section is created when missing; prefix/color update the section. */
  addPerformers(instrument: string, n: number, opts: { prefix?: string; color?: string; name?: string }) {
    const preset = presetById(instrument);
    const existing = this.project.sections.find((s) => s.id === instrument);
    const prefix = (opts.prefix ?? existing?.prefix ?? preset?.prefix ?? 'P').trim() || 'P';
    const color = opts.color ?? existing?.color ?? preset?.color ?? '#ffffff';
    const sec: Section = existing ?? { id: instrument, name: opts.name ?? instrument, prefix, color };
    if (existing && (existing.prefix !== prefix || existing.color !== color)) {
      this.exec(updateSection(existing.id, { prefix, color }));
    }
    const start = nextLabelNumber(
      this.project.performers.filter((p) => p.section === sec.id).map((p) => p.label),
      prefix,
    );
    const performers: Performer[] = Array.from({ length: n }, (_, i) => ({
      id: newId(),
      label: `${prefix}${start + i}`,
      instrument,
      section: sec.id,
      color,
    }));
    const { w, h } = venueSize(this.project.venue);
    const region = defaultRegion(this.project.venue);
    const c = { x: region.x + region.w / 2, y: Math.min(h, Math.max(0, region.y + region.h / 2)) };
    const taken = Object.values(this.positions());
    const pts = placeBlock(n, c, taken, 2, 2, { w, h });
    this.exec(addPerformers(performers, pts, existing ? [] : [{ ...sec, prefix, color }]));
    this.select(performers.map((p) => p.id));
    this.focusSeq++;
  }

  removeSelected() {
    if (!this.selection.length) return;
    this.exec(removePerformers([...this.selection]));
  }
  removePerformer(id: string) {
    this.exec(removePerformers([id]));
  }
  editPerformer(id: string, patch: Partial<Omit<Performer, 'id'>>) {
    this.exec(editPerformer(id, patch));
  }

  // ---- sets -----------------------------------------------------------------------------
  /** New set after the current one with the same positions. */
  addSet() {
    const src = this.set;
    const s = newSet(`Set ${this.project.sets.length + 1}`, DEFAULT_COUNTS, cloneSet(src).positions);
    this.exec(insertSet(s, this.curSet + 1));
    this.curSet += 1;
  }
  duplicateSet(suffix: string) {
    const src = cloneSet(this.set);
    const s = { ...src, id: newId(), name: `${src.name} ${suffix}` };
    this.exec(insertSet(s, this.curSet + 1));
    this.curSet += 1;
  }
  deleteSet() {
    if (this.project.sets.length <= 1) return;
    const i = this.curSet;
    this.exec(deleteSet(i));
    this.curSet = Math.min(i, this.project.sets.length - 1);
  }
  renameSet(name: string) {
    const n = name.trim();
    if (n && n !== this.set.name) this.exec(renameSet(this.set.id, n));
  }
  setCounts(counts: number) {
    const c = Math.max(1, Math.min(999, Math.round(counts)));
    if (Number.isFinite(c) && c !== this.set.counts) this.exec(setCounts(this.set.id, c));
  }
  moveSet(dir: -1 | 1) {
    const to = this.curSet + dir;
    if (to < 0 || to >= this.project.sets.length) return;
    this.exec(reorderSet(this.curSet, to, this.set.id));
    this.curSet = to;
  }
  goSet(i: number) {
    this.curSet = Math.max(0, Math.min(this.project.sets.length - 1, i));
  }
}
