import { stepInfo, buildTimeline, MAX_STRIDE, formatStep, type StepInfo } from './animation';
import { formatReadout, readout, type Readout } from './coords';
import type { Pt } from './geometry';
import type { PathKind, Performer, Project } from './model';
import { compileTempo, formatMeasure, setMeasures } from './tempo';
import { translate } from './i18n';

type T = (key: string, params?: Record<string, string | number>) => string;

/** One line of a performer's coordinate sheet: where to stand in a set and how to get there. */
export interface SheetRow {
  index: number;
  setId: string;
  name: string;
  /** Start measure label ("1", "5", "7.3"). */
  measure: string;
  /** Counts of the move into the set (null on the first set). */
  counts: number | null;
  hold: number;
  pos: Pt;
  readout: Readout;
  /** Previous position (null on the first set). */
  from: Pt | null;
  step: StepInfo | null;
  /** Incoming path type (null on the first set). */
  path: PathKind | null;
}

export interface PerformerSheet {
  performer: Performer;
  rows: SheetRow[];
}

export type SheetScope = { kind: 'one'; id: string } | { kind: 'section'; id: string } | { kind: 'all' };

/** Performers of a scope, in project order. */
export function selectPerformers(p: Project, scope: SheetScope): Performer[] {
  switch (scope.kind) {
    case 'one':
      return p.performers.filter((x) => x.id === scope.id);
    case 'section':
      return p.performers.filter((x) => x.section === scope.id);
    default:
      return p.performers;
  }
}

/** Measure label of every set. */
export function measureLabels(p: Project): string[] {
  const tl = buildTimeline(p.sets);
  const tempo = compileTempo(
    p.music ?? { offset: 0, countUnit: 1, segments: [] },
    p.sets[0]?.startMeasure ?? 1,
  );
  return setMeasures(tl, tempo).map(formatMeasure);
}

export function buildPerformerSheet(
  p: Project,
  performerId: string,
  labels: string[] = measureLabels(p),
): PerformerSheet | undefined {
  const performer = p.performers.find((x) => x.id === performerId);
  if (!performer) return undefined;
  const rows: SheetRow[] = [];
  p.sets.forEach((s, i) => {
    const pos = s.positions[performer.id];
    if (!pos) return;
    const prev = i > 0 ? p.sets[i - 1].positions[performer.id] : undefined;
    rows.push({
      index: i,
      setId: s.id,
      name: s.name,
      measure: labels[i] ?? '',
      counts: i > 0 ? s.counts : null,
      hold: s.hold ?? 0,
      pos: { x: pos.x, y: pos.y },
      readout: readout(p.venue, pos.x, pos.y),
      from: prev ? { x: prev.x, y: prev.y } : null,
      step: prev ? stepInfo(prev, pos, s.counts, MAX_STRIDE, p.settings.easing) : null,
      path: i > 0 ? (pos.path === 'curve' ? 'curve' : 'straight') : null,
    });
  });
  return { performer, rows };
}

export function buildSheets(p: Project, scope: SheetScope): PerformerSheet[] {
  const labels = measureLabels(p);
  return selectPerformers(p, scope)
    .map((pf) => buildPerformerSheet(p, pf.id, labels))
    .filter((x): x is PerformerSheet => !!x);
}

/** Texts of a row ready for display: coordinate lines, step size ("8 a 5") and path name. */
export function rowText(r: SheetRow, t: T) {
  const [x, y] = formatReadout(r.readout, t);
  const per5 = r.step?.per5;
  return {
    x,
    y,
    step: !r.step
      ? '—'
      : per5 === null || per5 === undefined
        ? t('anim.step.still')
        : t('sheet.step', { per5: Math.round(per5 * 10) / 10 }),
    stepFull: r.step ? formatStep(r.step, t) : '—',
    path: r.path ? t(`sheet.path.${r.path}`) : '—',
    counts: r.counts === null ? '—' : String(r.counts),
  };
}

/** "Name · Section · Instrument" subtitle of a performer. */
export function performerSubtitle(p: Project, pf: Performer, t: T): string {
  const sec = p.sections.find((s) => s.id === pf.section)?.name;
  const inst = pf.instrument ? t(`inst.${pf.instrument}`) : '';
  const instName = inst === `inst.${pf.instrument}` ? (pf.instrument ?? '') : inst;
  // the section is usually named after the instrument (stored in the language it was created in):
  // show it only when it adds something, in either language
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const names = pf.instrument
    ? [instName, translate('es', `inst.${pf.instrument}`), translate('en', `inst.${pf.instrument}`)]
    : [];
  const secShown = sec && !names.some((n) => same(n, sec)) ? sec : '';
  return [instName, secShown].filter((x, i, a) => x && a.indexOf(x) === i).join(' · ');
}

/** "T1 · Ana" when the performer has a name, else just the label. */
export const performerTitle = (pf: { label: string; name?: string }): string =>
  pf.name ? `${pf.label} · ${pf.name}` : pf.label;
