import { describe, expect, it } from 'vitest';
import { DIRS, DX, DY, Dir, turnAround, turnRight } from '../core/dir';
import { manhattan } from '../core/math';
import { enemyDef } from '../data/enemies';
import { EnemyState, createEnemy } from '../systems/dungeon';
import { FLANK_PAUSE, FLANKERS } from '../world/approach';
import { nearSides, sideOf } from '../world/danger';
import { World } from '../world/world';
import { room, tick } from './harness';

const DT = 1 / 60;
function put(w: World, id: string, ahead: number, right: number, n = 0): EnemyState {
  const p = w.player, r = turnRight(p.facing);
  const e = createEnemy(enemyDef(id), p.x + DX[p.facing] * ahead + DX[r] * right, p.y + DY[p.facing] * ahead + DY[r] * right, p.facing, `${id}${n}`, 1);
  e.alert = 6;
  e.attackCd = 99;
  w.floor.enemies.push(e);
  return e;
}
const arena = (): World => { const w = room({ seed: 5, difficulty: 'hard' }); w.player.hp = 5000; return w; };
const against = (w: World) => w.floor.enemies.filter((e) => manhattan(e.x, e.y, w.player.x, w.player.y) === 1);
const heard = (w: World): string[] => w.drainEvents().flatMap((ev) => (ev.type === 'sfx' ? [ev.name] : []));

describe('how monsters come at you', () => {
  it('steps in from the front without waiting', () => {
    const w = arena();
    const e = put(w, 'skeleton', 2, 0);
    w.update(DT);
    expect(against(w)).toEqual([e]);
  });

  it('takes the way in you can see, from a diagonal', () => {
    for (const side of [-1, 1]) {
      const w = arena();
      const e = put(w, 'skeleton', 1, side);
      w.update(DT);
      expect(sideOf(w, e.x, e.y)).toBe('front');
      expect(against(w)).toEqual([e]);
    }
  });

  it('growls and waits before it steps in behind you, and walks in if you turn to it', () => {
    const w = arena();
    const e = put(w, 'skeleton', -2, 0);
    w.drainEvents();
    w.update(DT);
    expect(heard(w)).toContain('flank');
    tick(w, FLANK_PAUSE * 0.8);
    expect(against(w)).toEqual([]);
    tick(w, FLANK_PAUSE * 0.4);
    expect(against(w)).toEqual([e]);

    const w2 = arena();
    const e2 = put(w2, 'skeleton', -2, 0);
    w2.update(DT);
    w2.player.facing = turnAround(w2.player.facing);
    tick(w2, DT * 2);
    expect(against(w2)).toEqual([e2]);
  });

  it('never lets a pack fill the sides you cannot see', () => {
    const w = arena();
    let n = 0;
    for (const [a, r] of [[2, 0], [-2, 0], [0, 2], [0, -2], [-2, 1], [1, 2]]) put(w, 'skeleton', a, r, n++);
    let most = 0, all = 0;
    tick(w, 12, () => {
      for (const e of w.floor.enemies) e.attackCd = 99;
      most = Math.max(most, against(w).filter((e) => sideOf(w, e.x, e.y) !== 'front').length);
      all = Math.max(all, against(w).length);
    });
    expect(most).toBe(FLANKERS);
    expect(all).toBe(FLANKERS + 1);
  });

  it('is heard walking out of view, and shows on that edge when it is close', () => {
    const w = arena();
    put(w, 'skeleton', -4, 0);
    w.drainEvents();
    w.update(DT);
    expect(heard(w)).toContain('tread');
    expect(nearSides(w).back).toBeGreaterThan(0);
    expect(nearSides(w).left + nearSides(w).right).toBe(0);
    // One that is not hunting gives nothing away.
    for (const e of w.floor.enemies) e.alert = 0;
    expect(nearSides(w).back).toBe(0);
  });

  it('an archer on a near diagonal never hops in beside you', () => {
    for (const d of DIRS) {
      const w = arena();
      w.player.facing = d as Dir;
      const e = put(w, 'goblin_archer', 1, 1);
      let beside = 0;
      tick(w, 6, () => { e.attackCd = 99; beside = Math.max(beside, against(w).length); });
      expect(beside).toBe(0);
    }
  });
});
