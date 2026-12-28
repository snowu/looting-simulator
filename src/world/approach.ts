import { DIRS, DX, DY } from '../core/dir';
import { manhattan } from '../core/math';
import { EnemyState } from '../systems/dungeon';
import { EnemyDef } from '../types';
import { sideOf } from './danger';
import { canStep } from './enemy-ai';
import type { World } from './world';

/**
 * How a monster takes its last step up to you.
 *
 * Each one paths round the others, so a pack used to fill every side of you
 * at once, in silence. Now it comes at you from the front when it can. Going
 * round is still allowed, but one at a time, and never without a sign first.
 */

/** How many may stand against you out of your view, counting one on its way in. */
export const FLANKERS = 1;
/** Seconds a flanker stops, two tiles off, before it steps in where you are not looking. */
export const FLANK_PAUSE = 0.7;
/** How far off a hunting monster's feet are heard, in tiles. */
export const TREAD_RANGE = 7;

const beside = (w: World, x: number, y: number): boolean => manhattan(x, y, w.player.x, w.player.y) === 1;

/** Whether someone else already has your blind side, or is about to. */
function flankTaken(w: World, e: EnemyState): boolean {
  let n = 0;
  for (const o of w.floor.enemies) {
    if (o === e || o.ai === 'dead' || o.hp <= 0 || o.lurk || o.alert <= 0) continue;
    if ((beside(w, o.x, o.y) && sideOf(w, o.x, o.y) !== 'front') || (o.flankT !== undefined && manhattan(o.x, o.y, w.player.x, w.player.y) === 2)) n++;
  }
  return n >= FLANKERS;
}

/**
 * The step a hunting monster may take this tick, given the one it wants.
 * Null is to hold where it stands. Only a step that would put it against you
 * is ever changed.
 */
export function closeIn(w: World, e: EnemyState, def: EnemyDef, next: [number, number], dt: number): [number, number] | null {
  if (def.behavior === 'boss' || !beside(w, next[0], next[1])) {
    delete e.flankT;
    return next;
  }
  // From a diagonal there are two ways in: take the one you can see.
  const front = DIRS.map((d) => [e.x + DX[d], e.y + DY[d]] as [number, number])
    .find(([x, y]) => beside(w, x, y) && sideOf(w, x, y) === 'front' && canStep(w, e, x, y));
  if (front) {
    delete e.flankT;
    return front;
  }
  if (e.flankT === undefined) {
    if (flankTaken(w, e)) return null;
    e.flankT = FLANK_PAUSE;
    w.sfx('flank', e.x, e.y);
  }
  e.flankT -= dt;
  if (e.flankT > 0) return null;
  delete e.flankT;
  return next;
}

/** A hunting monster's feet, when you cannot see them. */
export function tread(w: World, e: EnemyState, def: EnemyDef): void {
  if (e.alert <= 0 || manhattan(e.x, e.y, w.player.x, w.player.y) > TREAD_RANGE) return;
  if (sideOf(w, e.x, e.y) !== 'front') w.sfx(def.floats ? 'flap' : 'tread', e.x, e.y);
}
