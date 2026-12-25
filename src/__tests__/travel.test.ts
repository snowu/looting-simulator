import { describe, expect, it } from 'vitest';
import { Dir } from '../core/dir';
import { createRng } from '../core/rng';
import { newGame } from '../state/game-state';
import { generateFloor, stairsAt, stairsFront } from '../systems/dungeon';
import { CAMPFIRE_HEAL } from '../systems/layouts';
import { startRun } from '../systems/run';
import { World } from '../world/world';
import { room, spawn, tick } from './harness';

/** A real floor, empty of monsters, all of it explored, standing at the stair down. */
function known(seed: number, depth: number): World {
  const state = newGame(createRng(seed));
  startRun(state, seed);
  const w = new World(state);
  const f = generateFloor(seed, depth, 'hard');
  f.enemies = [];
  f.explored.fill(1);
  for (const t of f.traps ?? []) t.found = true;
  f.surfaces = [];
  w.run.floors[depth - 1] = f;
  w.run.depth = depth;
  const s = stairsFront(f.stairs.find((q) => q.down)!);
  w.placePlayer(s.x, s.y, s.facing);
  w.drainEvents();
  return w;
}
const said = (w: World) => w.drainEvents().flatMap((e) => (e.type === 'msg' ? [e.text] : [])).join('\n');

describe('walking to a place you know', () => {
  it('goes from stair to stair, springs nothing, and stops facing the stair', () => {
    let stopped = 0;
    for (let seed = 1; seed <= 24; seed++) {
      const w = known(seed, 2 + (seed % 4));
      const depth = w.run.depth, hp = w.player.hp;
      w.travelTo('up');
      for (let t = 0; t < 60 * 90 && w.travel; t++) {
        w.update(1 / 60);
        // Where a trap is the only way through, it stops short: disarm it and walk on.
        if (!w.travel && w.interactionHint()?.startsWith('Disarm')) { stopped++; w.interact(); w.travelTo('up'); }
      }
      const s = stairsFront(w.floor.stairs.find((q) => !q.down)!);
      expect([w.player.x, w.player.y], `seed ${seed}`).toEqual([s.x, s.y]);
      const front = w.frontTile();
      expect(stairsAt(w.floor, front.x, front.y)?.down).toBe(false);
      expect(w.run.depth).toBe(depth);
      expect(w.player.hp).toBe(hp);
    }
    expect(stopped).toBeGreaterThan(0);
  });

  it('will not go where you have not been', () => {
    const w = known(3, 3);
    w.floor.explored.fill(0);
    expect(w.canTravel('up')).toBe(false);
    w.travelTo('up');
    expect(w.travel).toBeNull();
    expect(said(w)).toContain('have not found');
  });

  it('hands the walk back for a key, a wound or a monster, and will not start with one in sight', () => {
    for (const cut of ['key', 'wound', 'monster', 'again'] as const) {
      const w = known(4, 3);
      w.travelTo('up');
      tick(w, 1.5);
      expect(w.travel).not.toBeNull();
      if (cut === 'key') { w.press('back'); w.release('back'); }
      if (cut === 'wound') w.player.hp -= 1;
      if (cut === 'monster') w.visibleEnemies = () => new Set(['e']);
      if (cut === 'again') w.travelTo('up');
      tick(w, 0.6);
      expect(w.travel, cut).toBeNull();
    }
    const w = known(4, 3);
    w.visibleEnemies = () => new Set(['e']);
    w.travelTo('up');
    expect(w.travel).toBeNull();
  });
});

describe('the campfire', () => {
  const byFire = () => {
    const w = room({ facing: Dir.N });
    const t = w.frontTile();
    const fire = { id: 'campfire', kind: 'campfire' as const, x: t.x, y: t.y, used: false, tier: 'none' as const, blocking: true, mimic: false };
    w.floor.props.push(fire);
    return { w, fire };
  };

  it('gives back a share of your health and all your breath, once', () => {
    const { w, fire } = byFire();
    w.player.hp = 1;
    w.player.stamina = 0;
    expect(w.interactionHint()).toBe('Rest at the fire');
    w.interact();
    expect(w.player.hp).toBe(1 + Math.round(w.derived.maxHp * CAMPFIRE_HEAL * w.diff.playerHealing * w.derived.traits.healing));
    expect(w.player.stamina).toBe(w.derived.maxStamina);
    expect(fire.used).toBe(true);
    const hp = w.player.hp;
    w.interact();
    expect(w.player.hp).toBe(hp);
  });

  it('is not spent on a whole hero, nor while something hunts you', () => {
    const { w, fire } = byFire();
    w.player.hp = w.derived.maxHp;
    w.interact();
    expect(fire.used).toBe(false);
    w.player.hp = 1;
    spawn(w, 'rat', 3, 4).alert = 5;
    w.interact();
    expect(fire.used).toBe(false);
  });
});
