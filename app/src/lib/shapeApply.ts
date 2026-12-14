import type { AnalysisClient } from './analysisClient';
import type { AssignOptions } from './assign';
import type { Pt } from './geometry';
import type { Project } from './model';

/** How the performers are matched to the points of a shape. */
export type AssignMode = 'selection' | 'label' | 'optimal' | 'minmax' | 'sections';
export const ASSIGN_MODES: AssignMode[] = ['selection', 'label', 'optimal', 'minmax', 'sections'];
export const isOptimal = (m: AssignMode) => m === 'optimal' || m === 'minmax' || m === 'sections';

/**
 * Target point of every performer. `ids` come in selection or label order; the optimal modes ignore that order
 * and match by walking distance (in the analysis worker).
 */
export async function assignTargets(
  client: AnalysisClient,
  project: Project,
  current: Record<string, Pt>,
  ids: string[],
  pts: Pt[],
  mode: AssignMode,
  avoidCrossings: boolean,
): Promise<Record<string, Pt>> {
  const out: Record<string, Pt> = {};
  if (!isOptimal(mode) && !avoidCrossings) {
    ids.forEach((id, i) => (out[id] = pts[i]));
    return out;
  }
  const opts: AssignOptions = {
    metric: mode === 'minmax' ? 'max' : 'total',
    avoidCrossings,
    identity: !isOptimal(mode),
    sections:
      mode === 'sections' ? ids.map((id) => project.performers.find((p) => p.id === id)?.section) : undefined,
  };
  const result = await client.assign(
    ids.map((id) => ({ x: current[id].x, y: current[id].y })),
    pts.map((p) => ({ x: p.x, y: p.y })),
    opts,
  );
  ids.forEach((id, i) => (out[id] = pts[result[i]]));
  return out;
}
