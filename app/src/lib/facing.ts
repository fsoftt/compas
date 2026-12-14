import { setAt, type Timeline } from './animation';
import type { Facing, Project } from './model';

/**
 * Which way performers look while they walk (3D view). In real drill a band that slides sideways or
 * backmarches keeps facing the audience; one that marches forward looks where it goes.
 * World: the audience is at +y (the front of the 2D plan), so "forward" is toward +y.
 */

/** Moves shorter than this (steps) are not a direction yet. */
export const MIN_MOVE = 0.25;
/** A move within this angle of "toward the audience" is forward march; anything else is a slide or backmarch. */
export const FORWARD_CONE = Math.PI / 4;

/** What `auto` picks for a move of (dx, dy) steps: forward -> 'move', sideways or backward -> 'front'. */
export function autoFacing(dx: number, dy: number): Facing {
  if (Math.hypot(dx, dy) < MIN_MOVE) return 'move';
  const off = Math.abs(Math.atan2(dx, dy)); // 0 = straight toward the audience
  return off <= FORWARD_CONE ? 'move' : 'front';
}

/**
 * The facing used for performer `id` walking into set `si`: their own choice, else the automatic one
 * (when on, and the venue has an audience side: a street parade just looks where it marches).
 */
export function facingFor(p: Project, si: number, id: string): Facing {
  const to = p.sets[si]?.positions[id];
  if (!to || si <= 0) return 'move';
  if (to.facing === 'move' || to.facing === 'front' || to.facing === 'back') return to.facing;
  if (p.settings.autoFacing === false || p.venue.type === 'street') return 'move';
  const from = p.sets[si - 1]?.positions[id];
  if (!from) return 'move';
  return autoFacing(to.x - from.x, to.y - from.y);
}

/** Yaw of the body (rad, 0 = toward the audience) for a facing, given the yaw of the direction of travel. */
export function bodyYaw(f: Facing, moveYaw: number | null): number {
  if (f === 'front') return 0;
  if (f === 'back') return Math.PI;
  return moveYaw ?? 0;
}

/**
 * Facing of every performer at `time`: the one of the set they are walking into, kept while they
 * hold there ("front" / "back" stay put; "move" turns to the audience when they stop, as before).
 */
export function facingsAt(p: Project, tl: Timeline, time: number): Record<string, Facing> {
  return facingsInto(p, setAt(tl, time).setIndex);
}

/** Facing of every performer walking into set `si`. */
export function facingsInto(p: Project, si: number): Record<string, Facing> {
  const out: Record<string, Facing> = {};
  for (const pf of p.performers) out[pf.id] = facingFor(p, si, pf.id);
  return out;
}

/** Signed difference a - b on the shortest arc (rad). */
export function angleDiff(a: number, b: number): number {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
