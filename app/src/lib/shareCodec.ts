import { deflateSync } from 'fflate';
import {
  applyCurves,
  applyFacings,
  FACING_CODE,
  buildPerformers,
  buildSections,
  buildSets,
  commonHeader,
  finishProject,
  MAX_CELLS,
  MAX_COORD_Q,
  MAX_PERFORMERS,
  MAX_SETS,
  openShare,
  packShare,
  performerRow,
  q,
  QUANT,
  venueFrom,
  ShareError,
  SHARE_FORMAT,
  Writer,
  type Header,
  type ShareOptions,
  type SharedShow,
} from './shareBits';
import { decodeFocusBody } from './shareFocus';
import { venueSize, type Project } from './model';

/**
 * Share by link: the whole show (without audio) packed into the URL fragment, which never reaches a server.
 * Binary layout, then deflate, then base64url:
 *   [format byte][varint header length][header JSON][zigzag varints: positions in 1/8 step, delta against the previous set]
 * Format 2 (one performer in detail, the band simplified) lives in shareFocus.ts and shares the pieces in shareBits.ts.
 */
export {
  fromBase64Url,
  MAX_DATA_CHARS,
  MAX_INFLATED,
  QUANT,
  ShareError,
  SHARE_FORMAT,
  toBase64Url,
  type ShareErrorCode,
  type ShareOptions,
  type SharedShow,
} from './shareBits';
export { encodeFocusShare, encodeAllFocusShares, buildGroupMessage, FOCUS_BUDGET } from './shareFocus';

/** Pack a project into the base64url text that goes after `#/v/`. */
export function encodeShare(p: Project, opts: ShareOptions = {}): string {
  const names = opts.names !== false;
  const h: Header = commonHeader(p, names, opts.lang);
  h.f = p.performers.map((pf) => performerRow(p, pf, names, true));
  const k: NonNullable<Header['k']> = [];
  p.sets.forEach((s, si) =>
    p.performers.forEach((pf, pi) => {
      const pos = s.positions[pf.id];
      if (si > 0 && pos?.path === 'curve' && pos.ctrl) k.push([si, pi, q(pos.ctrl.x), q(pos.ctrl.y)]);
    }),
  );
  if (k.length) h.k = k;
  const fc: NonNullable<Header['fc']> = [];
  p.sets.forEach((s, si) =>
    p.performers.forEach((pf, pi) => {
      const f = si > 0 ? s.positions[pf.id]?.facing : undefined;
      if (f) fc.push([si, pi, FACING_CODE[f]]);
    }),
  );
  if (fc.length) h.fc = fc;
  const w = new Writer();
  const { w: vw, h: vh } = venueSize(p.venue);
  const prev: { x: number; y: number }[] = p.performers.map(() => ({ x: q(vw / 2), y: q(vh / 2) }));
  p.sets.forEach((s, si) => {
    const cur = p.performers.map((pf, i) => {
      const pos = s.positions[pf.id];
      return pos ? { x: q(pos.x), y: q(pos.y) } : prev[i];
    });
    // all x deltas, then all y deltas: runs of similar numbers deflate better
    for (const axis of ['x', 'y'] as const)
      cur.forEach((c, i) => w.svar(c[axis] - (si === 0 ? 0 : prev[i][axis])));
    cur.forEach((c, i) => (prev[i] = c));
  });
  return packShare(SHARE_FORMAT, h, Uint8Array.from(w.bytes), (b) => deflateSync(b, { level: 9, mem: 12 }));
}

/** Unpack and validate. Throws ShareError / ImportError (never returns unchecked data). */
export function decodeShare(data: string): SharedShow {
  const { raw, r, h, format } = openShare(data);
  if (format !== SHARE_FORMAT) return decodeFocusBody(raw, r, h);
  venueFrom(h.v);
  const nP = h.f.length;
  const nS = h.s.length;
  if (nP > MAX_PERFORMERS || nS > MAX_SETS || nS < 1 || nP * nS > MAX_CELLS) throw new ShareError('tooBig');
  // the body must hold exactly 2 numbers per performer and set: refuse before allocating anything big
  if (raw.length - r.pos < nP * nS * 2) throw new ShareError('corrupt');

  const sections = buildSections(h);
  const performers = buildPerformers(h, sections);
  const sets = buildSets(h);
  const cur = performers.map(() => ({ x: 0, y: 0 }));
  for (const s of sets) {
    for (const axis of ['x', 'y'] as const)
      for (let i = 0; i < nP; i++) {
        cur[i][axis] += r.svar();
        if (Math.abs(cur[i][axis]) > MAX_COORD_Q) throw new ShareError('schema');
      }
    performers.forEach((pf, i) => (s.positions[pf.id] = { x: cur[i].x / QUANT, y: cur[i].y / QUANT }));
  }
  applyCurves(h, sets, performers, QUANT, MAX_COORD_Q);
  applyFacings(h, sets, performers);
  return finishProject(h, sections, performers, sets);
}

export {
  parseShareHash,
  performerLinkId,
  QR_MAX_URL_LENGTH,
  SAFE_URL_LENGTH,
  shareUrl,
  showKey,
  type ShareHash,
} from './shareLink';
