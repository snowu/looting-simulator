import { DX, DY, Dir, turnRight } from '../core/dir';
import { moveById } from '../data/attacks';
import { enemyDef } from '../data/enemies';
import { EnemyState } from '../systems/dungeon';
import type { World } from './world';

/**
 * Blows coming from where you are not looking.
 *
 * The view covers one of four sides, and a guard or a parry only answers that
 * one. This says which of the other three a blow is on its way from, and how
 * soon, so the HUD can light that edge of the screen.
 */

export type Side = 'front' | 'left' | 'right' | 'back';
export type Danger = Record<Exclude<Side, 'front'>, number>;

/** How far off, in tiles, a shot in flight starts to light its edge. */
const SHOT_WARN = 4;

/** Which side of you a tile lies on. An exact diagonal ahead counts as in view. */
export function sideOf(w: World, x: number, y: number): Side {
  const p = w.player;
  const dx = x - p.x, dy = y - p.y;
  const along = (d: Dir): number => dx * DX[d] + dy * DY[d];
  const ahead = along(p.facing), right = along(turnRight(p.facing));
  if (!dx && !dy) return 'front';
  if (ahead > 0 && ahead >= Math.abs(right)) return 'front';
  if (ahead < 0 && -ahead >= Math.abs(right)) return 'back';
  return right > 0 ? 'right' : 'left';
}

/** Whether the blow a monster is winding up would still find you where you stand. */
export function aimedAtYou(w: World, e: EnemyState): boolean {
  const p = w.player, def = enemyDef(e.def), move = moveById(e.move);
  const dx = p.x - e.x, dy = p.y - e.y;
  const ahead = dx * DX[e.facing] + dy * DY[e.facing];
  const aside = Math.abs(dx * DY[e.facing] - dy * DX[e.facing]);
  if (ahead < 1) return false;
  if (ahead <= move.reach && (aside === 0 || (!!move.sweep && aside === 1))) return true;
  return !!def.projectile && aside === 0 && w.los(e.x, e.y, p.x, p.y);
}

/** How close the nearest unseen blow is on each side: 0 for none, 1 as it lands. */
export function dangerSides(w: World): Danger {
  const out: Danger = { left: 0, right: 0, back: 0 };
  const mark = (x: number, y: number, level: number): void => {
    const s = sideOf(w, x, y);
    if (s !== 'front') out[s] = Math.max(out[s], Math.min(1, Math.max(0, level)));
  };
  for (const e of w.floor.enemies) {
    if (e.ai === 'dead' || e.hp <= 0) continue;
    // The rest of a flurry is already on you.
    if ((e.comboLeft ?? 0) > 0 && aimedAtYou(w, e)) mark(e.x, e.y, 1);
    if (e.ai !== 'windup' || !aimedAtYou(w, e)) continue;
    const full = Math.max(0.01, enemyDef(e.def).windup * moveById(e.move).windup);
    // Never dark while something is winding up: the first moment matters most.
    mark(e.x, e.y, 0.25 + 0.75 * (1 - Math.min(1, e.timer / full)));
  }
  const p = w.player;
  for (const pr of w.projectiles) {
    if (pr.reflected || pr.returning || pr.thrownBase || pr.spell) continue;
    const dx = p.x - pr.tileX, dy = p.y - pr.tileY;
    const ahead = dx * Math.sign(pr.dx) + dy * Math.sign(pr.dy);
    const aside = Math.abs(dx * Math.sign(pr.dy)) + Math.abs(dy * Math.sign(pr.dx));
    if (aside === 0 && ahead > 0 && ahead <= SHOT_WARN) mark(pr.tileX, pr.tileY, 1 - (ahead - 1) / SHOT_WARN);
  }
  return out;
}

/** How far off a hunting monster out of view still shows, in tiles. */
const NEAR = 3;

/**
 * Monsters hunting you within a few tiles that you are not facing, by side:
 * 0 for none, brighter as they close. Only ones with a clear line to you, so
 * it never tells you what is behind a wall.
 */
export function nearSides(w: World): Danger {
  const out: Danger = { left: 0, right: 0, back: 0 };
  const p = w.player;
  for (const e of w.floor.enemies) {
    if (e.ai === 'dead' || e.hp <= 0 || e.lurk || e.alert <= 0) continue;
    const dist = Math.abs(e.x - p.x) + Math.abs(e.y - p.y);
    if (dist > NEAR || !w.los(e.x, e.y, p.x, p.y)) continue;
    const s = sideOf(w, e.x, e.y);
    if (s !== 'front') out[s] = Math.max(out[s], 1 - (dist - 1) * 0.3);
  }
  return out;
}
