/**
 * The corpse run: what you lose when you die waits for you.
 *
 * Dying used to lose the backpack and the carried coin outright. Now they go
 * into a **grave** on the depth you fell, and the next delve that reaches that
 * depth finds your **Shade** guarding it: a hollowed version of you, carrying
 * your weapon's damage type, at that depth's strength. Kill it and you take the
 * whole pack back. Die again before you do, and the old grave is gone for good:
 * the new one takes its place.
 *
 * Only one grave at a time, and never on Hardcore, where a death ends the save.
 */
import { createRng, hashString } from '../core/rng';
import { GameState } from '../state/game-state';
import { DamageType, Item } from '../types';
import { enemyDef } from '../data/enemies';
import { EnemyState, Floor, FLOOR, createEnemy, doorAt, inRoom, stairsAt, tileAt } from './dungeon';
import { DifficultyId } from '../data/difficulty';
import { manhattan } from '../core/math';
import { addItem } from '../state/inventory';
import { itemValue } from './items';

export interface Grave {
  depth: number;
  items: Item[];
  gold: number;
  /** The damage type of the weapon you fell with, which your Shade carries. */
  damageType: DamageType;
  /** The day you fell, for the town's news. */
  day: number;
}

export const SHADE_ID = 'shade';
/** How much of its power your Shade keeps on the shallow floors, by depth; 1 below them. */
export const SHADE_SHALLOW: Record<number, number> = { 1: 0.65, 2: 0.8 };
/** The Shade keeps at least this many steps from the arrival stair. */
export const SHADE_MIN_DISTANCE = 10;

/**
 * Dig the grave for a death. Replaces any grave not yet reclaimed: that pack
 * is gone for good. Nothing lost means no grave.
 */
export function digGrave(state: GameState, depth: number, lost: Item[], gold: number, damageType: DamageType): void {
  state.grave = lost.length || gold > 0
    ? { depth, items: lost.map((it) => ({ ...it })), gold, damageType, day: state.market.day }
    : null;
}

/** The Ferryman's cut of what the pack is worth: a base, and more for every floor he goes down. */
export const FERRY_BASE = 0.5;
export const FERRY_PER_DEPTH = 0.05;
export const FERRY_MIN = 25;

/**
 * What the Ferryman asks to bring your pack home, or null when he has nothing
 * to offer: no grave, a grave with only coin in it (all a Normal death
 * leaves), or a delve still open, whose floor may already hold your Shade.
 */
export function ferryPrice(state: GameState): number | null {
  const grave = state.grave;
  if (!grave?.items.length || state.run) return null;
  const worth = grave.items.reduce((sum, it) => sum + itemValue(it) * it.qty, 0);
  return Math.max(FERRY_MIN, Math.round(worth * (FERRY_BASE + FERRY_PER_DEPTH * grave.depth)));
}

/** Pay him: the pack goes to the stash, the Shade goes, and the coin that lay with it is his. */
export function payFerryman(state: GameState): boolean {
  const price = ferryPrice(state);
  if (price === null || state.gold < price) return false;
  state.gold -= price;
  for (const it of state.grave!.items) addItem(state.stash, it);
  state.grave = null;
  return true;
}

/**
 * Put the Shade on a freshly generated floor, if the grave is on its depth.
 * Placed on its own stream, in a free floor tile far from the arrival stair.
 * Returns the Shade, or null if there is no grave here.
 */
export function placeShade(state: GameState, floor: Floor, runSeed: number, difficulty?: DifficultyId): EnemyState | null {
  const grave = state.grave;
  if (!grave || grave.depth !== floor.depth) return null;
  const up = floor.stairs.find((s) => !s.down);
  const busy = new Set(floor.enemies.filter((e) => e.ai !== 'dead').map((e) => `${e.x},${e.y}`));
  const spots: [number, number][] = [];
  for (let y = 1; y < floor.height - 1; y++) for (let x = 1; x < floor.width - 1; x++) {
    if (tileAt(floor, x, y) !== FLOOR || busy.has(`${x},${y}`)) continue;
    if (doorAt(floor, x, y) || stairsAt(floor, x, y)) continue;
    if (floor.props.some((p) => p.blocking && p.x === x && p.y === y)) continue;
    if (up && manhattan(x, y, up.x, up.y) < SHADE_MIN_DISTANCE) continue;
    // Not inside the throne room: the King's fight is his own.
    if (floor.rooms.some((r) => r.role === 'throne' && inRoom(r, x, y))) continue;
    spots.push([x, y]);
  }
  if (!spots.length) return null;
  const rng = createRng(hashString(`grave:${runSeed}:${floor.depth}`));
  const [x, y] = rng.pick(spots);
  const shade = createEnemy(enemyDef(SHADE_ID), x, y, rng.int(0, 3), 'shade', floor.depth, difficulty);
  // On the first floors it is gentler: a new player's Shade stood on floor 1
  // with twice the health of anything else there and out-traded the hero who
  // had just died to reach it (#130). Deeper, it is the full menace it was.
  const soften = SHADE_SHALLOW[floor.depth] ?? 1;
  if (soften !== 1) {
    shade.power *= soften;
    shade.hp = shade.maxHp = Math.max(1, Math.round(shade.maxHp * soften));
  }
  shade.shadeType = grave.damageType;
  floor.enemies.push(shade);
  return shade;
}
