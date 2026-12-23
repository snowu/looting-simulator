/**
 * Rules that said one thing and did another. Each test here is a sentence the
 * game shows the player (a curse, an oath, a price) held to its word.
 */
import { describe, expect, it } from 'vitest';
import { createRng } from '../core/rng';
import { THIEF_ESCAPE } from '../data/elites';
import { MATERIALS } from '../data/materials';
import { Rarity } from '../types';
import { Prop } from '../systems/dungeon';
import { makeEquipment, makeMaterial } from '../systems/items';
import { advanceDay, buyCommodity, createMarket, sellCommodity } from '../systems/market';
import * as Combat from '../world/combat';
import * as EnemyAi from '../world/enemy-ai';
import * as Hazards from '../world/hazards';
import * as Shrines from '../world/shrines';
import * as Thrown from '../world/thrown';
import { PARRY_VULN_MULT, World } from '../world/world';
import { room, spawn } from './harness';

/** A fighter with a sword, a belt and a wand, so every way of dealing damage is in hand. */
const armed = (weapon = 'long_sword'): World => room({
  prepare: (s) => {
    const piece = (baseId: string, materialId: string) => makeEquipment({ baseId, materialId, rarity: Rarity.Common, ilvl: 1 });
    s.equipment.weapon = piece(weapon, 'iron');
    s.equipment.thrown = piece('javelins', 'silver');
    s.equipment.offhand = piece('wand', 'yew');
  },
});

describe('boons that say "damage"', () => {
  it.each([['fury', 'blessing', 1.3], ['dulled', 'curse', 0.75]] as const)('%s scales swings, throws, spells and elements alike', (id, kind, mult) => {
    const w = armed();
    const was = w.derived;
    w.run[kind] = id;
    w.refreshDerived();
    const d = w.derived;
    expect(d.attack).toBe(Math.round(was.attack * mult));
    expect(d.thrownAttack).toBe(Math.round(was.thrownAttack * mult));
    expect(d.conduitPower).toBe(Math.round(was.conduitPower * mult));
    expect(was.thrownBonus?.holy).toBeGreaterThan(0);
    expect(d.thrownBonus?.holy).toBe(Math.max(1, Math.round(was.thrownBonus!.holy! * mult)));
  });

  it('Leaden Limbs slows the swing, not only the step', () => {
    const w = armed();
    const was = w.derived.swing;
    const speed = w.derived.stats.speed;
    w.run.curse = 'leaden';
    w.refreshDerived();
    const slower = (1 + speed / 100) / (1 + (speed - 15) / 100);
    expect(w.derived.swing.windup).toBeCloseTo(was.windup * slower);
    expect(w.derived.swing.recovery).toBeCloseTo(was.recovery * slower);
  });
});

describe('a thief that gets away', () => {
  const escape = (w: World, e: ReturnType<typeof spawn>): void => {
    e.stolen = [makeMaterial('iron', 1)];
    e.stolenT = THIEF_ESCAPE;
    EnemyAi.runWithLoot(w, e, Combat.view(w, e), 9, false, 0.1);
  };

  it('is struck from the trial, so the trial can still be won', () => {
    const w = room();
    const e = spawn(w, 'goblin', 3);
    w.run.trial = { propId: 'sh', ids: [e.id] };
    escape(w, e);
    expect(e.ai).toBe('dead');
    expect(w.run.trial).toBeNull();
  });

  it('is never the marked quarry: the hunt can always be finished', () => {
    const w = room();
    const e = spawn(w, 'goblin', 3);
    e.marked = true;
    escape(w, e);
    expect(e.ai).not.toBe('dead');
    expect(e.stolen).toHaveLength(1);
  });

  it('drops what it stole even when it dies a second time', () => {
    const w = room();
    const e = spawn(w, 'skeleton', 2);
    e.risen = true;
    e.stolen = [makeMaterial('iron', 3)];
    Combat.killEnemy(w, e);
    expect(w.floor.pickups.flatMap((p) => p.items).some((it) => it.ref === 'iron' && it.qty === 3)).toBe(true);
  });
});

describe('Blood Price', () => {
  it('cannot be traded away at a Hollow Idol for a curse a font would lift', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const w = room({ seed });
      w.run.oaths = [{ id: 'blood_price', status: 'active' }];
      w.run.curse = 'frailty';
      const idol: Prop = { id: 'sh', kind: 'shrine', x: 1, y: 1, used: false, tier: 'none', blocking: true, mimic: false, shrine: 'idol' };
      Shrines.pray(w, idol);
      expect(w.run.curse).toBe('frailty');
    }
  });
});

describe('blows', () => {
  it('a mace that kills through a raised shield still shatters the bones', () => {
    const w = armed('mace');
    const e = spawn(w, 'skeleton_shield', 1);
    e.guard = 'up';
    e.guardT = 1;
    e.hp = 1;
    w.anim.attackPower = 1;
    Combat.hitEnemy(w, e);
    expect(e.ai).toBe('dead');
    expect(e.remains).toBe('shattered');
  });

  it('a woven Smite sanctifies what it kills', () => {
    const w = armed();
    const e = spawn(w, 'skeleton', 1);
    e.hp = Math.round(e.maxHp * 0.1);
    e.maxHp = 1000;
    w.anim.attackPower = 1;
    w.anim.weave = { t: 5, element: 'holy', amount: 5 };
    Combat.hitEnemy(w, e);
    expect(e.remains).toBe('sanctified');
  });

  it('a shaft thrown into a parry opening lands twice as hard', () => {
    const hit = (vuln: number): number => {
      const w = armed();
      const e = spawn(w, 'gravecaller', 2);
      e.hp = e.maxHp = 5000;
      e.vuln = vuln;
      const pr = { x: e.x, y: e.y, damage: 1, player: { ...w.derived, stats: { ...w.derived.stats, luck: 0 }, attack: 100 } };
      Thrown.thrownHit(w, pr as unknown as Parameters<typeof Thrown.thrownHit>[1], e);
      return 5000 - e.hp;
    };
    expect(Math.abs(hit(1) - hit(0) * PARRY_VULN_MULT)).toBeLessThanOrEqual(1);
  });

  it('fire does not burn what is made of it', () => {
    const w = room();
    const wisp = spawn(w, 'ember_wisp', 2);
    const bones = spawn(w, 'skeleton', 3);
    for (const e of [wisp, bones]) Hazards.scorch(w, e.x, e.y, 1, 'fire');
    expect(wisp.hp).toBe(wisp.maxHp);
    expect(wisp.burn).toBeUndefined();
    expect(bones.hp).toBeLessThan(bones.maxHp);
  });
});

describe('the commodity market', () => {
  it('never pays you for buying a thing and selling it straight back', () => {
    const rng = createRng(9);
    for (let haggle = 0; haggle <= 4; haggle++) {
      const m = createMarket(createRng(5));
      for (let day = 0; day < 30; day++) advanceDay(m, rng, 6);
      for (const mat of MATERIALS) {
        for (const lot of [1, 3]) {
          let purse = 0;
          for (let trip = 0; trip < 40; trip++) {
            const got = buyCommodity(m, mat.id, lot, haggle, 1e9);
            if (!got) break;
            purse += sellCommodity(m, mat.id, got.qty, haggle) - got.cost;
          }
          expect(purse, `${mat.id} in lots of ${lot} at haggle ${haggle}`).toBeLessThanOrEqual(0);
        }
      }
    }
  });
});
