import { Rng } from '../core/rng';
import { Item, MaterialCategory, Rarity, RARITY_ORDER, rarityAtLeast, Slot } from '../types';
import { MATERIALS, material } from '../data/materials';
import { ITEM_BASES, findItemBase } from '../data/items';
import { ENEMIES, enemyDef } from '../data/enemies';
import { FINAL_DEPTH } from '../data/biomes';
import { Container, countOf, removeItem, removeOf } from '../state/inventory';
import { itemRarity, itemValue } from './items';

export type ContractKind = 'deliver' | 'gear' | 'slay' | 'delve';

export interface Contract {
  id: string;
  kind: ContractKind;
  giver: string;
  /**
   * Deliver: an exact material. Only on contracts posted before 2026-12-19;
   * newer ones ask for a `category` at a `minRarity` instead, and old ones
   * keep working as they were written.
   */
  materialId?: string;
  /** Deliver: any material of this kind, at `minRarity` or better. */
  category?: MaterialCategory;
  qty?: number;
  slot?: Slot;
  minRarity?: Rarity;
  enemyId?: string;
  count?: number;
  depth?: number;
  progress: number;
  reward: { gold: number; renown: number };
  daysLeft: number;
  accepted: boolean;
}

export const MAX_ACCEPTED = 3;
const BOARD_SIZE = 5;

const GIVERS = [
  'Magda the Smith',
  'Brother Aldous',
  'Old Fenwick',
  'Captain Rhoe',
  'Ysolde of the Academy',
  'The Tanner\'s Guild',
  'A hooded stranger',
];

const SLOT_NAMES: Record<Slot, string> = {
  weapon: 'weapon', offhand: 'shield', thrown: 'belt of shafts', head: 'helmet', body: 'body armour', hands: 'pair of gloves', ring: 'ring', amulet: 'amulet',
};

const CATEGORY_NAMES: Record<MaterialCategory, string> = {
  metal: 'metal', wood: 'wood', hide: 'hide', cloth: 'cloth', bone: 'bone', gem: 'gems', valuable: 'valuables',
};

export function contractTitle(c: Contract): string {
  switch (c.kind) {
    case 'deliver':
      return c.category
        ? `Deliver ${c.qty} ${c.minRarity} or better ${CATEGORY_NAMES[c.category]}`
        : `Deliver ${c.qty} × ${material(c.materialId!).name}`;
    case 'gear':
      return `Deliver ${/^[AEIOU]/.test(c.minRarity!) ? 'an' : 'a'} ${c.minRarity} or better ${SLOT_NAMES[c.slot!]}`;
    case 'slay':
      return `Slay ${c.count} × ${enemyDef(c.enemyId!).name}`;
    case 'delve':
      return `Reach depth ${c.depth}`;
  }
}

export function generateContract(rng: Rng, bestDepth: number): Contract {
  const depth = Math.max(1, bestDepth);
  const kind = rng.weighted<ContractKind>([
    ['deliver', 5],
    ['gear', 2],
    ['slay', 3],
    ['delve', depth < FINAL_DEPTH ? 1.5 : 0],
  ]);
  const base = { id: `c${rng.int(0, 1e9).toString(36)}`, kind, giver: rng.pick(GIVERS), progress: 0, accepted: false, daysLeft: rng.int(3, 6) };
  switch (kind) {
    case 'deliver': {
      const pool = MATERIALS.filter((m) => m.tier <= depth / 1.4 + 1.2);
      const mat = rng.pick(pool);
      const qty = Math.max(1, Math.round(rng.int(3, 10) / Math.max(1, mat.tier * 0.8)));
      return { ...base, category: mat.category, minRarity: mat.rarity, qty, reward: { gold: Math.round(mat.value * qty * rng.float(1.5, 2.1)), renown: 1 + Math.floor(mat.tier / 2) } };
    }
    case 'gear': {
      const slot = rng.pick(Array.from(new Set(ITEM_BASES.map((b) => b.slot))));
      const minRarity = rng.weighted<Rarity>([[Rarity.Uncommon, 5], [Rarity.Rare, depth >= 3 ? 3 : 0.5], [Rarity.Epic, depth >= 5 ? 1 : 0]]);
      return { ...base, slot, minRarity, reward: { gold: 60 + 90 * RARITY_ORDER[minRarity] * RARITY_ORDER[minRarity] + depth * 20, renown: 1 + RARITY_ORDER[minRarity] } };
    }
    case 'slay': {
      const pool = ENEMIES.filter((e) => e.weight > 0 && e.minDepth <= depth + 1);
      const e = rng.pick(pool);
      const count = rng.int(3, 7);
      return { ...base, enemyId: e.id, count, reward: { gold: Math.round((e.hp * 0.9 + 8) * count), renown: 2 } };
    }
    case 'delve': {
      const d = Math.min(FINAL_DEPTH, depth + 1);
      return { ...base, depth: d, daysLeft: rng.int(4, 7), reward: { gold: 80 * d, renown: 3 + d } };
    }
  }
}

/**
 * Daily tick: age contracts, drop expired ones, top the board back up.
 *
 * A contract you accepted and have already met does not age: it waits on the
 * board until you turn it in. The day turns as a delve ends, which is exactly
 * when slay and delve contracts get met, so until 2026-12-19 one with a day
 * left expired in the same breath it was finished, before you reached the
 * guild. `stash` decides whether a deliver or gear contract is met; without
 * one only kills and depth count.
 */
export function refreshContracts(list: Contract[], rng: Rng, bestDepth: number, stash?: Container): Contract[] {
  const held = stash ?? { capacity: 0, items: [] };
  const met = (c: Contract) => c.accepted && isComplete(c, held);
  const kept = list.map((c) => (met(c) ? c : { ...c, daysLeft: c.daysLeft - 1 })).filter((c) => c.daysLeft > 0);
  while (kept.length < BOARD_SIZE) kept.push(generateContract(rng, bestDepth));
  return kept;
}

/** Items in the stash that could satisfy a gear contract. */
export function gearCandidates(c: Contract, stash: Container): Item[] {
  if (c.kind !== 'gear') return [];
  return stash.items.filter(
    (it) =>
      it.kind === 'equipment' &&
      it.identified !== false &&
      findItemBase(it.ref)?.slot === c.slot &&
      rarityAtLeast(itemRarity(it), c.minRarity!),
  ).sort((a, b) => itemValue(a) - itemValue(b));
}

/**
 * Gear contracts pay for what you hand in, not only for meeting the ask: each
 * colour above the asked rarity multiplies the gold by this, and adds a renown.
 * At 1.5 an item two colours above the ask pays about what the market would
 * give for it, so the guild rewards a good piece without becoming the best
 * shop in town for great ones.
 */
export const RARITY_STEP_PAY = 1.5;

/** What a gear contract pays for this item: colour above the ask, times its quality. */
export function gearPay(c: Contract, item: Item): { gold: number; renown: number; steps: number } {
  const steps = Math.max(0, RARITY_ORDER[itemRarity(item)] - RARITY_ORDER[c.minRarity ?? Rarity.Common]);
  return {
    gold: Math.round(c.reward.gold * Math.pow(RARITY_STEP_PAY, steps) * (item.quality ?? 1)),
    renown: c.reward.renown + steps,
    steps,
  };
}

/**
 * The materials that could fill a delivery: for a category contract, every
 * material of that kind at the asked colour or better that you hold enough of;
 * for an old exact-material contract, that material alone. Cheapest first.
 */
export function deliverCandidates(c: Contract, stash: Container): { materialId: string; owned: number }[] {
  if (c.kind !== 'deliver') return [];
  const fits = c.category
    ? MATERIALS.filter((m) => m.category === c.category && rarityAtLeast(m.rarity, c.minRarity ?? Rarity.Common))
    : [material(c.materialId!)];
  return fits
    .map((m) => ({ materialId: m.id, owned: countOf(stash, 'material', m.id) }))
    .filter((x) => x.owned >= c.qty!)
    .sort((a, b) => material(a.materialId).value - material(b.materialId).value);
}

/**
 * What a delivery pays in this material: the posted reward, times
 * `RARITY_STEP_PAY` and plus a renown for each colour above the ask. Materials
 * are worth about three times as much a colour up, so one colour above pays
 * about what the market would and two pay less: the guild is for the colour
 * it asked for, or one better when that is what you have.
 */
export function deliverPay(c: Contract, materialId: string): { gold: number; renown: number; steps: number } {
  const steps = c.category ? Math.max(0, RARITY_ORDER[material(materialId).rarity] - RARITY_ORDER[c.minRarity ?? Rarity.Common]) : 0;
  return { gold: Math.round(c.reward.gold * Math.pow(RARITY_STEP_PAY, steps)), renown: c.reward.renown + steps, steps };
}

/**
 * How many of this material accepted deliveries are counting on, so selling
 * the spare never sells a contract out from under you. A category contract
 * reserves the material it would take by default: the cheapest you hold
 * enough of, or, short of that, the one you hold most of.
 */
export function reservedFor(contracts: Contract[], stash: Container, materialId: string): number {
  let n = 0;
  for (const c of contracts) {
    if (!c.accepted || c.kind !== 'deliver') continue;
    if (!c.category) {
      if (c.materialId === materialId) n += c.qty ?? 0;
      continue;
    }
    if (defaultDelivery(c, stash) === materialId) n += c.qty ?? 0;
  }
  return n;
}

function defaultDelivery(c: Contract, stash: Container): string | undefined {
  const ready = deliverCandidates(c, stash)[0];
  if (ready) return ready.materialId;
  let best: { id: string; owned: number } | undefined;
  for (const m of MATERIALS) {
    if (m.category !== c.category || !rarityAtLeast(m.rarity, c.minRarity ?? Rarity.Common)) continue;
    const owned = countOf(stash, 'material', m.id);
    if (owned > 0 && (!best || owned > best.owned)) best = { id: m.id, owned };
  }
  return best?.id;
}

/**
 * Something you probably meant to keep: inscribed at the forge, crafted, or a
 * bespoke relic. The guild still takes it, but the board says so first.
 */
export function isKeepsake(item: Item): boolean {
  return !!item.property || !!item.crafted || !!item.uniqueId;
}

/** The parts of the save a turn-in touches. */
export interface Guild {
  stash: Container;
  contracts: Contract[];
  gold: number;
  renown: number;
}

/**
 * Hand a met contract in. A gear contract takes the item you chose (`pick` is
 * its uid) and pays with `gearPay`; a delivery takes the material you chose
 * (`pick` is its id; an old exact-material contract needs none) and pays with
 * `deliverPay`; slay and delve pay their posted reward. Returns what was paid,
 * or null when the contract is not met or the choice does not qualify, in
 * which case nothing moves.
 */
export function turnIn(g: Guild, id: string, pick?: string): { gold: number; renown: number } | null {
  const c = g.contracts.find((x) => x.id === id);
  if (!c || !c.accepted || !isComplete(c, g.stash)) return null;
  let pay = c.reward;
  if (c.kind === 'gear') {
    const item = gearCandidates(c, g.stash).find((it) => it.uid === pick);
    if (!item) return null;
    pay = gearPay(c, item);
    removeItem(g.stash, item.uid);
  }
  if (c.kind === 'deliver') {
    const mat = deliverCandidates(c, g.stash).find((x) => x.materialId === (pick ?? c.materialId));
    if (!mat) return null;
    pay = deliverPay(c, mat.materialId);
    removeOf(g.stash, 'material', mat.materialId, c.qty!);
  }
  g.gold += pay.gold;
  g.renown += pay.renown;
  g.contracts = g.contracts.filter((x) => x !== c);
  return { gold: pay.gold, renown: pay.renown };
}

export function isComplete(c: Contract, stash: Container): boolean {
  switch (c.kind) {
    case 'deliver':
      return deliverCandidates(c, stash).length > 0;
    case 'gear':
      return gearCandidates(c, stash).length > 0;
    case 'slay':
      return c.progress >= c.count!;
    case 'delve':
      return c.progress >= c.depth!;
  }
}

export function recordKill(list: Contract[], enemyId: string): void {
  for (const c of list) if (c.accepted && c.kind === 'slay' && c.enemyId === enemyId) c.progress = Math.min(c.count!, c.progress + 1);
}

export function recordDepth(list: Contract[], depth: number): void {
  for (const c of list) if (c.accepted && c.kind === 'delve') c.progress = Math.max(c.progress, depth);
}
