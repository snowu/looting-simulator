import { describe, expect, it } from 'vitest';
import { Dir } from '../core/dir';
import { createRng } from '../core/rng';
import { RAT_KING_BIOME, RAT_KING_DEPTHS, RAT_KING_KNOT } from '../data/lieutenants';
import { uniqueForQuirk } from '../data/uniques';
import { newGame } from '../state/game-state';
import { makeUnique } from '../systems/items';
import { startRun } from '../systems/run';
import * as Combat from '../world/combat';
import { World } from '../world/world';
import { room, spawn, spawnAt, tick } from './harness';

const rats = (w: World) => w.floor.enemies.filter((e) => e.def === 'rat' && e.ai !== 'dead');
function king(w: World, dist = 3) {
  const e = spawn(w, 'rat_king', dist, 2);
  e.lieutenant = 'rat_king';
  return e;
}
const hat = () => makeUnique(uniqueForQuirk('rat_king')!, createRng(3), 2, true);

describe('the Rat King', () => {
  it('lairs only in the Burrows on its depths, once a delve, and never beside another lieutenant', () => {
    let kings = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const state = newGame(createRng(seed));
      startRun(state, seed);
      const w = new World(state);
      let here = 0;
      for (let d = 2; d <= 4; d++) {
        (w as unknown as { changeFloor(d: string): void }).changeFloor('down');
        const found = w.floor.enemies.filter((e) => e.def === 'rat_king');
        if (!found.length) continue;
        here += found.length;
        expect(w.floor.biome).toBe(RAT_KING_BIOME);
        expect(RAT_KING_DEPTHS).toContain(d);
        expect(w.floor.enemies.filter((e) => e.lieutenant)).toHaveLength(1);
      }
      expect(here).toBeLessThanOrEqual(1);
      kings += here;
    }
    expect(kings).toBeGreaterThan(3);
  }, 60_000);

  it('sheds one rat for each share of health, several at once if one blow takes several', () => {
    const w = room();
    const e = king(w);
    e.hp = e.maxHp * 0.8;
    w.update(1 / 60);
    expect(rats(w)).toHaveLength(1);
    e.hp = e.maxHp * 0.45;
    w.update(1 / 60);
    expect(rats(w)).toHaveLength(3);
    tick(w, 0.2);
    expect(e.loosed).toBe(3);
    e.hp = 1;
    w.update(1 / 60);
    expect(e.loosed).toBe(RAT_KING_KNOT);
  });

  it('squeals the vermin of the place to it', () => {
    const w = room();
    const e = king(w);
    const bat = spawnAt(w, 'bat', e.x + 3, e.y - 1);
    bat.ai = 'idle';
    e.hp = e.maxHp * 0.8;
    w.update(1 / 60);
    expect(bat.alert).toBeGreaterThan(7);
  });

  it('leaves the Rat Hat, unidentified, and its court runs', () => {
    const w = room();
    const e = king(w);
    const r = spawnAt(w, 'rat', e.x + 1, e.y);
    Combat.killEnemy(w, e);
    expect(r.ai).toBe('flee');
    const got = w.floor.pickups.flatMap((p) => p.items).filter((i) => i.uniqueId === 'rat_hat');
    expect(got).toHaveLength(1);
    expect(got[0].identified).toBe(false);
  });
});

describe('the Rat Hat', () => {
  const worn = () => room({ facing: Dir.N, prepare: (s) => { s.equipment.head = hat(); } });

  it('makes rats ignore you, and only rats', () => {
    const w = worn();
    const hp = w.player.hp;
    spawn(w, 'rat', 1);
    tick(w, 6);
    expect(w.player.hp).toBe(hp);
    const bare = room({ facing: Dir.N });
    const full = bare.player.hp;
    spawn(bare, 'rat', 1);
    tick(bare, 6);
    expect(bare.player.hp).toBeLessThan(full);
    const sk = spawn(w, 'skeleton', 3);
    tick(w, 0.5);
    expect(sk.alert).toBeGreaterThan(0);
  });

  it('is off once you hurt one, for that floor', () => {
    const w = worn();
    const hp = w.player.hp;
    const r = spawn(w, 'rat', 1);
    r.hp = r.maxHp = 500;
    Combat.hitEnemy(w, r);
    expect(w.floor.ratsWary).toBe(true);
    tick(w, 6);
    expect(w.player.hp).toBeLessThan(hp);
  });

  it('does not fool the Rat King', () => {
    const w = worn();
    const e = king(w, 2);
    tick(w, 1);
    expect(e.alert).toBeGreaterThan(0);
  });
});
