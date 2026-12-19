import { describe, it, expect } from 'vitest';
import { createContainer, addItem, findItem } from '../state/inventory';
import { Contract, Guild, RARITY_STEP_PAY, gearCandidates, gearPay, isKeepsake, turnIn } from '../systems/contracts';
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
