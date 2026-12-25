import { describe, expect, it } from 'vitest';
import { DIRS, DX, DY, Dir, turnAround, turnLeft, turnRight } from '../core/dir';
import { DifficultyId } from '../data/difficulty';
import { enemyDef } from '../data/enemies';
import { EnemyState, createEnemy } from '../systems/dungeon';
import { FLICK_PX, FlickTurn } from '../ui/mouse-turn';
import { aimedAtYou, dangerSides, sideOf } from '../world/danger';
import { BLIND_TELL, beginWindup } from '../world/enemy-ai';
import { World } from '../world/world';
import { room, tick } from './harness';

function put(w: World, id: string, d: Dir): EnemyState {
  const p = w.player;
  const e = createEnemy(enemyDef(id), p.x + DX[d], p.y + DY[d], turnAround(d), `${id}${d}`, 1);
  w.floor.enemies.push(e);
  return e;
}
const arena = (difficulty: DifficultyId = 'hard'): World => { const w = room({ seed: 3, difficulty }); w.player.hp = 5000; return w; };

describe('which side a blow comes from', () => {
  it('names the four sides whichever way you face', () => {
    const w = arena();
    const p = w.player;
    for (const f of DIRS) {
      p.facing = f;
      const at = (d: Dir, n = 1) => sideOf(w, p.x + DX[d] * n, p.y + DY[d] * n);
      expect([at(f, 2), at(turnLeft(f)), at(turnRight(f)), at(turnAround(f), 3)]).toEqual(['front', 'left', 'right', 'back']);
    }
  });

  it('lights only the edge a wind-up is on, brighter as it closes, and goes dark once you turn to it', () => {
    const w = arena();
    const left = turnLeft(w.player.facing);
    const e = put(w, 'skeleton', left);
    expect(dangerSides(w)).toEqual({ left: 0, right: 0, back: 0 });
    beginWindup(w, e, enemyDef('skeleton'), w.player.x, w.player.y);
    const early = dangerSides(w).left;
    expect(early).toBeGreaterThan(0);
    e.timer *= 0.2;
    const late = dangerSides(w);
    expect(late.left).toBeGreaterThan(early);
    expect([late.right, late.back]).toEqual([0, 0]);
    w.player.facing = left;
    expect(dangerSides(w).left).toBe(0);
  });

  it('does not warn of a blow you have already stepped out of', () => {
    const w = arena();
    const e = put(w, 'skeleton', turnLeft(w.player.facing));
    beginWindup(w, e, enemyDef('skeleton'), w.player.x, w.player.y);
    e.move = undefined;
    expect(aimedAtYou(w, e)).toBe(true);
    w.player.x += DX[w.player.facing];
    w.player.y += DY[w.player.facing];
    expect(aimedAtYou(w, e)).toBe(false);
  });
});

describe('the crowd out of sight', () => {
  it('winds up longer from outside your view, and as ever in front', () => {
    const wind = (d: (f: Dir) => Dir): number => {
      const w = arena();
      const e = put(w, 'skeleton', d(w.player.facing));
      beginWindup(w, e, enemyDef('skeleton'), w.player.x, w.player.y);
      return e.timer / (e.move ? 1 : enemyDef('skeleton').windup);
    };
    expect(wind(turnAround) / wind((f) => f)).toBeCloseTo(BLIND_TELL, 5);
  });

  for (const difficulty of ['hard', 'normal'] as const) {
    it(`lets one unseen monster swing at a time on ${difficulty}, and still attacks`, () => {
      const w = arena(difficulty);
      for (const d of DIRS) put(w, 'skeleton', d);
      let unseen = 0, all = 0;
      tick(w, 15, () => {
        const on = w.floor.enemies.filter((e) => e.ai === 'windup' || (e.comboLeft ?? 0) > 0);
        all = Math.max(all, on.length);
        unseen = Math.max(unseen, on.filter((e) => sideOf(w, e.x, e.y) !== 'front').length);
      });
      expect(unseen).toBe(1);
      expect(all).toBe(2);
      expect(w.player.hp).toBeLessThan(5000);
    });
  }
});

describe('flick to turn', () => {
  /** Move `px` sideways in 10px steps, one every 8ms. */
  const sweep = (f: FlickTurn, px: number, t: number, step = 10, dy = 0): (string | null)[] => {
    const out: (string | null)[] = [];
    for (let i = 1; i <= Math.abs(px) / step; i++) out.push(f.move(Math.sign(px) * step, dy, t + i * 8, 'medium'));
    return out.filter(Boolean);
  };

  it('turns once each way a flick goes', () => {
    const f = new FlickTurn();
    expect(sweep(f, 160, 0)).toEqual(['turnRight']);
    expect(sweep(f, -160, 1000)).toEqual(['turnLeft']);
  });

  it('ignores drift, vertical movement, a capture spike and the hand springing back', () => {
    const f = new FlickTurn();
    expect(sweep(f, 400, 0, 2)).toEqual([]);
    expect(sweep(f, 200, 3000, 10, 14)).toEqual([]);
    expect(f.move(4000, 0, 5000, 'high')).toBeNull();
    expect(sweep(f, 160, 6000)).toEqual(['turnRight']);
    expect(sweep(f, -120, 6000 + 16 * 8)).toEqual([]);
  });

  it('ignores the jump that capturing the mouse makes', () => {
    const f = new FlickTurn();
    f.reset(1000);
    expect(f.move(-480, 0, 1016, 'medium')).toBeNull();
    expect(sweep(f, 160, 1300)).toEqual(['turnRight']);
  });

  it('keeps turning on one long sweep, and answers the sensitivity', () => {
    const f = new FlickTurn();
    expect(sweep(f, 900, 0).length).toBeGreaterThan(1);
    expect(new FlickTurn().move(FLICK_PX.high, 0, 0, 'high')).toBe('turnRight');
    expect(new FlickTurn().move(FLICK_PX.high, 0, 0, 'low')).toBeNull();
  });
});
