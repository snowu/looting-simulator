import { ConduitProfile, DamageType, DEFAULT_CRIT_MULT, ELEMENTS, EquipSlot, EQUIP_SLOTS, Item, Stats, SwingProfile, ThrownProfile, WeaponClass, addStats, emptyStats, slotOf } from '../types';
import { findProperty } from '../data/properties';
import type { ConduitSpellDef } from '../data/conduit-spells';
import { FIST_ATTACK, FIST_SWING, itemBase } from '../data/items';
import { DifficultyId, difficultyOf } from '../data/difficulty';
import { isTwoHanded, itemStats, thrownCapacity, thrownProfile, uniqueOf } from './items';
import { MetaLevels, metaLevel } from './meta';
import { clamp } from '../core/math';

export type Equipment = Record<EquipSlot, Item | null>;

export function emptyEquipment(): Equipment {
  const e = {} as Equipment;
  for (const s of EQUIP_SLOTS) e[s] = null;
  return e;
}

/**
 * What the bespoke legendaries you are wearing add up to.
 *
 * Resolved once here rather than read item by item at the point of use, so the
 * world sim asks one cheap question per swing instead of walking eight slots.
 * Every field is stated as a neutral value (1 for a multiplier, 0 for a bonus)
 * so the systems downstream can apply it unconditionally.
 */
export interface UniqueTraits {
  /** Damage added per parry stack, and how many stacks can be held. */
  parryFeed: number;
  parryFeedMax: number;
  /** Fraction of a parried melee blow dealt back at the attacker. */
  parryReflect: number;
  /** Damage multiplier against the undead. */
  undeadBane: number;
  /** Extra world units of carried light. */
  light: number;
  /** Multiplier on every source of healing. */
  healing: number;
  /** Extra tiles of floor read for traps. */
  trapSense: number;
  /** Multiplier on stamina regeneration. */
  staminaRegen: number;
  /** Tiles of sight the floor loses on you. */
  unseen: number;
  /**
   * The Big Toe: the chance a kill leaves a second morsel. The toe knows where
   * the meat is.
   */
  butcher: number;
  /**
   * The Prize Bull's Horn: Attack added per consecutive blow landed without
   * being hit, and the ceiling on it. A charge weapon for a charging animal.
   */
  charge: number;
  chargeMax: number;
  /**
   * The Impresario's Cane: a multiplier on everything you do — swing, recovery,
   * step and flask. Under 1 means faster, because these are durations.
   */
  haste: number;
  /** Inscribed build properties in effect. See `src/data/properties.ts`. */
  riposte: boolean;
  execution: boolean;
  kindling: boolean;
  bulwark: boolean;
  retrieval: boolean;
  lastFlask: boolean;
  countercharm: boolean;
  requiem: boolean;
  /**
   * Dr. Mantis Toboggan's Rod: the share of max health a missing charge
   * costs instead, when a cast finds the conduit short. 0 means no relic.
   */
  bloodCast: number;
  /** The Rat Hat: rats leave you be until you hurt one. */
  ratFriend: boolean;
}

export function emptyTraits(): UniqueTraits {
  return {
    parryFeed: 0,
    parryFeedMax: 0,
    parryReflect: 0,
    undeadBane: 1,
    light: 0,
    healing: 1,
    trapSense: 0,
    staminaRegen: 1,
    unseen: 0,
    butcher: 0,
    charge: 0,
    chargeMax: 0,
    haste: 1,
    riposte: false,
    execution: false,
    kindling: false,
    bulwark: false,
    retrieval: false,
    lastFlask: false,
    countercharm: false,
    requiem: false,
    bloodCast: 0,
    ratFriend: false,
  };
}

/**
 * An inscribed property counts only on identified gear worn in a slot it was
 * made for; `inscribe` enforces the slot, and this rechecks it so a save edited
 * by hand cannot put Riposte on a helmet.
 */
function applyProperty(t: UniqueTraits, item: Item | null | undefined, slot: EquipSlot): void {
  const def = findProperty(item?.property);
  if (!def || !item || item.identified === false || !def.slots.includes(slotOf(slot))) return;
  switch (def.id) {
    case 'riposte': t.riposte = true; break;
    case 'execution': t.execution = true; break;
    case 'kindling': t.kindling = true; break;
    case 'bulwark': t.bulwark = true; break;
    case 'retrieval': t.retrieval = true; break;
    case 'last_flask': t.lastFlask = true; break;
    case 'countercharm': t.countercharm = true; break;
    case 'requiem': t.requiem = true; break;
  }
}

/** How many parry stacks a blade that feeds on them can hold. */
const PARRY_FEED_STACKS = 3;

/** How far a charge can build before it stops paying. */
export const CHARGE_STACKS = 6;

function traitsOf(eq: Equipment, twoHanded = false): UniqueTraits {
  const t = emptyTraits();
  for (const slot of EQUIP_SLOTS) {
    if (twoHanded && slot === 'offhand') continue;
    applyProperty(t, eq[slot], slot);
    const u = uniqueOf(eq[slot]);
    // An unidentified unique is a lump of metal like any other: you do not get
    // the effect until you know what you are holding.
    if (!u || eq[slot]?.identified === false) continue;
    switch (u.effect) {
      case 'parry_feed':
        t.parryFeed = u.power;
        t.parryFeedMax = PARRY_FEED_STACKS;
        break;
      case 'parry_reflect':
        t.parryReflect = u.power;
        break;
      case 'undead_bane':
        t.undeadBane *= u.power;
        break;
      case 'lantern':
        t.light += u.power;
        break;
      case 'half_healing':
        t.healing *= u.power;
        break;
      case 'trap_sense':
        t.trapSense += u.power;
        break;
      case 'swift_stamina':
        t.staminaRegen *= u.power;
        break;
      case 'unseen':
        t.unseen += u.power;
        break;
      case 'butcher':
        t.butcher += u.power;
        break;
      case 'charge':
        t.charge = u.power;
        t.chargeMax = CHARGE_STACKS;
        break;
      case 'haste':
        t.haste *= u.power;
        break;
      case 'blood_cast':
        t.bloodCast = Math.max(t.bloodCast, u.power);
        break;
      case 'rat_friend':
        t.ratFriend = true;
        break;
      // never_dulls is a property of the item, handled in maxDurability.
      case 'never_dulls':
        break;
    }
  }
  return t;
}

export interface PlayerDerived {
  stats: Stats;
  maxHp: number;
  maxStamina: number;
  attack: number;
  damageType: DamageType;
  weaponClass: WeaponClass | null;
  swing: SwingProfile;
  /** Fraction of damage absorbed when blocking. */
  block: number;
  hasShield: boolean;
  /** Both hands are on the weapon, so the offhand contributes nothing. */
  twoHanded: boolean;
  /** Set when the equipped weapon is thrown rather than swung. */
  thrown: ThrownProfile | null;
  /** A full stock for that thrown weapon, or 0 when nothing is belted. */
  thrownCapacity: number;
  /**
   * What a throw hits for, before {@link ThrownProfile.power}. Read off the
   * belted shafts alone — your sword never makes your knives hit harder, and a
   * good set of knives never makes your sword hit harder.
   */
  thrownAttack: number;
  /** The shafts' own damage type, which need not match the weapon's. */
  thrownDamageType: DamageType;
  /**
   * The belt's own elemental damage and Life Leech, from its affixes and its
   * metal. Like its Attack it rides the throw alone: a Blazing belt sets
   * javelins alight and leaves your sword as it was. Optional so that a
   * hand-built PlayerDerived (tests, the harness) needs no belt.
   */
  thrownBonus?: Partial<Stats>;
  /** The conduit you hold: in your offhand, or the Stave in both hands. */
  conduit: ConduitProfile | null;
  /** Which hand holds it. A Stave is the weapon; a Wand or Rod is the offhand. */
  conduitHand: 'offhand' | 'weapon' | null;
  /**
   * What a spell is scored on before its own multiplier: the conduit's Attack,
   * read off it alone like a belt's. It never reaches your melee Attack.
   */
  conduitPower: number;
  find: number;
  traits: UniqueTraits;
}

export const BASE_HP = 70;

export const BASE_STAMINA = 100;
/**
 * Loot find per level of Treasure Sense. Raised from 12 with the balance pass:
 * find multiplies drop *chances*, and those were cut by more than half, so
 * +36% of a much smaller number measured as very close to nothing. Scarcer
 * loot should make finding more of it matter more, not less.
 */
const FIND_PER_TREASURE_SENSE = 20;

/** The stats a belt lends its own throws, besides Attack. */
const BELT_STATS = [...ELEMENTS, 'leech'] as const;

function beltBonus(s: Stats): Partial<Stats> | undefined {
  const out: Partial<Stats> = {};
  for (const k of BELT_STATS) if (s[k]) out[k] = s[k];
  return Object.keys(out).length ? out : undefined;
}

/**
 * You, as a thrown shaft scores you.
 *
 * Attack and damage type come off the belt; everything else — Crit, leech,
 * elemental damage — is still the player, because those are things about you
 * rather than about the weapon. The belt's own elements and leech (its affixes
 * and its metal) are added on top, for this throw only. One helper rather than two copies: the world
 * snapshots this at throw time and the balance harness reads it directly, and a
 * throw measured differently from the throw that happens is worse than not
 * measuring it.
 */
export function thrownView(d: PlayerDerived): PlayerDerived {
  const stats = { ...d.stats };
  for (const [k, v] of Object.entries(d.thrownBonus ?? {}) as [keyof Stats, number][]) stats[k] += v;
  return { ...d, stats, attack: d.thrownAttack, damageType: d.thrownDamageType };
}

/**
 * You, as a spell scores you. The conduit's Power goes in as the spell's
 * own element, and only your matching elemental stat rides along: fire gear
 * makes an Ember Bolt hit harder and a Rime Lance not at all. With no
 * physical Attack the whole hit is elemental, which `playerHitsEnemy`
 * already mitigates at half armour. Crits use the plain multiplier — a
 * dagger in the other hand does not make the spell a dagger. Shared with the
 * balance tables for the same reason as `thrownView`.
 */
export function spellView(d: PlayerDerived, spell: ConduitSpellDef): PlayerDerived {
  const stats = { ...d.stats };
  for (const el of ELEMENTS) if (el !== spell.element) stats[el] = 0;
  stats[spell.element] = (stats[spell.element] ?? 0) + d.conduitPower * spell.power;
  return {
    ...d, stats, attack: 0, damageType: spell.element,
    traits: { ...d.traits },
    swing: { ...d.swing, critMult: undefined },
  };
}

/** How fast you swing: your Speed and the Cane's haste, never under half pace. */
function speedFactor(speed: number, haste: number): number {
  return Math.max(0.5, (1 + speed / 100) / haste);
}

/**
 * Change Speed after the fact (a curse), and the swing with it. Speed is spent
 * inside `derivePlayer`, so writing `stats.speed` alone would leave the swing
 * at its old pace.
 */
export function addSpeed(d: PlayerDerived, delta: number): void {
  const was = speedFactor(d.stats.speed, d.traits.haste);
  d.stats.speed += delta;
  const slower = was / speedFactor(d.stats.speed, d.traits.haste);
  d.swing = { ...d.swing, windup: d.swing.windup * slower, recovery: d.swing.recovery * slower };
}

/**
 * Scale everything you hit with, for a boon that says "damage" rather than
 * "Attack": the weapon, the belt, the conduit, and the elements riding on
 * each. A spell's own element is its conduit's Power, so it is scaled once.
 */
export function scaleDamage(d: PlayerDerived, mult: number): void {
  const scale = (n: number): number => (n > 0 ? Math.max(1, Math.round(n * mult)) : n);
  d.attack = scale(d.attack);
  d.thrownAttack = scale(d.thrownAttack);
  d.conduitPower = scale(d.conduitPower);
  for (const el of ELEMENTS) d.stats[el] = scale(d.stats[el]);
  if (d.thrownBonus) {
    d.thrownBonus = { ...d.thrownBonus };
    for (const el of ELEMENTS) if (d.thrownBonus[el]) d.thrownBonus[el] = scale(d.thrownBonus[el]);
  }
}

export function derivePlayer(eq: Equipment, meta: MetaLevels, difficulty?: DifficultyId): PlayerDerived {
  // A two-hander keeps the offhand empty. `equipFrom` enforces that on the way
  // in, but it is not the only way an Equipment record gets built — the balance
  // harness and the boss arena assign the fields directly — so the rule is
  // applied here as well. Without it those two would quietly measure a maul
  // *and* a tower shield, and every number they print would be a build the game
  // cannot produce.
  const twoHanded = isTwoHanded(eq.weapon);
  const stats = emptyStats();
  for (const slot of EQUIP_SLOTS) {
    if (twoHanded && slot === 'offhand') continue;
    // The belt of shafts is ammunition, not gear. Its Attack is what a throw
    // is worth and is read separately below; letting it into `stats` would
    // make it a ninth gear slot and hand every build free Attack for wearing
    // three knives it never has to throw.
    if (slot === 'thrown') continue;
    const it = eq[slot];
    if (!it) continue;
    const s = itemStats(it);
    // A conduit's Attack is its spell Power, scored separately below, for the
    // same reason a belt's is: in `stats` it would make every wand a sword.
    if (slot === 'offhand' && itemBase(it.ref).conduit) addStats(stats, { ...s, attack: 0 });
    else addStats(stats, s);
  }
  const weapon = eq.weapon ? itemBase(eq.weapon.ref) : null;
  const traits = traitsOf(eq, twoHanded);
  // The Cane folds straight into the speed factor rather than being a second
  // multiplier hung off the swing: one number decides how fast you are, and
  // everything that reads it — the sim, the harness, the tooltip — agrees.
  const pace = speedFactor(stats.speed, traits.haste);
  const baseSwing = weapon?.swing ?? FIST_SWING;
  const offhandConduit = !twoHanded && eq.offhand && itemBase(eq.offhand.ref).conduit ? eq.offhand : null;
  // A Stave is a weapon and a conduit at once. Its Attack stays a melee
  // Attack in `stats`; the spells see `conduit.power` of it on top.
  const conduitItem = offhandConduit ?? (eq.weapon && weapon?.conduit ? eq.weapon : null);
  const conduit = conduitItem ? itemBase(conduitItem.ref).conduit ?? null : null;
  // An offhand conduit is no guard at all: it absorbs nothing, so its bearer
  // parries on a tighter window or takes the blow whole. (The Stave keeps its
  // two-hander's 20%: it is a weapon first.)
  const hasShield = !twoHanded && !!eq.offhand && !offhandConduit;
  // Difficulty pads the health bar on Normal; Hard multiplies by exactly 1, so
  // the old number survives the round trip unchanged.
  const diff = difficultyOf(difficulty);
  const maxHp = Math.max(10, Math.round((BASE_HP + stats.health + 12 * metaLevel(meta, 'toughness')) * diff.playerHp));
  return {
    stats,
    maxHp,
    maxStamina: Math.max(30, BASE_STAMINA + stats.stamina + 15 * metaLevel(meta, 'endurance')),
    attack: weapon ? Math.max(1, stats.attack) : FIST_ATTACK + stats.attack,
    damageType: weapon?.damageType ?? 'blunt',
    weaponClass: weapon?.weaponClass ?? null,
    swing: {
      windup: baseSwing.windup / pace,
      recovery: baseSwing.recovery / pace,
      staminaCost: baseSwing.staminaCost,
      reach: baseSwing.reach,
      cleave: baseSwing.cleave,
      stagger: baseSwing.stagger,
      chips: baseSwing.chips,
      critMult: baseSwing.critMult ?? DEFAULT_CRIT_MULT,
    },
    // Parrying with a weapon still takes the edge off; shields do the real work.
    // Clamped at zero: a relic that spends Block can drive the stat negative,
    // and a negative absorption would turn raising your guard into taking more.
    // Normal adds its bonus before the shield cap, so it can never lift a guard past 90%.
    // An offhand conduit guards nothing at all — parry only — so it reads 0
    // even on Normal: the display and the sim agree there is no guard to break.
    block: offhandConduit ? 0 : clamp((hasShield ? stats.block / 100 : twoHanded ? 0.2 : weapon ? 0.3 : 0.12) + diff.blockBonus, 0, 0.9),
    hasShield,
    twoHanded,
    thrown: thrownProfile(eq.thrown),
    thrownCapacity: thrownCapacity(eq.thrown),
    thrownAttack: eq.thrown ? Math.max(1, itemStats(eq.thrown).attack) : 0,
    thrownBonus: eq.thrown ? beltBonus(itemStats(eq.thrown)) : undefined,
    thrownDamageType: (eq.thrown ? itemBase(eq.thrown.ref).damageType : undefined) ?? 'pierce',
    conduit,
    conduitHand: offhandConduit ? 'offhand' : conduitItem ? 'weapon' : null,
    conduitPower: conduitItem ? Math.max(1, Math.round(itemStats(conduitItem).attack * (conduit?.power ?? 1))) : 0,
    find: stats.find + FIND_PER_TREASURE_SENSE * metaLevel(meta, 'treasure_sense'),
    traits,
  };
}
