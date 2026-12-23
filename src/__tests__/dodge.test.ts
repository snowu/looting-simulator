import { describe, expect, it } from 'vitest';
import { Dir } from '../core/dir';
import * as Combat from '../world/combat';
import { DODGE_COOLDOWN, DODGE_STAMINA, DODGE_THROUGH_STAMINA } from '../world/world';
import { room, spawn, spawnAt, tick } from './harness';
import { WALL } from '../systems/dungeon';

const at = (w: ReturnType<typeof room>) => ({ x: w.player.x, y: w.player.y });

describe('the dodge', () => {
  it('goes the way you are pushing, or forward, one tile, for its breath and cooldown', () => {
    for (const [push, dx, dy] of [[null, 0, -1], ['back', 0, 1], ['left', -1, 0], ['right', 1, 0]] as const) {
      const w = room({ facing: Dir.N });
      const from = at(w), stamina = w.player.stamina;
      if (push) (w as unknown as { held: Set<string> }).held.add(push);
      w.dodge();
      w.update(1 / 60);
      expect(at(w)).toEqual({ x: from.x + dx, y: from.y + dy });
      expect(w.player.facing).toBe(Dir.N);
      expect(w.player.stamina).toBeCloseTo(stamina - DODGE_STAMINA);
      expect(w.anim.dodging).toBe(true);
      expect(w.anim.dodgeCd).toBeGreaterThan(DODGE_COOLDOWN - 0.1);
    }
  });

  it('carries you past a monster, facing its back, for more', () => {
    const w = room({ facing: Dir.N });
    const e = spawn(w, 'skeleton');
    const from = at(w), stamina = w.player.stamina;
    w.dodge();
    w.update(1 / 60);
    expect(at(w)).toEqual({ x: from.x, y: from.y - 2 });
    expect(w.player.facing).toBe(Dir.S);
    expect(w.frontTile(1)).toEqual({ x: e.x, y: e.y });
    expect(w.player.stamina).toBeCloseTo(stamina - DODGE_THROUGH_STAMINA);
    tick(w, 0.5);
    expect(w.anim.dodging).toBe(false);
  });

  it('refuses for free with a wall ahead, or nowhere to land past the monster, or no breath', () => {
    const refused = (setup: (w: ReturnType<typeof room>) => void) => {
      const w = room({ facing: Dir.N });
      setup(w);
      const from = at(w), stamina = w.player.stamina;
      w.dodge();
      w.update(1 / 60);
      expect(at(w)).toEqual(from);
      expect(w.player.stamina).toBeGreaterThanOrEqual(stamina);
      expect(w.anim.dodgeCd).toBe(0);
    };
    const wall = (w: ReturnType<typeof room>, d: number) => { const t = w.frontTile(d); w.floor.tiles[t.y * w.floor.width + t.x] = WALL; };
    refused((w) => wall(w, 1));
    refused((w) => { spawn(w, 'skeleton'); wall(w, 2); });
    refused((w) => { spawn(w, 'skeleton', 1); spawn(w, 'skeleton', 2); });
    refused((w) => { w.player.stamina = DODGE_STAMINA - 5; w.anim.sinceStamina = 0; });
    refused((w) => { spawn(w, 'skeleton'); w.player.stamina = DODGE_THROUGH_STAMINA - 5; w.anim.sinceStamina = 0; });
  });

  it('nothing lands mid-dash but what cannot be avoided, and blows land again after', () => {
    const w = room({ facing: Dir.N });
    const hp = w.player.hp;
    w.dodge();
    w.update(1 / 60);
    const { x, y } = w.player;
    Combat.damagePlayer(w, 30, 'slash', x, y - 1, 'a test');
    expect(w.player.hp).toBe(hp);
    tick(w, 0.4);
    Combat.damagePlayer(w, 30, 'slash', x, y - 1, 'a test');
    expect(w.player.hp).toBeLessThan(hp);
  });

  it('cools down, and a press just before it is ready or mid-step still counts', () => {
    const w = room({ facing: Dir.N });
    w.dodge();
    tick(w, 0.5);
    const y = w.player.y;
    w.dodge();
    tick(w, 0.3);
    expect(w.player.y).toBe(y); // pressed far too early: forgotten
    w.anim.dodgeCd = 0.1;
    w.dodge();
    tick(w, 0.2);
    expect(w.player.y).toBe(y - 1);
  });

  it('does not work while stunned', () => {
    const w = room({ facing: Dir.N });
    spawnAt(w, 'rat', 1, 1);
    const from = at(w);
    w.anim.stunT = 1;
    w.dodge();
    tick(w, 0.1);
    expect(at(w)).toEqual(from);
  });
});
