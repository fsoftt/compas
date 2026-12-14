import { followCtrl } from './animation';
import type { Pt } from './geometry';
import type { Command } from './history';
import type { DrillSet, Facing, Performer, PathKind, Project, Section, SetPosition } from './model';

/** `setId`: the set a command changes, so undo/redo can jump there instead of changing something off-screen. */
export type ProjectCommand = Command<Project> & { setId?: string };

export interface Move {
  id: string;
  from: Pt;
  to: Pt;
}

function setPos(p: Project, setId: string, id: string, pt: Pt) {
  const set = p.sets.find((s) => s.id === setId);
  if (!set) return;
  const cur = set.positions[id];
  if (cur) {
    cur.x = pt.x;
    cur.y = pt.y;
  } else set.positions[id] = { x: pt.x, y: pt.y };
}

const moveLists = new WeakMap<object, Move[]>();

/** A curve control point changed by a move, with the value to restore on undo. */
interface CtrlRestore {
  setId: string;
  id: string;
  before: Pt;
}
const ctrlLogs = new WeakMap<object, CtrlRestore[]>();

/**
 * Move performers within one set. Pass mergeKey to coalesce rapid repeats (nudges).
 * Curved paths follow: the control point of the path into this set (the dot is its end) and of the
 * path out of it into the next set (the dot is its start) keep their place relative to the segment.
 */
export function movePerformers(
  setId: string,
  moves: Move[],
  label = 'move',
  mergeKey?: string,
): ProjectCommand {
  const all = moves.map((m) => ({ ...m }));
  let ctrlLog: CtrlRestore[] = [];
  const cmd: ProjectCommand = {
    label,
    mergeKey,
    apply(p) {
      ctrlLog = [];
      const i = p.sets.findIndex((s) => s.id === setId);
      const set = p.sets[i];
      const prev = p.sets[i - 1];
      const next = p.sets[i + 1];
      for (const m of all) {
        const into = set?.positions[m.id];
        const a = prev?.positions[m.id];
        if (into?.path === 'curve' && into.ctrl && a) {
          ctrlLog.push({ setId, id: m.id, before: { ...into.ctrl } });
          into.ctrl = followCtrl(into.ctrl, a, m.from, a, m.to);
        }
        const out = next?.positions[m.id];
        if (out?.path === 'curve' && out.ctrl) {
          ctrlLog.push({ setId: next.id, id: m.id, before: { ...out.ctrl } });
          out.ctrl = followCtrl(out.ctrl, m.from, out, m.to, out);
        }
      }
      ctrlLogs.set(cmd, ctrlLog);
      all.forEach((m) => setPos(p, setId, m.id, m.to));
    },
    revert(p) {
      all.forEach((m) => setPos(p, setId, m.id, m.from));
      for (const r of ctrlLog) {
        const pos = p.sets.find((s) => s.id === r.setId)?.positions[r.id];
        if (pos) pos.ctrl = { ...r.before };
      }
    },
    merge(next) {
      for (const n of moveLists.get(next) ?? []) {
        const mine = all.find((m) => m.id === n.id);
        if (mine) mine.to = n.to;
        else all.push({ ...n });
      }
      // keep the oldest control point to restore on undo
      for (const r of ctrlLogs.get(next) ?? [])
        if (!ctrlLog.some((x) => x.setId === r.setId && x.id === r.id)) ctrlLog.push(r);
    },
  };
  cmd.setId = setId;
  moveLists.set(cmd, all);
  return cmd;
}

/** Add performers (with new sections if needed), placed at the same spot in every set. */
export function addPerformers(
  performers: Performer[],
  points: Pt[],
  sections: Section[] = [],
): ProjectCommand {
  let addedSections: Section[] = [];
  return {
    label: 'addPerformers',
    apply(p) {
      addedSections = sections.filter((s) => !p.sections.some((x) => x.id === s.id));
      p.sections.push(...addedSections.map((s) => ({ ...s })));
      p.performers.push(...performers.map((x) => ({ ...x })));
      for (const set of p.sets) performers.forEach((pf, i) => (set.positions[pf.id] = { ...points[i] }));
    },
    revert(p) {
      const ids = new Set(performers.map((x) => x.id));
      p.performers = p.performers.filter((x) => !ids.has(x.id));
      for (const set of p.sets) for (const id of ids) delete set.positions[id];
      p.sections = p.sections.filter((s) => !addedSections.some((a) => a.id === s.id));
    },
  };
}

export function removePerformers(ids: string[]): ProjectCommand {
  let removed: { pf: Performer; index: number }[] = [];
  const saved = new Map<string, Record<string, { x: number; y: number; path?: 'straight' | 'curve' }>>();
  return {
    label: 'removePerformers',
    apply(p) {
      const idset = new Set(ids);
      removed = [];
      p.performers.forEach((pf, index) => idset.has(pf.id) && removed.push({ pf: { ...pf }, index }));
      for (const set of p.sets) {
        const m: Record<string, { x: number; y: number; path?: 'straight' | 'curve' }> = {};
        for (const id of ids) if (set.positions[id]) m[id] = { ...set.positions[id] };
        saved.set(set.id, m);
        for (const id of ids) delete set.positions[id];
      }
      p.performers = p.performers.filter((pf) => !idset.has(pf.id));
    },
    revert(p) {
      for (const r of removed) p.performers.splice(r.index, 0, { ...r.pf });
      for (const set of p.sets) {
        const m = saved.get(set.id);
        if (m) for (const [id, pos] of Object.entries(m)) set.positions[id] = { ...pos };
      }
    },
  };
}

export function editPerformer(id: string, patch: Partial<Omit<Performer, 'id'>>): ProjectCommand {
  let before: Partial<Performer> = {};
  return {
    label: 'editPerformer',
    apply(p) {
      const pf = p.performers.find((x) => x.id === id);
      if (!pf) return;
      before = {};
      for (const k of Object.keys(patch) as (keyof Performer)[]) {
        (before as Record<string, unknown>)[k] = pf[k];
      }
      Object.assign(pf, patch);
    },
    revert(p) {
      const pf = p.performers.find((x) => x.id === id);
      if (pf) Object.assign(pf, before);
    },
  };
}

/** Change a section's name/prefix/color. Performers are recolored; labels follow a prefix change. */
export function updateSection(id: string, patch: Partial<Omit<Section, 'id'>>): ProjectCommand {
  let beforeSec: Section | undefined;
  let beforePf: Performer[] = [];
  return {
    label: 'updateSection',
    apply(p) {
      const sec = p.sections.find((s) => s.id === id);
      if (!sec) return;
      beforeSec = { ...sec };
      beforePf = p.performers.filter((x) => x.section === id).map((x) => ({ ...x }));
      const oldPrefix = sec.prefix;
      Object.assign(sec, patch);
      for (const pf of p.performers) {
        if (pf.section !== id) continue;
        if (patch.color) pf.color = patch.color;
        if (patch.prefix !== undefined && patch.prefix !== oldPrefix && pf.label.startsWith(oldPrefix)) {
          const rest = pf.label.slice(oldPrefix.length);
          if (/^\d+$/.test(rest)) pf.label = patch.prefix + rest;
        }
      }
    },
    revert(p) {
      const sec = p.sections.find((s) => s.id === id);
      if (sec && beforeSec) Object.assign(sec, beforeSec);
      for (const b of beforePf) {
        const pf = p.performers.find((x) => x.id === b.id);
        if (pf) Object.assign(pf, b);
      }
    },
  };
}

export function insertSet(set: DrillSet, index: number): ProjectCommand {
  return withRefit({
    label: 'addSet',
    apply: (p) => void p.sets.splice(index, 0, structuredCloneSet(set)),
    revert: (p) =>
      void p.sets.splice(
        p.sets.findIndex((s) => s.id === set.id),
        1,
      ),
  });
}

export function deleteSet(index: number): ProjectCommand {
  let removed: DrillSet | undefined;
  return withRefit({
    label: 'deleteSet',
    apply(p) {
      if (p.sets.length <= 1) return;
      removed = structuredCloneSet(p.sets[index]);
      p.sets.splice(index, 1);
    },
    revert(p) {
      if (removed) p.sets.splice(index, 0, structuredCloneSet(removed));
    },
  });
}

export function renameSet(id: string, name: string): ProjectCommand {
  let before = '';
  return {
    label: 'renameSet',
    setId: id,
    apply(p) {
      const s = p.sets.find((x) => x.id === id);
      if (!s) return;
      before = s.name;
      s.name = name;
    },
    revert(p) {
      const s = p.sets.find((x) => x.id === id);
      if (s) s.name = before;
    },
  };
}

/** Typed counts: the set no longer follows an anchor. */
export function setCounts(id: string, counts: number): ProjectCommand {
  let before = 0;
  let anchor: number | undefined;
  return {
    label: 'setCounts',
    setId: id,
    apply(p) {
      const s = p.sets.find((x) => x.id === id);
      if (!s) return;
      before = s.counts;
      anchor = s.anchorMeasure;
      s.counts = counts;
      delete s.anchorMeasure;
    },
    revert(p) {
      const s = p.sets.find((x) => x.id === id);
      if (!s) return;
      s.counts = before;
      if (anchor !== undefined) s.anchorMeasure = anchor;
    },
  };
}

/** Pin a later set to a measure: stores the anchor and the counts that make it land there now. Undefined removes the pin. */
export function setAnchorMeasure(id: string, measure: number | undefined, counts?: number): ProjectCommand {
  let beforeCounts = 0;
  let beforeAnchor: number | undefined;
  return {
    label: 'anchorSet',
    setId: id,
    apply(p) {
      const s = p.sets.find((x) => x.id === id);
      if (!s) return;
      beforeCounts = s.counts;
      beforeAnchor = s.anchorMeasure;
      if (measure === undefined) delete s.anchorMeasure;
      else s.anchorMeasure = measure;
      if (counts !== undefined) s.counts = counts;
    },
    revert(p) {
      const s = p.sets.find((x) => x.id === id);
      if (!s) return;
      s.counts = beforeCounts;
      if (beforeAnchor === undefined) delete s.anchorMeasure;
      else s.anchorMeasure = beforeAnchor;
    },
  };
}

/** Which measure of the music the first set sits on (the music's 'start' anchor). Undefined = measure 1. */
export function setStartMeasure(id: string, measure: number | undefined): ProjectCommand {
  let before: number | undefined;
  const put = (s: DrillSet, v: number | undefined) => {
    if (v === undefined) delete s.startMeasure;
    else s.startMeasure = v;
  };
  return {
    label: 'anchorSet',
    setId: id,
    apply(p) {
      const s = p.sets.find((x) => x.id === id);
      if (!s) return;
      before = s.startMeasure;
      put(s, measure);
    },
    revert(p) {
      const s = p.sets.find((x) => x.id === id);
      if (s) put(s, before);
    },
  };
}

export function setHold(id: string, hold: number): ProjectCommand {
  let before = 0;
  return {
    label: 'setHold',
    setId: id,
    apply(p) {
      const s = p.sets.find((x) => x.id === id);
      if (!s) return;
      before = s.hold;
      s.hold = hold;
    },
    revert(p) {
      const s = p.sets.find((x) => x.id === id);
      if (s) s.hold = before;
    },
  };
}

export type PathState = Pick<SetPosition, 'path' | 'ctrl'>;
export interface PathChange {
  id: string;
  from: PathState;
  to: PathState;
}

function applyPath(pos: SetPosition | undefined, st: PathState) {
  if (!pos) return;
  if (st.path && st.path !== 'straight') pos.path = st.path as PathKind;
  else delete pos.path;
  if (st.ctrl) pos.ctrl = { x: st.ctrl.x, y: st.ctrl.y };
  else delete pos.ctrl;
}

/** Change how performers walk into a set: straight or curved, and the curve's control point. */
export function setPaths(
  setId: string,
  changes: PathChange[],
  label = 'path',
  mergeKey?: string,
): ProjectCommand {
  const all = changes.map((c) => ({ id: c.id, from: { ...c.from }, to: { ...c.to } }));
  const find = (p: Project) => p.sets.find((s) => s.id === setId);
  return {
    label,
    setId,
    mergeKey,
    apply: (p) => all.forEach((c) => applyPath(find(p)?.positions[c.id], c.to)),
    revert: (p) => all.forEach((c) => applyPath(find(p)?.positions[c.id], c.from)),
  };
}

export interface FacingChange {
  id: string;
  from: Facing | undefined;
  to: Facing | undefined;
}

/** Where performers look while walking into a set (undefined: automatic). */
export function setFacings(setId: string, changes: FacingChange[], label = 'facing'): ProjectCommand {
  const all = changes.map((c) => ({ ...c }));
  const put = (p: Project, id: string, f: Facing | undefined) => {
    const pos = p.sets.find((s) => s.id === setId)?.positions[id];
    if (!pos) return;
    if (f) pos.facing = f;
    else delete pos.facing;
  };
  return {
    label,
    setId,
    apply: (p) => all.forEach((c) => put(p, c.id, c.to)),
    revert: (p) => all.forEach((c) => put(p, c.id, c.from)),
  };
}

export function reorderSet(from: number, to: number, setId?: string): ProjectCommand {
  const swap = (p: Project, a: number, b: number) => {
    if (a < 0 || b < 0 || a >= p.sets.length || b >= p.sets.length) return;
    const [s] = p.sets.splice(a, 1);
    p.sets.splice(b, 0, s);
  };
  return withRefit({
    label: 'reorderSet',
    setId,
    apply: (p) => swap(p, from, to),
    revert: (p) => swap(p, to, from),
  });
}

/**
 * A curve is stored as a control point in world space, shaped by the path's two ends. When a set is
 * deleted, inserted or moved, the set before a set changes, so the origin of its curves changes too.
 * Curves are re-fitted: the control point keeps its place relative to the new segment (along it and
 * across it, in segment lengths), so the bow survives. A curve that has no old or new origin to
 * measure against (the set became or was the first) is reset to straight. Undo restores the paths.
 */
function withRefit(inner: ProjectCommand): ProjectCommand {
  let log: { setId: string; id: string; before: PathState }[] = [];
  return {
    ...inner,
    apply(p) {
      const origin = new Map<string, DrillSet | undefined>(
        p.sets.map((s, i) => [s.id, p.sets[i - 1] ? structuredCloneSet(p.sets[i - 1]) : undefined]),
      );
      inner.apply(p);
      log = [];
      p.sets.forEach((s, i) => {
        const np = p.sets[i - 1];
        const op = origin.get(s.id);
        if (!origin.has(s.id) || np?.id === op?.id) return; // new set, or same origin
        for (const [id, pos] of Object.entries(s.positions)) {
          if (pos.path !== 'curve' && !pos.ctrl) continue;
          log.push({ setId: s.id, id, before: { path: pos.path, ctrl: pos.ctrl && { ...pos.ctrl } } });
          const a0 = op?.positions[id];
          const a1 = np?.positions[id];
          if (pos.ctrl && a0 && a1) pos.ctrl = followCtrl(pos.ctrl, a0, pos, a1, pos);
          else {
            delete pos.path;
            delete pos.ctrl;
          }
        }
      });
    },
    revert(p) {
      inner.revert(p);
      for (const r of log) applyPath(p.sets.find((s) => s.id === r.setId)?.positions[r.id], r.before);
      log = [];
    },
  };
}

function structuredCloneSet(s: DrillSet): DrillSet {
  const positions: DrillSet['positions'] = {};
  for (const [k, v] of Object.entries(s.positions)) positions[k] = { ...v };
  return { ...s, positions };
}

export { structuredCloneSet as cloneSet };
