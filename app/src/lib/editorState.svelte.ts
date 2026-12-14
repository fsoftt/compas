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
  setHold,
  setStartMeasure,
  setAnchorMeasure,
  setPaths,
  setFacings,
  updateSection,
  type PathChange,
  type FacingChange,
  type Move,
  type ProjectCommand,
} from './commands';
import {
  buildTimeline,
  clampTime,
  defaultCtrl,
  nearestSet,
  nextCount,
  nextSetTime,
  prevCount,
  prevSetTime,
  setAt,
  stepInfos,
} from './animation';
import {
  DEFAULT_COUNTS,
  defaultMusic,
  newId,
  newSet,
  venueSize,
  type AudioInfo,
  type DrillSet,
  type Facing,
  type Music,
  type Performer,
  type Project,
  type Section,
} from './model';
import { nextLabelNumber, placeBlock } from './placement';
import { applyBandCommand, type Band, type NameOf } from './bands';
import { presetById } from './presets';
import {
  compileTempo,
  planAnchors,
  countsToAnchor,
  formatMeasure,
  removeSegment,
  sanitizeSegments,
  setMeasures,
  upsertSegment,
  type Tempo,
} from './tempo';
import type { Peaks } from './peaks';
import { saveProject } from './storage';
import { clearDirtySnapshot, writeDirtySnapshot } from './recovery';
import { defaultRegion } from './viewport';

/** Most curve handles drawn at once. */
export const MAX_HANDLES = 8;

/** Autosave delay after the last change. */
export const SAVE_DEBOUNCE_MS = 300;

export type SaveState = 'saved' | 'saving' | 'error';

/** Editable state of one open project: model, selection, current set, undo history and autosave. */
export class EditorStore {
  project = $state<Project>() as Project;
  /** Bumped on every change; the renderer and autosave watch it. */
  rev = $state(0);
  selection = $state<string[]>([]);
  private _cur = $state(0);
  /** Playback clock in counts. Equals the arrival time of `curSet` while editing. */
  time = $state(0);
  playing = $state(false);
  // playback preferences (not part of the project)
  speed = $state(1);
  loop = $state(false);
  trails = $state(false);
  metronome = $state(false);
  musicVolume = $state(1);
  clickVolume = $state(0.8);
  /** Waveform peaks of the loaded audio (null while decoding, undefined when there is no audio). */
  peaks = $state.raw<Peaks | null | undefined>(undefined);
  /** Audio file is decoded / loaded into the player. */
  audioReady = $state(false);
  save = $state<SaveState>('saved');
  canUndo = $state(false);
  canRedo = $state(false);
  /** Bumped when the view should fit the current selection (e.g. after adding performers). */
  focusSeq = $state(0);
  /** Collision review of this editor session (set by the editor screen): issues per set for the set chips. */
  collide = $state.raw<{ bySet: number[] } | undefined>(undefined);

  private history = new History<Project>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private dirty = false;
  private saving: Promise<void> = Promise.resolve();

  constructor(p: Project) {
    this.project = p;
  }

  /** Timeline of the project (recomputed on every change). */
  tl = $derived.by(() => {
    void this.rev;
    return buildTimeline(this.project.sets);
  });
  /** The project's music (always present after migration). */
  get music(): Music {
    return (this.project.music ??= defaultMusic());
  }
  /** Tempo map compiled for the current project: counts <-> beats <-> measures <-> seconds. */
  tempo: Tempo = $derived.by(() => {
    void this.rev;
    return compileTempo(this.music, this.project.sets[0]?.startMeasure ?? 1);
  });
  /** Anchored sets that cannot reach their measure (kept at their stored counts; the UI warns). */
  anchorBroken = $state.raw<boolean[]>([]);
  /** Start measure label of every set ("1", "5", "7.3"). */
  setMeasureLabels = $derived.by(() => setMeasures(this.tl, this.tempo).map((p) => formatMeasure(p)));
  /** Every performer stands exactly on a set (arrived or holding). */
  atSet = $derived(setAt(this.tl, this.time).onSet);
  /** Editing is allowed only when stopped exactly on a set. */
  editable = $derived(!this.playing && this.atSet);

  get curSet() {
    return this._cur;
  }
  /** Jump to a set (its arrival time). */
  set curSet(i: number) {
    const n = this.project.sets.length;
    this._cur = Math.max(0, Math.min(n - 1, i));
    this.time = this.tl.arrive[this._cur] ?? 0;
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

  /**
   * Anchored sets keep their measure: whenever the tempo map, the first set's start or earlier counts and holds
   * change, the counts of the move into each anchored set are recomputed (silently, not an undo step).
   */
  private reconcileAnchors() {
    const sets = this.project.sets;
    const plan = planAnchors(sets, compileTempo(this.music, sets[0]?.startMeasure ?? 1));
    plan.counts.forEach((c, i) => {
      if (i > 0 && sets[i].counts !== c) sets[i].counts = c;
    });
    const same =
      plan.broken.length === this.anchorBroken.length &&
      plan.broken.every((b, i) => b === this.anchorBroken[i]);
    if (!same) this.anchorBroken = plan.broken;
  }

  private touch(undone?: ProjectCommand, wasAtSet = false) {
    this.reconcileAnchors();
    this.rev++;
    this.canUndo = this.history.canUndo;
    this.canRedo = this.history.canRedo;
    // drop selected ids that no longer exist
    const ids = this.project.performers.map((p) => p.id);
    if (this.selection.some((id) => !ids.includes(id)))
      this.selection = this.selection.filter((id) => ids.includes(id));
    if (this.curSet >= this.project.sets.length) this.curSet = this.project.sets.length - 1;
    else if (wasAtSet) this.time = this.tl.arrive[this._cur]; // counts or holds changed: stay on the set
    // undo/redo of a change in another set: show it
    if (undone?.setId) {
      const i = this.project.sets.findIndex((s) => s.id === undone.setId);
      if (i >= 0) this.curSet = i;
    }
    this.markDirty();
  }

  exec(cmd: ProjectCommand) {
    if (!this.editable) return;
    this.history.exec(this.project, cmd);
    this.touch(undefined, true);
  }
  undo() {
    if (!this.editable) return;
    const c = this.history.undo(this.project);
    if (c) this.touch(c, true);
  }
  redo() {
    if (!this.editable) return;
    const c = this.history.redo(this.project);
    if (c) this.touch(c, true);
  }

  /** Non-undoable settings change (grid, snap, ghost...). */
  setSetting<K extends keyof Project['settings']>(key: K, value: Project['settings'][K]) {
    this.project.settings[key] = value;
    this.rev++;
    if (this.atSet) this.time = this.tl.arrive[this._cur] ?? this.time;
    this.markDirty();
  }

  // ---- music ---------------------------------------------------------------------------
  /** Non-undoable change of the music block (tempo map, offset, audio). Keeps the clock where it is. */
  updateMusic(fn: (m: Music) => void) {
    fn(this.music);
    this.music.segments = sanitizeSegments(this.music.segments);
    // settings.tempo mirrors the first segment (older code and tests read it)
    this.project.settings.tempo = this.music.segments[0].bpm;
    this.reconcileAnchors();
    this.rev++;
    if (this.atSet) this.time = this.tl.arrive[this._cur] ?? this.time;
    this.markDirty();
  }
  /** Tempo (beats per minute) of the segment in force at the playhead, or of the one at `measure`. */
  setBpm(bpm: number, measure?: number) {
    const m = measure ?? this.currentMeasure();
    const k = this.tempo.segmentAtMeasure(m);
    const seg = this.tempo.segments[k];
    this.updateMusic((mu) => {
      mu.segments = upsertSegment(mu.segments, { ...seg, bpm });
    });
  }
  /** Seconds in the audio of measure 1's downbeat. */
  setOffset(sec: number) {
    const v = Math.max(0, Math.round(sec * 1000) / 1000);
    if (Number.isFinite(v)) this.updateMusic((mu) => void (mu.offset = v));
  }
  nudgeOffset(ms: number) {
    this.setOffset(this.music.offset + ms / 1000);
  }
  setPlayIntro(on: boolean) {
    this.updateMusic((mu) => void (mu.playIntro = on));
  }
  setCountUnit(u: 1 | 0.5) {
    this.updateMusic((mu) => void (mu.countUnit = u));
  }
  /** Tempo and / or meter change at a whole measure (replaces a change already there). */
  setChange(measure: number, change: { bpm?: number; beatsPerMeasure?: number; beatUnit?: number }) {
    const m = Math.max(1, Math.round(measure));
    const cur = this.tempo.segments[this.tempo.segmentAtMeasure(m)];
    this.updateMusic((mu) => {
      mu.segments = upsertSegment(mu.segments, {
        ...cur,
        ...change,
        startMeasure: m,
      });
    });
  }
  removeChange(measure: number) {
    this.updateMusic((mu) => void (mu.segments = removeSegment(mu.segments, measure)));
  }
  setAudio(audioId: string | undefined, audio: AudioInfo | undefined) {
    this.updateMusic((mu) => {
      if (audioId) {
        mu.audioId = audioId;
        mu.audio = audio;
      } else {
        delete mu.audioId;
        delete mu.audio;
      }
    });
  }
  /** Measure (whole) the playhead is in. */
  currentMeasure(): number {
    return Math.max(1, this.tempo.positionAtCount(this.time).measure);
  }
  /**
   * Put set `i` on the downbeat of `measure`: the first set moves the whole show along the music,
   * a later set changes the counts of the walk into it. Returns false when that is impossible.
   */
  anchorSet(i: number, measure: number): boolean {
    const m = Math.max(1, Math.round(measure));
    const set = this.project.sets[i];
    if (!set || !this.editable) return false;
    if (i === 0) {
      this.exec(setStartMeasure(set.id, m === 1 ? undefined : m));
      return true;
    }
    const counts = countsToAnchor(this.tl, this.tempo, i, m);
    if (counts === undefined || counts > 999) return false;
    if (counts !== set.counts || set.anchorMeasure !== m) this.exec(setAnchorMeasure(set.id, m, counts));
    return true;
  }
  /** Stop following a measure: the set keeps its current counts. */
  releaseAnchor(i: number) {
    const set = this.project.sets[i];
    if (set?.anchorMeasure !== undefined && this.editable) this.exec(setAnchorMeasure(set.id, undefined));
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

  /** Make the performers match a band (one undo step): adds what is missing, removes extras only when asked. */
  applyBand(band: Band, nameOf: NameOf, removeExtras = false) {
    const cmd = applyBandCommand(band, nameOf, { removeExtras, setId: this.set.id });
    this.exec(cmd);
    this.select(cmd.added);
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
    if (!this.editable) return;
    const s = newSet(`Set ${this.project.sets.length + 1}`, DEFAULT_COUNTS, straightPositions(this.set));
    this.exec(insertSet(s, this.curSet + 1));
    this.curSet += 1;
  }
  duplicateSet(suffix: string) {
    if (!this.editable) return;
    const src = this.set;
    const s: DrillSet = {
      ...cloneSet(src),
      id: newId(),
      name: `${src.name} ${suffix}`,
      positions: straightPositions(src),
    };
    delete s.anchorMeasure; // the copy follows the original's counts, not its measure
    delete s.startMeasure;
    this.exec(insertSet(s, this.curSet + 1));
    this.curSet += 1;
  }
  deleteSet() {
    if (!this.editable || this.project.sets.length <= 1) return;
    const i = this.curSet;
    this.exec(deleteSet(i));
    this.curSet = Math.min(i, this.project.sets.length - 1);
  }
  renameSet(name: string) {
    const n = name.trim();
    if (n && n !== this.set.name) this.exec(renameSet(this.set.id, n));
  }
  setHold(hold: number) {
    const h = Math.max(0, Math.min(999, Math.round(hold)));
    if (Number.isFinite(h) && h !== this.set.hold) this.exec(setHold(this.set.id, h));
  }
  setCounts(counts: number) {
    const c = Math.max(1, Math.min(999, Math.round(counts)));
    if (Number.isFinite(c) && c !== this.set.counts) this.exec(setCounts(this.set.id, c));
  }
  moveSet(dir: -1 | 1) {
    if (!this.editable) return;
    const to = this.curSet + dir;
    if (to < 0 || to >= this.project.sets.length) return;
    this.exec(reorderSet(this.curSet, to, this.set.id));
    this.curSet = to;
  }
  /** Jump to a set (stops playback). */
  goSet(i: number) {
    this.playing = false;
    this.curSet = i;
  }

  // ---- animation clock ------------------------------------------------------------------
  /** Total length of the show in counts. */
  get total() {
    return this.tl.total;
  }
  /** Move the clock to a count. On a set the editor shows that set; between sets it is read only. */
  seek(t: number) {
    const c = clampTime(this.tl, t);
    const a = setAt(this.tl, c);
    this._cur = a.setIndex;
    const exact = this.tl.arrive[a.setIndex];
    // snap when within a hair of the arrival so an exact set is editable despite float noise
    this.time = a.onSet && Math.abs(c - exact) < 1e-6 ? exact : c;
  }
  /** Seek and stop. */
  scrubTo(t: number) {
    this.playing = false;
    this.seek(t);
  }
  /** Seek from the timeline or the waveform: keeps playing when playing (the player re-syncs the audio), stays paused otherwise. */
  scrub(t: number) {
    this.seek(t);
  }
  /** Jump to the next / previous set arrival. */
  gotoNextSet() {
    this.scrubTo(nextSetTime(this.tl, this.time));
  }
  gotoPrevSet() {
    this.scrubTo(prevSetTime(this.tl, this.time));
  }
  nextCount() {
    this.scrubTo(nextCount(this.tl, this.time));
  }
  prevCount() {
    this.scrubTo(prevCount(this.tl, this.time));
  }
  /** Leave a between-sets view for the nearest set. */
  returnToSet() {
    this.goSet(nearestSet(this.tl, this.time));
  }
  play() {
    if (this.total <= 0) return;
    if (this.time >= this.total - 1e-9) this.seek(0);
    this.playing = true;
  }
  pause() {
    this.playing = false;
  }
  togglePlay() {
    if (this.playing) this.pause();
    else this.play();
  }

  // ---- paths ----------------------------------------------------------------------------
  /** Step size of everyone walking into the current set (empty on the first set). */
  stepInfos() {
    return stepInfos(this.project, this.curSet);
  }
  private pathOf(id: string) {
    const p = this.set.positions[id];
    return p ? { path: p.path, ctrl: p.ctrl ? { ...p.ctrl } : undefined } : undefined;
  }
  /** Curve (or straighten) the incoming path of the selected performers. */
  setCurved(ids: string[], curved: boolean) {
    if (this.curSet === 0) return;
    const prev = this.prevSet;
    if (!prev) return;
    const changes: PathChange[] = [];
    for (const id of ids) {
      const from = this.pathOf(id);
      const a = prev.positions[id];
      const b = this.set.positions[id];
      if (!from || !a || !b) continue;
      if (curved) {
        if (from.path === 'curve' && from.ctrl) continue;
        changes.push({ id, from, to: { path: 'curve', ctrl: from.ctrl ?? defaultCtrl(a, b) } });
      } else if (from.path === 'curve' || from.ctrl) {
        changes.push({ id, from, to: {} });
      }
    }
    if (changes.length) this.exec(setPaths(this.set.id, changes, curved ? 'curve' : 'straight'));
  }
  /** Where the selected performers look while walking into this set (undefined: automatic). */
  setFacing(ids: string[], facing: Facing | undefined) {
    if (this.curSet === 0) return;
    const changes: FacingChange[] = [];
    for (const id of ids) {
      const pos = this.set.positions[id];
      if (pos && pos.facing !== facing) changes.push({ id, from: pos.facing, to: facing });
    }
    if (changes.length) this.exec(setFacings(this.set.id, changes));
  }
  /** Move the control point of one curved path. */
  setCtrl(updates: Record<string, Pt>) {
    const changes: PathChange[] = [];
    for (const [id, c] of Object.entries(updates)) {
      const from = this.pathOf(id);
      if (!from) continue;
      changes.push({ id, from, to: { path: 'curve', ctrl: { x: c.x, y: c.y } } });
    }
    if (changes.length) this.exec(setPaths(this.set.id, changes, 'curveHandle'));
  }
  /** Selected performers whose path into the current set is a curve with a control point. */
  private curvedSelection(): string[] {
    if (this.curSet === 0) return [];
    return this.selection.filter((id) => {
      const p = this.set.positions[id];
      return p?.path === 'curve' && p.ctrl;
    });
  }
  /**
   * Control handles (world space) of the selected performers' curved paths into the current set.
   * Capped at MAX_HANDLES (first selected first) so a big group does not bury the canvas in diamonds.
   */
  ctrlHandles(): { id: string; pt: Pt }[] {
    if (!this.editable) return [];
    return this.curvedSelection()
      .slice(0, MAX_HANDLES)
      .map((id) => {
        const c = this.set.positions[id].ctrl!;
        return { id, pt: { x: c.x, y: c.y } };
      });
  }
  /** Curved paths of the selection that have no handle because of the cap. */
  hiddenHandles(): number {
    return Math.max(0, this.curvedSelection().length - MAX_HANDLES);
  }
}

/** Positions of a set without path info: a new set starts at the same points and walks straight. */
function straightPositions(src: DrillSet): DrillSet['positions'] {
  const out: DrillSet['positions'] = {};
  for (const [id, p] of Object.entries(src.positions)) out[id] = { x: p.x, y: p.y };
  return out;
}
