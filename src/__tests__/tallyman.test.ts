import { describe, expect, it } from 'vitest';
import { DIRS, DX, DY, Dir } from '../core/dir';
import { manhattan } from '../core/math';
import { createRng } from '../core/rng';
import { TALLYMAN_ID } from '../data/enemies';
import { newGame } from '../state/game-state';
import { isKnown } from '../systems/bestiary';
import { FLOOR, Floor, WALL, blocksMove, doorAt, enemyAt, generateFloor, stairsFront } from '../systems/dungeon';
import { startRun } from '../systems/run';
import * as Combat from '../world/combat';
import * as Hazards from '../world/hazards';
import * as Projectiles from '../world/projectiles';
import * as Tallyman from '../world/tallyman';
import { TALLY_ARRIVES, TALLY_FIRST, TALLY_KEPT, TALLY_SECOND } from '../world/tallyman';
import { World } from '../world/world';
import { room, spawn, spawnAt, tick } from './harness';

const him = (w: World) => Tallyman.tallymanOn(w.floor);
const said = (w: World) => w.drainEvents().flatMap((e) => (e.type === 'msg' ? [e.text] : []));

/** A real floor at a depth, emptied of what fights and springs, with you at a stair or deep inside. */
function deep(seed: number, depth: number, difficulty: 'hard' | 'normal' = 'hard'): World {
  const state = newGame(createRng(seed));
  state.difficulty = difficulty;
  startRun(state, seed);
  const w = new World(state);
  const f = generateFloor(seed, depth, difficulty);
  f.enemies = [];
  f.traps = [];
  w.run.floors[depth - 1] = f;
  w.run.depth = depth;
  const s = stairsFront(f.stairs.find((x) => !x.down)!);
  w.placePlayer(s.x, s.y, s.facing);
  return w;
}

describe('the clock', () => {
  it('warns twice, then brings him, a fair walk off and out of sight', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const w = deep(seed, 3 + (seed % 3));
      w.floor.linger = TALLY_FIRST - 0.01;
      w.update(1 / 60);
      expect(said(w).join()).toContain('a bell is struck');
      expect(him(w)).toBeUndefined();
      w.floor.linger = TALLY_SECOND - 0.01;
      w.update(1 / 60);
      expect(said(w).join()).toContain('time to go');
      w.floor.linger = TALLY_ARRIVES - 0.01;
      w.update(1 / 60);
      const e = him(w)!;
      expect(e, `seed ${seed}`).toBeDefined();
      expect(w.los(e.x, e.y, w.player.x, w.player.y)).toBe(false);
      expect(said(w).join()).toContain('Only the stairs lose him');
    }
  });

  it('never runs on the shallow floors, the throne, a strange floor or Normal', () => {
    for (const [depth, diff, quirk] of [[1, 'hard'], [2, 'hard'], [6, 'hard'], [4, 'normal'], [4, 'hard', 'pasture']] as const) {
      const w = deep(5, depth, diff);
      if (quirk) w.floor.quirk = quirk;
      w.floor.linger = TALLY_ARRIVES + 100;
      w.update(1 / 60);
      expect(him(w)).toBeUndefined();
    }
  });
});

describe('nothing kills him', () => {
  it('not a blow, a bolt turned back, fire, a burn, or a kill by any other road', () => {
    const w = room({ facing: Dir.N });
    const e = spawn(w, TALLYMAN_ID, 1, 4);
    e.attackCd = 99;
    Combat.hitEnemy(w, e);
    e.burn = { t: 5, left: 500, acc: 0 };
    Hazards.scorch(w, e.x, e.y, 50, 'a test');
    Projectiles.reflectOntoAttacker(w, e, 500, 'slash');
    tick(w, 1);
    expect(e.hp).toBe(e.maxHp);
    Combat.killEnemy(w, e);
    expect(e.ai).not.toBe('dead');
    expect(e.hp).toBe(e.maxHp);
    expect(said(w).some((t) => t.startsWith('“'))).toBe(true);
  });
});

describe('the chase', () => {
  it('goes through a closed door and past a monster, but not a locked one', () => {
    for (const locked of [false, true]) {
      const w = room({ facing: Dir.N });
      const f = w.floor, p = w.player;
      for (let x = 0; x < f.width; x++) f.tiles[(p.y - 3) * f.width + x] = WALL;
      f.tiles[(p.y - 3) * f.width + p.x] = FLOOR;
      f.doors.push({ x: p.x, y: p.y - 3, ns: true, open: false, locked, iron: locked });
      const e = spawn(w, TALLYMAN_ID, 5, 4);
      const rat = spawnAt(w, 'rat', p.x, p.y - 4);
      rat.blind = 99;
      tick(w, 4);
      expect(doorAt(f, p.x, p.y - 3)!.open).toBe(!locked);
      expect(manhattan(e.x, e.y, p.x, p.y) <= 1).toBe(!locked);
    }
  });

  it('hits hard, a parry holds him, a dodge goes past, and leaving loses him', () => {
    const w = room({ facing: Dir.N });
    const e = spawn(w, TALLYMAN_ID, 1, 4);
    e.attackCd = 5;
    w.dodge();
    tick(w, 0.3);
    expect(enemyAt(w.floor, e.x, e.y)).toBe(e);
    expect(w.frontTile()).toEqual({ x: e.x, y: e.y });
    e.attackCd = 0;
    const hp = w.player.hp;
    tick(w, 1.2);
    expect(w.player.hp).toBeLessThan(hp);
    Tallyman.lost(w);
    expect(him(w)).toBeUndefined();
    expect(w.floor.linger).toBe(TALLY_ARRIVES * TALLY_KEPT);
    expect(isKnown(w.state.bestiary, TALLYMAN_ID)).toBe(true);
  });

  it('can be outrun: from anywhere he finds you, walking to the stairs gets away', () => {
    let escaped = 0, runs = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const w = deep(seed, 3 + (seed % 3));
      const f = w.floor;
      const rooms = f.rooms.filter((r) => r.role === 'normal');
      const r = rooms[seed % rooms.length];
      const spot = [...Array(r.w * r.h).keys()].map((i) => ({ x: r.x + (i % r.w), y: r.y + ((i / r.w) | 0) })).find((t) => !blocksMove(f, t.x, t.y))!;
      const homes = f.stairs.map(stairsFront);
      if (!pathTo(f, spot, homes)) continue;
      w.placePlayer(spot.x, spot.y, Dir.N);
      w.player.hp = w.derived.maxHp;
      f.linger = TALLY_ARRIVES;
      for (let t = 0; t < 60 * 20 && !him(w); t++) w.update(1 / 60);
      if (!him(w)) continue;
      runs++;
      for (let t = 0; t < 60 * 90; t++) {
        w.update(1 / 60);
        if (w.run.outcome !== 'active') break;
        if (homes.some((s) => s.x === w.player.x && s.y === w.player.y)) { escaped++; break; }
        if (w.anim.moveT < 1 || w.anim.turnT < 1) continue;
        const next = pathTo(f, w.player, homes)!;
        const door = doorAt(f, next.x, next.y);
        if (door && !door.open) door.open = true;
        const dir = DIRS.find((d) => w.player.x + DX[d] === next.x && w.player.y + DY[d] === next.y)!;
        w.press((['forward', 'right', 'back', 'left'] as const)[(dir - w.player.facing + 4) % 4]);
        w.release((['forward', 'right', 'back', 'left'] as const)[(dir - w.player.facing + 4) % 4]);
      }
    }
    expect(runs).toBeGreaterThan(40);
    expect(escaped).toBe(runs);
  }, 60_000);
});

/** The next step of the shortest walk to any goal, through unlocked doors. */
function pathTo(f: Floor, from: { x: number; y: number }, goals: { x: number; y: number }[]): { x: number; y: number } | null {
  const key = (x: number, y: number) => y * f.width + x;
  const seen = new Map<number, number>(goals.map((g) => [key(g.x, g.y), -1]));
  const q = [...seen.keys()];
  for (let h = 0; h < q.length; h++) {
    const x = q[h] % f.width, y = (q[h] / f.width) | 0;
    for (const d of DIRS) {
      const nx = x + DX[d], ny = y + DY[d], n = key(nx, ny);
      if (nx === from.x && ny === from.y) return { x, y };
      const door = doorAt(f, nx, ny);
      if (seen.has(n) || (blocksMove(f, nx, ny) && !(door && !door.locked))) continue;
      seen.set(n, q[h]);
      q.push(n);
    }
  }
  return null;
}
