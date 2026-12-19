import { describe, it, expect } from 'vitest';
import { createContainer, addItem, countOf, findItem } from '../state/inventory';
import { createRng } from '../core/rng';
import { Contract, Guild, RARITY_STEP_PAY, contractTitle, deliverCandidates, deliverPay, gearCandidates, gearPay, generateContract, isComplete, isKeepsake, reservedFor, turnIn } from '../systems/contracts';
import { makeEquipment, makeMaterial } from '../systems/items';
import { Rarity } from '../types';

/** Gear contracts pay for the colour and quality of what you hand in, and you choose it. */

const helmContract = (): Contract => ({
  id: 'helm', kind: 'gear', giver: 'Captain Rhoe', slot: 'head', minRarity: Rarity.Uncommon, progress: 0,
  reward: { gold: 200, renown: 2 }, daysLeft: 3, accepted: true,
});
const helm = (rarity: Rarity, quality = 1, extra = {}) => makeEquipment({ baseId: 'helm', materialId: 'iron', rarity, ilvl: 3, quality, ...extra });

function guild(...items: ReturnType<typeof helm>[]): Guild {
  const stash = createContainer(0);
  for (const it of items) addItem(stash, it);
  return { stash, contracts: [helmContract()], gold: 0, renown: 0 };
}

describe('gear contract pay', () => {
  it('pays the posted reward for an item at the asked colour and plain quality', () => {
    expect(gearPay(helmContract(), helm(Rarity.Uncommon))).toEqual({ gold: 200, renown: 2, steps: 0 });
  });

  it('multiplies the gold for each colour above the ask, and adds a renown each', () => {
    expect(gearPay(helmContract(), helm(Rarity.Rare))).toEqual({ gold: Math.round(200 * RARITY_STEP_PAY), renown: 3, steps: 1 });
    expect(gearPay(helmContract(), helm(Rarity.Epic))).toEqual({ gold: Math.round(200 * RARITY_STEP_PAY ** 2), renown: 4, steps: 2 });
  });

  it('scales with quality', () => {
    expect(gearPay(helmContract(), helm(Rarity.Uncommon, 1.2)).gold).toBe(240);
    expect(gearPay(helmContract(), helm(Rarity.Uncommon, 0.9)).gold).toBe(180);
  });
});

describe('handing in', () => {
  it('takes the piece you chose, and only that one', () => {
    const plain = helm(Rarity.Uncommon);
    const fine = helm(Rarity.Rare, 1.1);
    const g = guild(plain, fine);
    expect(turnIn(g, 'helm', fine.uid)).toEqual({ gold: Math.round(200 * 1.5 * 1.1), renown: 3 });
    expect(findItem(g.stash, fine.uid)).toBeFalsy();
    expect(findItem(g.stash, plain.uid)).toBeTruthy();
    expect(g.contracts).toHaveLength(0);
    expect(g.gold).toBe(330);
    expect(g.renown).toBe(3);
  });

  it('moves nothing without a qualifying choice', () => {
    const plain = helm(Rarity.Uncommon);
    const dull = helm(Rarity.Common);
    const g = guild(plain, dull);
    expect(turnIn(g, 'helm')).toBeNull();
    expect(turnIn(g, 'helm', dull.uid)).toBeNull();
    expect(g.stash.items).toHaveLength(2);
    expect(g.contracts).toHaveLength(1);
    expect(g.gold).toBe(0);
  });

  it('still pays deliveries their posted reward', () => {
    const stash = createContainer(0);
    addItem(stash, makeMaterial('iron', 3));
    const g: Guild = { stash, gold: 0, renown: 0, contracts: [{ id: 'd', kind: 'deliver', giver: 'Magda the Smith', materialId: 'iron', qty: 2, progress: 0, reward: { gold: 50, renown: 1 }, daysLeft: 2, accepted: true }] };
    expect(turnIn(g, 'd')).toEqual({ gold: 50, renown: 1 });
    expect(stash.items[0].qty).toBe(1);
  });

  it('marks inscribed, crafted and relic pieces as keepsakes, and still lists them', () => {
    const inscribed = helm(Rarity.Rare, 1, {});
    inscribed.property = 'last_flask';
    const crafted = helm(Rarity.Rare, 1, { crafted: true });
    const plain = helm(Rarity.Rare);
    expect(isKeepsake(inscribed)).toBe(true);
    expect(isKeepsake(crafted)).toBe(true);
    expect(isKeepsake(plain)).toBe(false);
    expect(gearCandidates(helmContract(), guild(inscribed, crafted, plain).stash)).toHaveLength(3);
  });
});

describe('category deliveries', () => {
  const metal = (): Contract => ({
    id: 'metal', kind: 'deliver', giver: 'Magda the Smith', category: 'metal', minRarity: Rarity.Uncommon, qty: 3, progress: 0,
    reward: { gold: 90, renown: 2 }, daysLeft: 3, accepted: true,
  });
  const stashOf = (...mats: [string, number][]) => {
    const stash = createContainer(0);
    for (const [id, n] of mats) addItem(stash, makeMaterial(id, n));
    return stash;
  };

  it('is new work: posted deliveries ask for a kind of material, not one material', () => {
    const rng = createRng(11);
    for (let i = 0; i < 60; i++) {
      const c = generateContract(rng, 4);
      if (c.kind !== 'deliver') continue;
      expect(c.category).toBeTruthy();
      expect(c.minRarity).toBeTruthy();
      expect(c.materialId).toBeUndefined();
      expect(contractTitle(c)).toMatch(/or better/);
    }
  });

  it('takes any material of the kind at the colour or better, only if you hold enough of one', () => {
    expect(isComplete(metal(), stashOf(['copper', 9]))).toBe(false); // Common, below the ask
    expect(isComplete(metal(), stashOf(['iron', 2], ['gold', 1]))).toBe(false); // not 3 of any one
    expect(deliverCandidates(metal(), stashOf(['iron', 3], ['gold', 4], ['timber', 9])).map((x) => x.materialId)).toEqual(['iron', 'gold']);
  });

  it('pays x1.5 and a renown for each colour above the ask', () => {
    expect(deliverPay(metal(), 'iron')).toEqual({ gold: 90, renown: 2, steps: 0 });
    expect(deliverPay(metal(), 'gold')).toEqual({ gold: 135, renown: 3, steps: 1 });
    expect(deliverPay(metal(), 'moonsilver')).toEqual({ gold: Math.round(90 * 2.25), renown: 4, steps: 2 });
  });

  it('hands in the material you chose, and only that', () => {
    const stash = stashOf(['iron', 5], ['gold', 3]);
    const g: Guild = { stash, contracts: [metal()], gold: 0, renown: 0 };
    expect(turnIn(g, 'metal', 'gold')).toEqual({ gold: 135, renown: 3 });
    expect(countOf(stash, 'material', 'gold')).toBe(0);
    expect(countOf(stash, 'material', 'iron')).toBe(5);
  });

  it('refuses a material that does not qualify', () => {
    const stash = stashOf(['iron', 5], ['copper', 5]);
    const g: Guild = { stash, contracts: [metal()], gold: 0, renown: 0 };
    expect(turnIn(g, 'metal', 'copper')).toBeNull();
    expect(turnIn(g, 'metal')).toBeNull();
    expect(g.contracts).toHaveLength(1);
  });

  it('reserves the material it would take by default, so selling the spare leaves it', () => {
    const stash = stashOf(['iron', 4], ['gold', 3]);
    const cs = [metal()];
    expect(reservedFor(cs, stash, 'iron')).toBe(3);
    expect(reservedFor(cs, stash, 'gold')).toBe(0);
    // Not met yet: it holds back the one you hold most of.
    expect(reservedFor(cs, stashOf(['iron', 1], ['gold', 2]), 'gold')).toBe(3);
  });

  it('keeps an old exact-material delivery working as written', () => {
    const old: Contract = { id: 'o', kind: 'deliver', giver: 'g', materialId: 'iron', qty: 2, progress: 0, reward: { gold: 40, renown: 1 }, daysLeft: 2, accepted: true };
    const stash = stashOf(['iron', 2], ['gold', 5]);
    expect(deliverCandidates(old, stash).map((x) => x.materialId)).toEqual(['iron']);
    expect(contractTitle(old)).toBe('Deliver 2 × Iron Ore');
    const g: Guild = { stash, contracts: [old], gold: 0, renown: 0 };
    expect(turnIn(g, 'o')).toEqual({ gold: 40, renown: 1 });
    expect(reservedFor([{ ...old }], stashOf(['iron', 9]), 'iron')).toBe(2);
  });
});
