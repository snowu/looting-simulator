/**
 * Walking somewhere you have already been.
 *
 * The stairs of a floor are sixty to eighty steps apart, so coming home from
 * depth 4 was some three hundred steps over ground with nothing left on it.
 * This walks them for you, at a jog, over explored tiles only. It never
 * decides anything: it stops in front of the stair and does not take it, goes
 * round every trap you have found and every bad patch of ground (or, where
 * there is no way round, stops in front of it), and hands the walk back the
 * moment anything is in sight or anything hurts.
 */
import { DIRS, DX, DY, turnLeft, turnRight } from '../core/dir';
import { blocksMove, doorAt, enemyAt, isBossDoor, stairsAt, stairsFront, trapAt } from '../systems/dungeon';
import { surfaceKindAt } from '../systems/surfaces';
import type { Action, World } from './world';

export type TravelGoal = 'up' | 'down' | 'fire';
/** A jog: the share of an ordinary step's time each step of the walk takes. */
export const JOG = 0.7;

export interface Travel { goal: TravelGoal; hp: number }

const NAMES: Record<TravelGoal, string> = { up: 'the stairs up', down: 'the stairs down', fire: 'the campfire' };

/** The tiles that count as having arrived, and what to face there. */
function target(w: World, goal: TravelGoal): { x: number; y: number }[] {
  const f = w.floor;
  const seen = (x: number, y: number) => f.explored[y * f.width + x] === 1;
  if (goal === 'fire') {
    const p = f.props.find((q) => q.kind === 'campfire' && !q.used);
    return p && seen(p.x, p.y) ? DIRS.map((d) => ({ x: p.x + DX[d], y: p.y + DY[d] })) : [];
  }
  const s = f.stairs.find((q) => q.down === (goal === 'down'));
  return s && seen(s.x, s.y) ? [stairsFront(s)] : [];
}

/** Whether there is a known place to walk to: what the map offers a button for. */
export function known(w: World, goal: TravelGoal): boolean {
  return target(w, goal).length > 0;
}

export function begin(w: World, goal: TravelGoal): void {
  if (w.busy || w.riteDraw) return;
  if (!known(w, goal)) {
    w.msg(goal === 'fire' ? 'You know of no fire burning here.' : `You have not found ${NAMES[goal]} yet.`, '#b0a890');
    return;
  }
  if (danger(w)) { w.msg('Not with something in sight.', '#b0a890'); return; }
  if (!route(w, goal)) { w.msg(`You know no way to ${NAMES[goal]} from here.`, '#b0a890'); return; }
  w.travel = { goal, hp: w.player.hp };
  w.msg(`You make for ${NAMES[goal]}. Any key stops you.`, '#b0a890');
}

const danger = (w: World) => w.visibleEnemies().size > 0
  || w.floor.enemies.some((e) => e.ai !== 'dead' && e.alert > 0 && Math.abs(e.x - w.player.x) + Math.abs(e.y - w.player.y) <= 8);

/** The next move of the walk, or null once it is over (arrived, or called off). */
export function step(w: World): Action | null {
  const t = w.travel;
  if (!t) return null;
  const stop = (why?: string) => { w.travel = null; if (why) w.msg(why, '#ffb070'); return null; };
  if (w.player.hp < t.hp) return stop('You are hurt. You stop.');
  t.hp = w.player.hp;
  if (danger(w)) return stop('Something is here. You stop.');
  const p = w.player;
  const next = route(w, t.goal);
  if (!next) return stop(`The way to ${NAMES[t.goal]} is blocked.`);
  if (next.x === p.x && next.y === p.y) {
    // Arrived: turn to face it, then the walk is done.
    const f = w.floor;
    const face = DIRS.find((d) => {
      const x = p.x + DX[d], y = p.y + DY[d];
      return t.goal === 'fire' ? f.props.some((q) => q.kind === 'campfire' && q.x === x && q.y === y) : stairsAt(f, x, y)?.down === (t.goal === 'down');
    });
    if (face === undefined || face === p.facing) return stop();
    return toward(p.facing, face);
  }
  const dir = DIRS.find((d) => p.x + DX[d] === next.x && p.y + DY[d] === next.y)!;
  if (dir === p.facing && !safe(w, next.x, next.y)) return stop(trapAt(w.floor, next.x, next.y)?.armed ? 'A trap bars the way. [F] disarms it.' : 'Bad ground ahead. You stop.');
  return toward(p.facing, dir);
}

const toward = (facing: number, dir: number): Action =>
  dir === facing ? 'forward' : turnRight(facing) === dir ? 'turnRight' : turnLeft(facing) === dir ? 'turnLeft' : 'turnRight';

/** Ground that will not hurt you, as far as you know. */
function safe(w: World, x: number, y: number): boolean {
  const trap = trapAt(w.floor, x, y);
  const ground = surfaceKindAt(w.floor, x, y);
  return !(trap?.armed && trap.found) && ground !== 'fire' && ground !== 'vent' && ground !== 'spores';
}

/** The safe way if there is one, otherwise the shortest up to whatever is in it. */
const route = (w: World, goal: TravelGoal) => walk(w, goal, true) ?? walk(w, goal, false);

/** The next tile of the shortest known walk; your own tile when you are there; null when there is none. */
function walk(w: World, goal: TravelGoal, careful: boolean): { x: number; y: number } | null {
  const f = w.floor, p = w.player, W = f.width;
  const ok = (x: number, y: number): boolean => {
    if (f.explored[y * W + x] !== 1 || stairsAt(f, x, y) || enemyAt(f, x, y)) return false;
    if (careful && !safe(w, x, y)) return false;
    const door = doorAt(f, x, y);
    if (door && !door.open) return !door.locked && !isBossDoor(f, door);
    return !blocksMove(f, x, y);
  };
  const from = p.y * W + p.x;
  const step = new Map<number, number>();
  const q: number[] = [];
  for (const t of target(w, goal)) {
    const i = t.y * W + t.x;
    if (i === from) return { x: p.x, y: p.y };
    if (ok(t.x, t.y)) { step.set(i, i); q.push(i); }
  }
  for (let h = 0; h < q.length; h++) {
    const x = q[h] % W, y = (q[h] / W) | 0;
    for (const d of DIRS) {
      const nx = x + DX[d], ny = y + DY[d], n = ny * W + nx;
      if (n === from) return { x, y };
      if (step.has(n) || !ok(nx, ny)) continue;
      step.set(n, q[h]);
      q.push(n);
    }
  }
  return null;
}
