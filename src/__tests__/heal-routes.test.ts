import { describe, it, expect } from 'vitest';
import { createRng } from '../core/rng';
import { turnAround } from '../core/dir';
import { DifficultyId } from '../data/difficulty';
import { World } from '../world/world';
import { createEnemy } from '../systems/dungeon';
import { enemyDef } from '../data/enemies';
import { room, tick } from './harness';
import * as Combat from '../world/combat';

/**
 * Every heal answers to the same rules — half_healing (the Eulogy Plate's
 * "all healing at x0.5"), Normal's healing, Last Flask — because every heal
 * goes through heal() in src/world/vitals.ts. These pin the routes that used to go around it.
 */

const arena = (difficulty: DifficultyId, seed = 1): World => room({ seed, difficulty });


/** Health one shield chip leeches back, from 1 hp, with the given healing multiplier. */
function chipLeech(difficulty: DifficultyId, healing: number): number {
  const w = arena(difficulty);
  const t = w.frontTile(1);
  const e = createEnemy(enemyDef('goblin_shield'), t.x, t.y, turnAround(w.player.facing), 'shield', 1);
  e.hp = e.maxHp = 1_000_000;
  w.floor.enemies.push(e);
  w.derived.stats.leech = 100;
  w.derived.traits.healing = healing;
  w.player.hp = 1;
  w.rng = createRng(5);
  Combat.shieldChip(w, e, Combat.view(w, e));
  return w.player.hp - 1;
}

describe('leech off a shield', () => {
  it('answers to half_healing like any other leech', () => {
    const full = chipLeech('hard', 1);
    const half = chipLeech('hard', 0.5);
    expect(full).toBeGreaterThan(1);
    expect(half).toBe(Math.round(full * 0.5));
  });

  it('answers to Normal\'s healing', () => {
    // Same seed, same blow: Normal thins the shield too, so compare against its own raw leech.
    const w = arena('normal');
    expect(w.diff.playerHealing).toBeGreaterThan(1);
    const normal = chipLeech('normal', 1);
    const unscaled = chipLeech('normal', 1 / w.diff.playerHealing);
    expect(normal).toBeGreaterThan(unscaled);
  });
});

describe('Normal\'s rest mending', () => {
  it('keeps health whole while it mends', () => {
    const w = arena('normal');
    w.player.hp = 1;
    const seen = new Set<number>();
    tick(w, 30, () => seen.add(w.player.hp));
    expect(w.player.hp).toBeGreaterThan(1);
    for (const hp of seen) expect(Number.isInteger(hp)).toBe(true);
  });

  it('mends at half the pace under half_healing', () => {
    const gained = (healing: number) => {
      const w = arena('normal');
      w.player.hp = 1;
      w.derived.traits.healing = healing;
      tick(w, 15);
      return w.player.hp - 1;
    };
    const full = gained(1);
    const half = gained(0.5);
    expect(full).toBeGreaterThan(4);
    expect(Math.abs(half - full / 2)).toBeLessThanOrEqual(1);
  });
});

describe('leech counts only the health a blow took', () => {
  function swingAt(hp: number, attackPower?: number): { healed: number; took: number } {
    const w = arena('hard', 3);
    const t = w.frontTile(1);
    const e = createEnemy(enemyDef('rat'), t.x, t.y, turnAround(w.player.facing), 'rat', 1);
    e.hp = hp;
    w.floor.enemies.push(e);
    w.derived.stats.leech = 50;
    w.derived.traits.healing = 1;
    w.player.hp = 1;
    if (attackPower !== undefined) w.anim.attackPower = attackPower;
    Combat.hitEnemy(w, e, true);
    return { healed: w.player.hp - 1, took: hp - Math.max(0, e.hp) };
  }

  it('a killing blow leeches off what the monster had left, not the overkill', () => {
    const { healed, took } = swingAt(2);
    expect(took).toBe(2);
    expect(healed).toBe(1); // 50% of 2, not 50% of the whole swing
  });

  it('a blow that took nothing heals nothing', () => {
    const { healed, took } = swingAt(999, 0);
    expect(took).toBe(0);
    expect(healed).toBe(0);
  });

  it('an ordinary hit still leeches its share', () => {
    const { healed, took } = swingAt(999);
    expect(took).toBeGreaterThan(1);
    expect(healed).toBe(Math.max(1, Math.round(took * 0.5)));
  });
});
