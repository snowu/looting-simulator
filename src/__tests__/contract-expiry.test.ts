import { describe, it, expect } from 'vitest';
import { createRng } from '../core/rng';
import { newGame } from '../state/game-state';
import { addItem, createContainer } from '../state/inventory';
import { endRun, startRun } from '../systems/run';
import { Contract, recordKill, refreshContracts } from '../systems/contracts';
import { makeMaterial } from '../systems/items';

/**
 * The day turns as a delve ends, which is exactly when slay and delve
 * contracts get met. A met contract waits for you to turn it in; it used to
 * expire in the same breath it was finished.
 */

const slay = (daysLeft: number): Contract => ({
  id: 'slay_rats', kind: 'slay', giver: 'Old Fenwick', enemyId: 'rat', count: 1, progress: 0,
  reward: { gold: 100, renown: 2 }, daysLeft, accepted: true,
});

describe('a met contract', () => {
  it('survives the day a delve turns, even on its last day', () => {
    const s = newGame(createRng(1));
    s.contracts = [slay(1)];
    startRun(s);
    recordKill(s.contracts, 'rat');
    s.run!.stats.deepest = 2; // a real delve, so the day turns
    endRun(s, 'extracted');
    const c = s.contracts.find((k) => k.id === 'slay_rats');
    expect(c).toBeTruthy();
    expect(c!.daysLeft).toBe(1);
  });

  it('still expires when it was not met', () => {
    const kept = refreshContracts([slay(1)], createRng(2), 1);
    expect(kept.some((k) => k.id === 'slay_rats')).toBe(false);
  });

  it('does not age an unaccepted contract any differently', () => {
    const offer = { ...slay(1), accepted: false, progress: 1 };
    expect(refreshContracts([offer], createRng(3), 1).some((k) => k.id === 'slay_rats')).toBe(false);
  });

  it('keeps a delivery whose goods are already in the stash', () => {
    const deliver: Contract = {
      id: 'iron', kind: 'deliver', giver: 'Magda the Smith', materialId: 'iron', qty: 2, progress: 0,
      reward: { gold: 40, renown: 1 }, daysLeft: 1, accepted: true,
    };
    const stash = createContainer(0);
    expect(refreshContracts([deliver], createRng(4), 1, stash).some((k) => k.id === 'iron')).toBe(false);
    addItem(stash, makeMaterial('iron', 2));
    expect(refreshContracts([deliver], createRng(4), 1, stash).some((k) => k.id === 'iron')).toBe(true);
  });
});
