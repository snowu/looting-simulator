/**
 * The Tallyman: the one thing in the dungeon that cannot be killed, for a floor
 * you have stayed on too long.
 *
 * Each floor from depth 3 to 5 keeps a clock (`Floor.linger`). It warns twice,
 * and then he is on the floor with you: slower than you are, never lost, and
 * not to be stopped by doors, monsters, traps or anything you own. A parry
 * holds him a second, a dodge goes past him, and the stairs lose him.
 *
 * He keeps his own update instead of the monsters' one, so nothing that
 * calms, blinds, chills or hexes a monster reaches him. Every place that takes
 * health off a monster asks `untouchable` first (`src/world/boss.ts`). His
 * dice are his own, so the clock running changes nothing else in a delve.
 */
import { DIRS, DX, DY, Dir, dirOf } from '../core/dir';
import { manhattan } from '../core/math';
import { createRng, hashString } from '../core/rng';
import { TALLYMAN_ID, enemyDef } from '../data/enemies';
import { unlockEntry } from '../systems/bestiary';
import { EnemyState, Floor, blocksMove, createEnemy, doorAt, enemyAt, inBounds, isBossDoor, portalAt, stairsAt, stairsFront } from '../systems/dungeon';
import type { World } from './world';
import * as EnemyAi from './enemy-ai';

export const TALLY_DEPTHS = [3, 4, 5];
/** Seconds on one floor: the first bell, the second, and his arrival. */
export const TALLY_FIRST = 360;
export const TALLY_SECOND = 435;
export const TALLY_ARRIVES = 480;
/** What is left on the clock of a floor he was lost on: he comes sooner the second time. */
export const TALLY_KEPT = 0.5;
/** Walking steps away he arrives, at least and at most. */
export const TALLY_NEAR = 14;
export const TALLY_FAR = 26;
const COLOR = '#b8d0e8';
/** Quiet between two unprompted remarks, in seconds. */
const CHATTER = 14;

const FIRST = ['PLEASE DO NOT HURRY ON MY ACCOUNT.', 'I AM ONLY CHECKING MY LIST. DO CARRY ON.'];
const SECOND = ['I AM NEARLY AT YOUR NAME.', 'ONE MORE PAGE, AND THEN YOU HAVE MY FULL ATTENTION.'];
const ARRIVES = ['AH. THERE YOU ARE. I HAVE YOU DOWN FOR TODAY.', 'GOOD EVENING. IS THIS A BAD TIME? IT USUALLY IS.'];
const CHASE = [
  'THERE IS NO NEED TO RUN. THOUGH EVERYBODY DOES.', 'TAKE YOUR TIME. I HAVE ALL OF IT.',
  'IS THAT WITH ONE L, OR TWO?', 'I DO LIKE WHAT THEY HAVE DONE WITH THE WALLS.',
  'YOU SEEM VERY FIT. I SHALL MAKE A NOTE OF IT.', 'I ONLY NEED A SIGNATURE. IN A SENSE.',
];
const STRUCK = ['THAT IS QUITE ALL RIGHT. MOST PEOPLE TRY.', 'I HAVE ADDED THAT TO THE BACK PAGE.', 'PLEASE MIND THE LEDGER.', 'A GOOD SWING. IT WILL NOT HELP.'];
const PARRIED = ['OH, WELL DONE.', 'GOODNESS. ONE MOMENT.'];
const PASSED = ['VERY NEATLY DONE. I SHALL COME ROUND.', 'AND THERE YOU GO. HOW NIMBLE.'];
const DOOR = ['DO EXCUSE ME.', 'IT WAS NOT LOCKED. I DID CHECK.'];
const LOST = ['ANOTHER FLOOR, THEN. I HAVE MARKED THE PAGE.', 'NOT TODAY? VERY WELL. MIND THE STEP.'];
const DONE = ['THANK YOU. THAT IS EVERYTHING.'];

export function tallymanOn(f: Floor): EnemyState | undefined {
  return f.enemies.find((e) => e.def === TALLYMAN_ID && e.ai !== 'dead');
}

/** Say one of these, unless he spoke within `quiet` seconds. */
function say(w: World, lines: string[], quiet = 0): void {
  if (w.time - w.tallySpoke < quiet) return;
  w.tallySpoke = w.time;
  w.msg(`“${w.flavorRng.pick(lines)}”`, COLOR);
}

/** The clock on the floor you are standing on, once a tick. */
export function updateClock(w: World, dt: number): void {
  const f = w.floor;
  if (!w.diff.tallyman || !TALLY_DEPTHS.includes(f.depth) || f.quirk || tallymanOn(f)) return;
  const before = f.linger ?? 0;
  const now = (f.linger = before + dt);
  if (before < TALLY_FIRST && now >= TALLY_FIRST) {
    w.sfx('toll');
    w.sfx('snuff');
    w.msg('Every torch gutters at once. Somewhere, a bell is struck.', '#9a9aa8');
    say(w, FIRST);
  } else if (before < TALLY_SECOND && now >= TALLY_SECOND) {
    w.sfx('toll');
    w.msg('The bell again, on this floor now. It is time to go.', '#ff9070');
    say(w, SECOND);
  } else if (now >= TALLY_ARRIVES) arrive(w);
}

/** What he walks through: open ground, and any door that is not locked. */
function passable(f: Floor, x: number, y: number): boolean {
  const door = doorAt(f, x, y);
  if (door && !door.open) return !door.locked && !isBossDoor(f, door);
  return !blocksMove(f, x, y) && !stairsAt(f, x, y) && !portalAt(f, x, y);
}

/** Steps to every tile he could walk to from here; -1 where he could not. */
function stepsFrom(f: Floor, x: number, y: number): Int32Array {
  const dist = new Int32Array(f.width * f.height).fill(-1);
  const queue = [y * f.width + x];
  dist[queue[0]] = 0;
  for (let h = 0; h < queue.length; h++) {
    const i = queue[h], cx = i % f.width, cy = (i / f.width) | 0;
    for (const d of DIRS) {
      const nx = cx + DX[d], ny = cy + DY[d], n = ny * f.width + nx;
      if (!inBounds(f, nx, ny) || dist[n] >= 0 || !passable(f, nx, ny)) continue;
      dist[n] = dist[i] + 1;
      queue.push(n);
    }
  }
  return dist;
}

/**
 * Stand him on the floor: a fair walk off, out of sight, and never nearer than
 * you are to the stairs closest to you. With no such tile he waits a few seconds
 * and looks again, rather than step out of the wall beside you.
 */
function arrive(w: World): void {
  const f = w.floor, p = w.player;
  const walk = stepsFrom(f, p.x, p.y);
  const at = (x: number, y: number) => walk[y * f.width + x];
  const exits = f.stairs.map(stairsFront).filter((s) => at(s.x, s.y) >= 0).sort((a, b) => at(a.x, a.y) - at(b.x, b.y));
  const exit = exits[0];
  const fromExit = exit ? stepsFrom(f, exit.x, exit.y) : null;
  const spots: [number, number][] = [];
  for (let i = 0; i < walk.length; i++) {
    if (walk[i] < TALLY_NEAR || walk[i] > TALLY_FAR) continue;
    const x = i % f.width, y = (i / f.width) | 0;
    if (fromExit && fromExit[i] <= at(exit.x, exit.y)) continue;
    if (doorAt(f, x, y) || enemyAt(f, x, y) || w.los(x, y, p.x, p.y)) continue;
    spots.push([x, y]);
  }
  if (!spots.length) {
    f.linger = TALLY_ARRIVES - 5;
    return;
  }
  const [x, y] = createRng(hashString(`tally:${f.seed}:${Math.floor(w.run.stats.time)}`)).pick(spots);
  const e = createEnemy(enemyDef(TALLYMAN_ID), x, y, Dir.S, `tally${f.depth}`, f.depth, w.difficultyId);
  Object.assign(e, { ai: 'chase', alert: 6, attackCd: 0.6 });
  f.enemies.push(e);
  w.sfx('toll');
  w.emit({ type: 'shake', amount: 0.3 });
  say(w, ARRIVES);
  w.msg('The Tallyman is on this floor. Nothing kills him. Only the stairs lose him.', '#ff9070');
}

/** His tick. He knows where you are. */
export function update(w: World, e: EnemyState, dt: number): void {
  const p = w.player, def = enemyDef(e.def);
  const edt = dt / w.diff.enemyTempo;
  e.alert = 6;
  e.hurtT = Math.max(0, e.hurtT - dt);
  e.attackCd -= edt;
  if (e.strikeT !== undefined) e.strikeT += dt;
  if (e.vuln) e.vuln = Math.max(0, e.vuln - dt);
  if (e.moveT < 1) {
    e.moveT = Math.min(1, e.moveT + edt / def.step);
    if (e.moveT < 1) return;
  }
  if (e.ai === 'windup') {
    e.timer -= edt;
    if (e.timer <= 0) EnemyAi.enemyStrike(w, e, def);
    return;
  }
  if (e.ai === 'recover') {
    e.timer -= edt;
    if (e.timer > 0) return;
  }
  e.ai = 'chase';
  say(w, CHASE, CHATTER);
  if (manhattan(e.x, e.y, p.x, p.y) === 1) {
    if (e.attackCd <= 0) EnemyAi.beginWindup(w, e, def, p.x, p.y);
    return;
  }
  const walk = stepsFrom(w.floor, p.x, p.y);
  const here = walk[e.y * w.floor.width + e.x];
  const next = DIRS.map((d) => ({ x: e.x + DX[d], y: e.y + DY[d] }))
    .find((t) => inBounds(w.floor, t.x, t.y) && here > 0 && walk[t.y * w.floor.width + t.x] === here - 1);
  if (next) step(w, e, next.x, next.y);
}

/** One step: doors open for him, traps ignore him, and monsters change places with him. */
function step(w: World, e: EnemyState, x: number, y: number): void {
  const door = doorAt(w.floor, x, y);
  if (door && !door.open) {
    door.open = true;
    w.sfx('door', x, y);
    say(w, DOOR, 6);
  }
  const other = enemyAt(w.floor, x, y);
  if (other) Object.assign(other, { fromX: x, fromY: y, x: e.x, y: e.y, moveT: 0 });
  e.facing = dirOf(x - e.x, y - e.y) ?? e.facing;
  Object.assign(e, { fromX: e.x, fromY: e.y, x, y, moveT: 0 });
}

/** Something of yours landed on him, and did nothing. */
export function struck(w: World, e: EnemyState): void {
  w.emit({ type: 'float', x: e.x, y: e.y, text: 'NOTED', color: COLOR });
  w.sfx('block', e.x, e.y);
  say(w, STRUCK, 4);
}

export function parried(w: World): void {
  say(w, PARRIED);
}

export function passed(w: World): void {
  say(w, PASSED);
}

/** You are leaving the floor, or the delve, alive. He goes, and his page keeps its place. */
export function lost(w: World): void {
  const f = w.floor;
  if (!tallymanOn(f)) return;
  f.enemies = f.enemies.filter((e) => e.def !== TALLYMAN_ID);
  f.linger = TALLY_ARRIVES * TALLY_KEPT;
  say(w, LOST);
  if (unlockEntry(w.state.bestiary, TALLYMAN_ID)) w.msg('You have met the Tallyman and left. The codex has a page on him now.', '#c8b8ff');
}

export function collected(w: World): void {
  say(w, DONE);
}
