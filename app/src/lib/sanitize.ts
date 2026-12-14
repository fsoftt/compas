import { venueSize, type DrillSet, type Project } from './model';

/** Hard caps shared by the .compas importer and the load path (IndexedDB / crash recovery). */
export const MAX_PERFORMERS = 5000;
export const MAX_SETS = 2000;
export const MAX_COORD = 100000;
export const MAX_COUNTS = 999;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const whole = (v: unknown, lo: number, hi: number, dflt: number) =>
  finite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt;

/**
 * Forgiving cleanup of a project that is already stored on this device (so it never throws): a corrupted
 * record must open, not hang the editor. Counts and holds are clamped, absurd or non-finite coordinates are
 * pulled back, broken curve data is dropped and the number of sets / performers is capped.
 * Data that is already valid comes back unchanged (same object when nothing needed fixing).
 */
export function sanitizeLoaded(p: Project): Project {
  if (!p || typeof p !== 'object') return p;
  let changed = false;
  const sets = Array.isArray(p.sets) ? p.sets : [];
  const performers = Array.isArray(p.performers) ? p.performers : [];
  let center = { x: 0, y: 0 };
  try {
    const { w, h } = venueSize(p.venue);
    if (finite(w) && finite(h)) center = { x: w / 2, y: h / 2 };
  } catch {
    /* odd venue: keep 0,0 */
  }
  const fixSet = (s: DrillSet): DrillSet => {
    if (!s || typeof s !== 'object') {
      changed = true;
      return { id: 'bad', name: '', counts: 16, hold: 0, positions: {} };
    }
    const counts = whole(s.counts, 1, MAX_COUNTS, 16);
    const hold = whole(s.hold, 0, MAX_COUNTS, 0);
    let positions = s.positions;
    let posChanged = false;
    const out: DrillSet['positions'] = {};
    const src = positions && typeof positions === 'object' ? positions : {};
    if (src !== positions) posChanged = true;
    for (const [id, pos] of Object.entries(src)) {
      if (!pos || typeof pos !== 'object') {
        posChanged = true;
        continue;
      }
      let { x, y } = pos;
      let fix = false;
      if (!finite(x) || Math.abs(x) > MAX_COORD) {
        x = finite(x) ? Math.sign(x) * MAX_COORD : center.x;
        fix = true;
      }
      if (!finite(y) || Math.abs(y) > MAX_COORD) {
        y = finite(y) ? Math.sign(y) * MAX_COORD : center.y;
        fix = true;
      }
      const c = pos.ctrl;
      const badCtrl =
        c !== undefined &&
        !(c && finite(c.x) && finite(c.y) && Math.abs(c.x) <= MAX_COORD && Math.abs(c.y) <= MAX_COORD);
      const badPath = pos.path !== undefined && pos.path !== 'curve' && pos.path !== 'straight';
      if (fix || badCtrl || badPath) {
        posChanged = true;
        const np = { ...pos, x, y };
        if (badCtrl) {
          delete np.ctrl;
          delete np.path;
        }
        if (badPath) delete np.path;
        out[id] = np;
      } else out[id] = pos;
    }
    if (posChanged) positions = out;
    if (counts === s.counts && hold === s.hold && !posChanged) return s;
    changed = true;
    return { ...s, counts, hold, positions };
  };
  let nextSets = sets.length > MAX_SETS ? sets.slice(0, MAX_SETS) : sets;
  if (nextSets !== sets || sets !== p.sets) changed = true;
  nextSets = nextSets.map(fixSet);
  let nextPerf = performers.length > MAX_PERFORMERS ? performers.slice(0, MAX_PERFORMERS) : performers;
  if (nextPerf !== performers || performers !== p.performers) changed = true;
  nextPerf = nextPerf.filter((x) => x && typeof x === 'object' && typeof x.id === 'string');
  if (nextPerf.length !== performers.length) changed = true;
  if (!changed) return p;
  return { ...p, sets: nextSets, performers: nextPerf };
}
