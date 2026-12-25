/**
 * The live dungeon: one delve's player, monsters, projectiles and events.
 *
 * `World` is the public face (what main.ts, the UI, the bot and the tests
 * call) and the orchestration: the tick (`update`), movement and floor
 * changes, input, and the few services everything uses (`emit`, `msg`,
 * `sfx`, `hurt`). The rules live beside it as plain functions that take the
 * world first:
 *
 *   combat.ts       your blows, monster guards and shields, parries, damage
 *                   you take, a monster falling
 *   enemy-ai.ts     monster behaviour, pathing, the wind-up cycle, lurkers,
 *                   raisers, thieves, noise
 *   boss.ts         the Ashen King, his throne, seals, pitch, the Shadow Step
 *   projectiles.ts  bolts in flight and reflected blows
 *   spells.ts       conduit spells, rites, hexes
 *   sigils.ts       what each sigil does when it lands
 *   thrown.ts       thrown belts and Retrieval
 *   hazards.ts      oil, water, ice, spores, vents, burn and chill
 *   traps.ts        spotting, springing and disarming traps
 *   shrines.ts      shrines, trials, the town portal
 *   loot.ts         drops, chests, mimics, props
 *   inventory.ts    taking, dropping, using items, quick slots
 *   vitals.ts       healing and wear
 *   features.ts     a floor's lieutenant, rite carving and hunter mark
 *
 * Members of World without `private` are reachable from those modules. Treat
 * any the UI does not already use as internal to src/world/. A rule belongs
 * in its module, not on World; World keeps a one-line delegate only where
 * outside code calls it.
 */
import { recordDamageDealt } from '../systems/bestiary';
import { Rng, createRng, hashString } from '../core/rng';
import { gold } from '../core/format';
import { Dir, DIR_NAMES, DX, DY, turnAround, turnLeft, turnRight } from '../core/dir';
import { DamageType, Element, Item, SwingProfile } from '../types';
import { GameState, RunState } from '../state/game-state';
import { freeSlots } from '../state/inventory';
import { quirkDef, quirkTimeScale } from '../data/quirks';
import { applyQuirk } from '../systems/quirks';
import { burningAt, placeSurfaces, surfaceKindAt } from '../systems/surfaces';
import { FORK_DEPTH, ROADS, ROAD_DEPTHS } from '../data/routes';
import { placeShade } from '../systems/grave';
import { LIGHTLESS_LIGHT, SEAL_FIND, sealDifficulty, sealFloorMods } from '../data/seals';
import {
  lawFor,
} from '../data/laws';
import {
  HUNTER_SIGHT,
  KINGSBANE_DAMAGE,
  OATHS,
  PILGRIM_PRAYERS,
  SILENCE_SIGHT,
  UNBROKEN_DEPTH,
} from '../data/oaths';
import { runOath } from '../systems/oaths';
import {
  EnemyState,
  Floor,
  FLOOR,
  Pickup,
  Prop,
  ShrineKind,
  blocksMove,
  blocksSight,
  doorAt,
  enemyAt,
  lurkerAt,
  crackAt,
  generateFloor,
  isBossDoor,
  isVessel,
  shrineKind,
  VESSELS,
  propAt,
  secretAt,
  shrinePityFor,
  stairsAt,
  stairsFront,
  Trap,
  TrapKind,
  trapAt,
} from '../systems/dungeon';
import { findConsumable, itemBase, viewmodelFor } from '../data/items';
import { biomeForFloor, FINAL_DEPTH } from '../data/biomes';
import { PlayerDerived, addSpeed, derivePlayer, scaleDamage, spellView, thrownView } from '../systems/player';
import { DifficultyId, DifficultyDef, difficultyOf } from '../data/difficulty';
import { staminaPower } from '../systems/combat';
import { itemName } from '../systems/items';
import { recordDepth } from '../systems/contracts';
import { lightRadius, metaLevel } from '../systems/meta';
import { Rarity } from '../types';
import type { SfxName } from '../audio/sfx';
import { SigilId, findSigil, sigil } from '../data/spells';
import { ConduitSpellDef, conduitSpell } from '../data/conduit-spells';
import { RITES, RiteDef, findRite } from '../data/rites';
import { RiteGrade, TracePoint, recogniseRite } from '../systems/rite-draw';
import { loadedSpells } from '../systems/conduits';
import { CHEW_SECONDS, FLASK_POTENCY, MORSEL_ROT_SECONDS, SIP_BUFFER_SECONDS, SIP_SECONDS, flaskMax } from '../systems/healing';
import { draught } from '../systems/infusion';
import { addStats } from '../types';
import { clamp, manhattan } from '../core/math';
import { TALLYMAN_ID, enemyDef } from '../data/enemies';
import * as Tallyman from './tallyman';
import * as Travel from './travel';
import { CAMPFIRE_HEAL } from '../systems/layouts';
import * as Projectiles from './projectiles';
import * as Hazards from './hazards';
import * as Boss from './boss';
import * as Spells from './spells';
import * as Sigils from './sigils';
import * as Thrown from './thrown';
import * as Combat from './combat';
import * as EnemyAi from './enemy-ai';
import * as Features from './features';
import * as Loot from './loot';
import * as Shrines from './shrines';
import * as Traps from './traps';
import * as Vitals from './vitals';
import * as Inventory from './inventory';

// ---------------------------------------------------------------------------
// Events the world emits for the renderer / UI / audio to react to.
// ---------------------------------------------------------------------------

export type WorldEvent =
  | { type: 'msg'; text: string; color?: string }
  | { type: 'sfx'; name: SfxName; x?: number; y?: number }
  | { type: 'hurt'; amount: number; blocked: boolean }
  | { type: 'float'; x: number; y: number; text: string; color: string }
  | { type: 'shake'; amount: number }
  | { type: 'rite'; rite: string; grade: RiteGrade; points: TracePoint[] }
  | { type: 'sigil'; r: number; g: number; b: number; strength: number }
  | { type: 'loot'; pickupId: string }
  | { type: 'floor' }
  | { type: 'end'; outcome: 'dead' | 'extracted' }
  | { type: 'secret'; x: number; y: number }
  | { type: 'crack'; id: string; hits: number }
  | { type: 'fork' }
  | { type: 'trap'; id: string; x: number; y: number; kind: Trap['kind'] }
  | { type: 'town' };

export interface Projectile {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  speed: number;
  damage: number;
  type: DamageType;
  sprite: string;
  light?: string;
  tileX: number;
  tileY: number;
  source: string;
  /** Enemy id behind the shot, so a death can be filed in the codex. */
  sourceId?: string;
  /** Parried back at them: now it hits monsters instead of passing through. */
  reflected?: boolean;
  /**
   * Flying back to you, not at anything. Hits nothing, is stopped by nothing,
   * and is collected the moment it reaches your tile.
   */
  returning?: boolean;
  /** Recoverable player throw. Its combat snapshot prevents gear swaps changing a shot in flight. */
  thrownBase?: string;
  /** Monsters a Retrieval shaft has already cut on its way home. */
  hitIds?: string[];
  thrownRange?: number;
  traveled?: number;
  player?: PlayerDerived;
  weaponUid?: string;
  /** A battle spell from your conduit: it flies like a throw and lands nowhere. */
  spell?: string;
}

/**
 * A hitscan spell's mark, drawn where it struck and gone in a moment: Smite's
 * streak of light, Hex's puff of violet smoke (also when a hex wears off).
 * `miss` is the same mark at the end of the line when nothing was there.
 * Never saved; the renderer reads them and the world ages them out.
 */
export interface SpellFx {
  id: number;
  /** A spell's mark, or a surface's: a spore cloud, a burst of fire. */
  kind: 'smite' | 'poof' | 'spores' | 'blast' | 'meteor' | 'frost';
  x: number;
  y: number;
  /** Seconds since it appeared. */
  t: number;
  miss?: boolean;
  /** A rolled Meteor hit waiting for its falling star to land; never saved. */
  meteor?: { target: EnemyState; damage: number; crit: boolean };
  weak?: boolean;
}


type Move = 'forward' | 'back' | 'left' | 'right';
export type Action = Move | 'turnLeft' | 'turnRight';

export interface PlayerAnim {
  fromX: number;
  fromY: number;
  moveT: number;
  moveDur: number;
  yaw: number;
  yawFrom: number;
  yawTo: number;
  turnT: number;
  attack: 'idle' | 'windup' | 'recover';
  attackT: number;
  attackDur: number;
  attackPower: number;
  attackThrow: boolean;
  /**
   * A retrieval in progress: the base being called back, how many shafts are
   * still out across the run (re-anchored whenever shafts are picked up on
   * foot, so it never counts what is already back in hand), and the seconds
   * until the next one leaves the floor. Zero left holds the receiving pose
   * until the final return arrives or the player cancels. Null when idle. Shafts already
   * flying home are not counted here — they land on their own even if the
   * call stops — but `thrownCounts` reports them alongside this.
   */
  retrieving: { base: string; left: number; t: number } | null;
  attackRecovery: number;
  attackBase: string | null;
  /** The battle spell this wind-up releases, if it is a cast rather than a swing or throw. */
  attackSpell: string | null;
  /** Weave: a landed spell's element riding on your next blow, and for how long. */
  weave: { t: number; element: Element; amount: number } | null;
  attackWeaponUid: string | null;
  attackSnapshot: PlayerDerived | null;
  blockRaise: number;
  /** Seconds the guard has been up, or Infinity while it is down. */
  blockT: number;
  /** Whether this particular raise got a parry window (it was off cooldown). */
  parryArmed: boolean;
  /** Time until another parry window can open, so mashing block isn't a parry. */
  parryCd: number;
  /** Brief window in which one more incoming projectile can be parried. */
  rangedParryT: number;
  /** Brief immunity after a melee parry, covering near-simultaneous attacks. */
  parryInvulnT: number;
  /** Seconds of shield-bash stun: no moving, swinging or guarding. */
  stunT: number;
  /** The step under way is a dodge: blows and bolts miss until it lands. */
  dodging: boolean;
  /** Seconds until you can dodge again. */
  dodgeCd: number;
  steps: number;
  /** Parries banked by a blade that feeds on them. Never saved: a fight's state. */
  parryStacks: number;
  /** The Horn's charge: consecutive blows landed without one landing on you. */
  chargeStacks: number;
  sinceStamina: number;
  /** Throttles the winded cue so a held attack button can't spam it. */
  windedCd: number;
  recall: number | null;
  cast: { id: SigilId; t: number } | null;
  snuffT: number;
  unseenT: number;
  /** Riposte: seconds left in which the next swing is free and harder, and whether the swing in flight is one. */
  riposteT: number;
  riposteSwing: boolean;
  /** Bulwark: seconds left in which the next landed strike is charged. */
  bulwarkT: number;
  ward: { x: number; y: number; t: number } | null;
  transition: { t: number; dir: 'down' | 'up'; done: boolean } | null;
  sip: number | null;
  chew: { id: string; left: number; delivered: number; total: number } | null;
  /** The infused flask's on-sip effect, waiting to be spent. One at a time. */
  draught: { kind: 'iron' | 'marrow' | 'kindled'; t: number; total: number } | null;
}

const STEP_TIME = 0.24;
const TURN_TIME = 0.17;
/**
 * Dodge: one tile, fast, the way you are pushing (forward if you are not).
 * Nothing that swings or flies touches you on the way. Into a monster, it
 * carries you past it to the tile behind and turns you round to face its
 * back, for more breath. The cooldown is what keeps it a choice: a step back,
 * a block and a parry all cost less, and only the parry opens the thing up.
 */
export const DODGE_TIME = 0.16;
export const DODGE_THROUGH_TIME = 0.24;
export const DODGE_STAMINA = 20;
export const DODGE_THROUGH_STAMINA = 35;
export const DODGE_COOLDOWN = 1.2;
/** A press this long before it can happen (mid-step, or cooling down) still counts. */
export const DODGE_BUFFER = 0.25;
/** Pause between repeated turns while a turn is held, so you can stop where you want. */
const TURN_REPEAT = 0.16;
/**
 * Stamina. Deliberately slower than it was, and slower to start coming back.
 *
 * At 34/s with half a second of grace, the bar refilled faster than a fight
 * could empty it, so nothing in the game was ever limited by breath — you
 * swung until the thing in front of you fell over. A fight now costs more than
 * it earns back, which is what makes backing off a move rather than a mistake.
 */
export const STAMINA_REGEN = 22;
const STAMINA_DELAY = 0.9;

/**
 * Parry. Raising the guard opens a short window; a hit that lands inside it is
 * denied outright rather than absorbed. The cooldown is what stops mashing the
 * block key from being a permanent parry — at best you get one attempt per
 * PARRY_COOLDOWN, so it has to be timed against the wind-up you can see.
 */
export const PARRY_WINDOW = 0.22;
const PARRY_COOLDOWN = 0.75;
/**
 * An offhand conduit parries on a tighter window: it absorbs nothing, so the
 * timing has to be the defense. Multiplies the window above (after difficulty).
 */
export const CONDUIT_PARRY_WINDOW = 0.6;
/** Longest a touch may stay undecided between block and walk (s); see World.guardPending. */
const GUARD_PENDING_MAX = 0.5;
/**
 * A rite being traced: the world runs at this fraction of its speed while
 * the trace is open — a dramatic beat, not a free pause. Tracing is the
 * only thing you can do meanwhile: everything else waits for the release.
 */
export const RITE_SLOWMO = 0.15;
/** What it costs to finish a trace, win or lose: the stamina half of the price. */
export const RITE_STAMINA = 25;
export const RITE_CHARGE_COST = 2;
/**
 * Opening a mimic, Dark Souls style: it snaps shut on you, chews for
 * MIMIC_GRAB seconds and bites once for MIMIC_BITE times its normal blow,
 * which no guard or parry can refuse; only armour softens it. Then it spits you out
 * and you lie there another MIMIC_SPAT seconds before the fight is yours.
 * The chest is not a surprise you can react to; it is one you can test for,
 * by hitting it first.
 */
const MIMIC_GRAB = 1.1;
const MIMIC_SPAT = 0.45;
/** Base grace after a parry; Normal extends it through difficulty tuning. */
export const PARRY_GRACE = 0.75;

export const PARRY_VULN_MULT = 2;


export const GUARD_DOWN = 1.6;

/**
 * Seconds between one shaft leaving the floor and the next.
 *
 * The whole stock used to snap into your hand the instant you pressed R, which
 * made running dry cost nothing worth planning around — six knives were six
 * frames away. One at a time, a full stock is several seconds of standing
 * there, so the decision to throw the last one is a real one and a fight can
 * end before your knives get home.
 *
 * The waiting is the whole cost now. It used to also charge stamina per shaft,
 * which made the one thing you do *after* a fight compete with the bar you need
 * *during* one, and paid for nothing: the tension is already the standing still.
 */
export const RETRIEVE_PER_SHAFT = 0.75;




/** "2× Jade, Silver Chalice, Iron Mace dented 2×, 14 gold": repeats counted, coin summed last. */
function summarizeLost(lost: string[]): string {
  const counts = new Map<string, number>();
  let gold = 0;
  for (const l of lost) {
    const g = /^(\d+) gold$/.exec(l);
    if (g) gold += Number(g[1]);
    else counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  const parts = [...counts].map(([l, n]) => l.startsWith('dent:')
    ? `${l.slice(5)} dented${n > 1 ? ` ${n}×` : ''}`
    : n > 1 ? `${n}× ${l}` : l);
  if (gold) parts.push(`${gold} gold`);
  return parts.join(', ');
}


export function shortLabel(hint: string): string {
  if (hint === 'Search') return 'Loot';
  if (hint.startsWith('Descend')) return 'Descend';
  if (hint.startsWith('Climb')) return 'Climb';
  if (hint.startsWith('Leave')) return 'Leave';
  if (hint.startsWith('Push')) return 'Push';
  if (hint.startsWith('Disarm')) return 'Disarm';
  if (hint.startsWith('Pray')) return 'Pray';
  if (hint.startsWith('Drink')) return 'Drink';
  if (hint.startsWith('Offer')) return 'Offer';
  if (hint === 'Step through to Bleakmere') return 'Town';
  if (hint.startsWith('Step through')) return 'Enter';
  if (hint.startsWith('Unlock')) return 'Unlock';
  if (hint.startsWith('Open')) return 'Open';
  if (hint === 'Part the fog') return 'Enter';
  if (hint === 'Sealed by fog') return 'Sealed';
  return hint;
}

/**
 * The hazard table. Damage is `base + perDepth × depth` before your armour,
 * so a dart is a toll and a spike pit is a real threat if you are already hurt.
 */
export const TRAPS: Record<
  TrapKind,
  {
    name: string;
    base: number;
    perDepth: number;
    damageType: DamageType;
    source: string;
    sfx: SfxName;
    spotted: string;
    hit: string;
    disarmed: string;
  }
> = {
  dart: {
    name: 'Dart trap',
    base: 5,
    perDepth: 3,
    damageType: 'pierce',
    source: 'a dart trap',
    sfx: 'shoot',
    spotted: 'A pinhole in the wall, and a plate underfoot.',
    hit: 'A dart snaps out of the wall!',
    disarmed: 'You jam the dart mechanism.',
  },
  spikes: {
    name: 'Spike pit',
    base: 9,
    perDepth: 5,
    damageType: 'pierce',
    source: 'a spike pit',
    sfx: 'break',
    spotted: 'The flagstones here sit loose over a gap.',
    hit: 'The floor gives way onto spikes!',
    disarmed: 'You wedge the spike plate shut.',
  },
  alarm: {
    name: 'Alarm ward',
    base: 0,
    perDepth: 0,
    damageType: 'shadow',
    source: 'an alarm ward',
    sfx: 'alert',
    spotted: 'A ward is scratched into the stone here.',
    hit: 'A ward shrieks!',
    disarmed: 'You scuff the ward out.',
  },
};

/**
 * A run-long boon or bane. `apply` folds it into the derived stats; the depth
 * is the one the run is at, so a D6 blessing feels like a D6 blessing. Effects
 * with no `apply` are read where they matter instead.
 */
interface RunBoon {
  name: string;
  text: string;
  apply?: (d: PlayerDerived, depth: number) => void;
}

export const BLESSINGS: Record<string, RunBoon> = {
  fortune: { name: 'Fortune', text: '+40 loot find this run, more the deeper you pray.', apply: (d, depth) => { d.find += 40 + 5 * Math.max(0, depth - 2); } },
  fury: { name: 'Fury', text: '+30% damage this run.', apply: (d) => scaleDamage(d, 1.3) },
  ward: { name: 'Warding', text: '+6 defense this run, more the deeper you pray.', apply: (d, depth) => { d.stats.defense += 6 + Math.floor(depth / 2); } },
  vitality: { name: 'Vitality', text: '+20% maximum health this run.', apply: (d) => { d.maxHp = Math.round(d.maxHp * 1.2); } },
};

/**
 * The other half of the bargain. A curse lasts the run like a blessing does,
 * and the two are independent — you can carry both. A Font of Mending lifts
 * one, which is what makes finding a font worth something once you are cursed.
 */
export const CURSES: Record<string, RunBoon> = {
  frailty: { name: 'Frailty', text: '−20% maximum health this run.', apply: (d) => { d.maxHp = Math.max(1, Math.round(d.maxHp * 0.8)); } },
  leaden: { name: 'Leaden Limbs', text: '−15 speed this run.', apply: (d) => addSpeed(d, -15) },
  dulled: { name: 'Dulled Edge', text: '−25% damage this run.', apply: (d) => scaleDamage(d, 0.75) },
  // Read in sightPenalty (+3).
  hunted: { name: 'Hunted', text: 'Monsters see you three tiles further this run.' },
  // Read in wear (+1).
  brittle: { name: 'Brittle Bones', text: 'Your gear wears faster this run.' },
};

/**
 * Delve-long draughts. A tonic is the one Legendary you can drink: found in the
 * dark, never stocked, and it lasts until the run ends rather than until a
 * timer does. Applied in refreshDerived alongside blessings and curses, and
 * held in its own list so drinking one never costs you a shrine's favour.
 */
export const TONICS: Record<string, { name: string; text: string; apply: (d: PlayerDerived) => void }> = {
  fight_milk: {
    name: 'Fight Milk',
    text: 'Stamina recovery 22/s → 37.4/s, maximum stamina −20.',
    apply: (d) => {
      d.traits.staminaRegen *= 1.7;
      d.maxStamina = Math.max(30, d.maxStamina - 20);
    },
  },
};

/**
 * How many paid offerings one stone takes, how much thirstier it gets each
 * time, and how often it takes the coin and answers with silence.
 */
export const COFFER_MAX_OFFERINGS = 3;
export const COFFER_PRICE_GROWTH = 1.75;

/** What [F] says at each shrine, so you know what you are touching. */
export const SHRINE_PROMPT: Record<ShrineKind, (cost: number) => string> = {
  font: () => 'Drink at the font',
  idol: () => 'Pray at the hollow idol',
  coffer: (cost) => `Offer ${cost} gold at the stone`,
  blood: () => 'Bleed at the red altar',
  combat: () => 'Challenge the ember shrine',
};

/**
 * A spell tome's chance in a chest: a vault or secret room's is a real
 * prospect, an ordinary chest's grows from nothing on depth 1 to 5% at depth 5.
 */
export function tomeChance(tier: string, depth: number): number {
  return tier === 'vault' || tier === 'secret' ? 0.18 : 0.05 * clamp((depth - 1) / 4, 0, 1);
}

export class World {
  readonly state: GameState;
  readonly run: RunState;
  rng: Rng;
  flavorRng: Rng;
  derived!: PlayerDerived;
  projectiles: Projectile[] = [];
  /** Hitscan spell marks on screen right now. See `SpellFx`. */
  spellFx: SpellFx[] = [];
  /**
   * A rite trace in progress: screen-normalised points (0..1 across the
   * view) for the overlay to draw, and which rite is being traced. Null
   * when no trace is open. The world runs slowed while one is (`RITE_SLOWMO`).
   */
  riteDraw: { rite: string | null; points: TracePoint[] } | null = null;
  /** The King's own actions on cooldown, by enemy id. Never saved: a reload finds them ready. */
  kingCd = new Map<string, { step: number; pitch: number }>();
  /** Burning pitch waiting to catch. Never saved: a reload finds it lying unlit. */
  pitchFuses: { x: number; y: number; t: number }[] = [];
  events: WorldEvent[] = [];
  anim: PlayerAnim;
  held = new Set<Action | 'block'>();
  /**
   * When a touch that might be a block landed (world time), while it can
   * still turn out to be a walk. See guardPending.
   */
  private guardPendingAt: number | null = null;
  /** The parry cooldown left when that touch landed, so the window is judged as of then. */
  private guardPendingCd = 0;
  /** A blow settled a pending touch into a guard; a drag afterwards still takes it back down. */
  private guardFromTouch = false;
  private queued: Action | null = null;
  projN = 0;
  pathCache = new Map<string, { t: number; next: [number, number] | null }>();
  private turnReadyAt = 0;
  trail: { x: number; y: number; facing: Dir; time: number }[] = [];
  /** A flask sip pressed mid-step, waiting for the step to land. */
  private sipBuffered = 0;
  time = 0;

  constructor(state: GameState) {
    this.state = state;
    this.run = state.run!;
    this.rng = createRng(this.run.rngState);
    this.flavorRng = createRng(hashString(`flavor:${this.run.seed}:${this.run.rngState}`));
    this.refreshDerived();
    const yaw = this.run.player.facing * (Math.PI / 2);
    this.anim = {
      fromX: this.run.player.x, fromY: this.run.player.y, moveT: 1, moveDur: STEP_TIME,
      yaw, yawFrom: yaw, yawTo: yaw, turnT: 1,
      attack: 'idle', attackT: 0, attackDur: 0, attackPower: 1, attackThrow: false, retrieving: null, attackRecovery: 0,
      attackBase: null, attackSpell: null, weave: null, attackWeaponUid: null, attackSnapshot: null,
      blockRaise: 0, blockT: Infinity, parryArmed: false, parryCd: 0,
      rangedParryT: 0, parryInvulnT: 0, stunT: 0, dodging: false, dodgeCd: 0, steps: 0, parryStacks: 0, chargeStacks: 0,
      sinceStamina: 10, windedCd: 0, recall: null, cast: null, snuffT: 0, unseenT: 0, riposteT: 0, riposteSwing: false, bulwarkT: 0, ward: null, transition: null,
      sip: null, chew: null, draught: null,
    };
    this.trail.push({ x: this.player.x, y: this.player.y, facing: this.player.facing, time: this.run.stats.time });
    Traps.reveal(this);
  }

  get floor(): Floor {
    return this.run.floors[this.run.depth - 1]!;
  }

  get player() {
    return this.run.player;
  }

  /**
   * The difficulty this delve is playing at. Read from the run snapshot, never
   * from town state: the selector locks while a run is open, and even if it
   * did not, this getter would keep a boss fight from getting softer halfway
   * through. Older saves have no snapshot and were all Hard.
   */
  get diff(): DifficultyDef {
    const base = difficultyOf(this.run.difficulty ?? this.state.difficulty);
    const kingsbane = !!runOath(this.run, 'kingsbane');
    if (!this.run.seals?.length && !kingsbane) return base;
    // Sealed or sworn: the multipliers over the snapshot, built once per delve.
    if (this.sealedDiff?.base !== base) {
      const sealed = sealDifficulty(base, this.run.seals);
      this.sealedDiff = { base, def: kingsbane ? { ...sealed, enemyDamage: sealed.enemyDamage * KINGSBANE_DAMAGE } : sealed };
    }
    return this.sealedDiff.def;
  }
  private sealedDiff: { base: DifficultyDef; def: DifficultyDef } | null = null;

  /** Loot find for every roll: your gear's, plus the Ashen Seals' bonus. */
  get lootFind(): number {
    return this.derived.find + SEAL_FIND * (this.run.seals?.length ?? 0);
  }

  /** The raw id behind `diff`, for passing into loot and generation calls. */
  get difficultyId(): DifficultyId {
    return this.diff.id;
  }

  /** Stand the player on a tile, facing a way, with no step or turn left to animate. */
  placePlayer(x: number, y: number, facing: Dir): void {
    this.player.x = x;
    this.player.y = y;
    this.player.facing = facing;
    const yaw = facing * (Math.PI / 2);
    Object.assign(this.anim, { fromX: x, fromY: y, moveT: 1, dodging: false, yaw, yawFrom: yaw, yawTo: yaw, turnT: 1 });
  }

  refreshDerived(): void {
    this.derived = derivePlayer(this.state.equipment, this.state.meta, this.difficultyId);
    // A kindled blade carries its gem's catalyst stat. Elemental stats deal
    // damage through the ELEMENTS loop in combat, so they must NOT also land
    // in attack — that dealt every gem twice. Before the boons, so Fury and
    // Dulled Edge scale it like any other element.
    if (this.anim?.draught?.kind === 'kindled') {
      const kindle = draught(this.state.flask?.infusion)?.kindle;
      if (kindle) addStats(this.derived.stats, kindle);
    }
    // Blessing first, then curse: the rounding depends on the order.
    if (this.run.blessing) BLESSINGS[this.run.blessing]?.apply?.(this.derived, this.run.depth);
    if (this.run.curse) CURSES[this.run.curse]?.apply?.(this.derived, this.run.depth);
    for (const id of this.run.tonics ?? []) TONICS[id]?.apply(this.derived);
    // A tonic in the flask works as if drunk, for as long as it stays infused.
    const infused = findConsumable(this.state.flask?.infusion ?? '')?.effect;
    if (infused?.type === 'tonic') TONICS[infused.tonicId]?.apply(this.derived);
    this.player.hp = Math.min(this.player.hp, this.derived.maxHp);
    this.player.stamina = Math.min(this.player.stamina, this.derived.maxStamina);
    Thrown.ensureThrownStock(this);
    Spells.ensureConduit(this);
  }

  /** The spells your conduit can cast right now, in cycling order. */
  conduitSpells(): ConduitSpellDef[] {
    const c = this.derived.conduit;
    return c ? loadedSpells(this.state, c.slots).map(conduitSpell) : [];
  }

  /** The selected spell, kept in range of whatever is loaded. */
  selectedSpell(): ConduitSpellDef | null {
    const spells = this.conduitSpells();
    if (!spells.length || !this.run.conduit) return null;
    const sel = ((this.run.conduit.sel % spells.length) + spells.length) % spells.length;
    return spells[sel];
  }

  /**
   * Whether the selected spell can be paid for now: the pool covers it, or a
   * blood-cast relic will take the shortfall in health without the last point.
   */
  spellReady(): boolean {
    const spell = this.selectedSpell();
    const pool = this.run.conduit;
    if (!spell || !pool) return false;
    const blood = Spells.bloodPrice(this, spell.charges - pool.charges);
    return blood === 0 || (blood > 0 && blood < this.player.hp);
  }

  /** Cycle to the next loaded spell. Free, and allowed mid-anything but death. */
  nextSpell(): boolean {
    const spells = this.conduitSpells();
    if (!spells.length || !this.run.conduit) {
      this.msg(this.derived.conduit ? 'No spells loaded. Load them at the forge\'s Spells bench.' : 'No conduit in your offhand.', '#888');
      return false;
    }
    if (spells.length === 1) {
      this.msg(`${spells[0].name} is the only spell loaded.`, '#888');
      return false;
    }
    this.run.conduit.sel = (this.run.conduit.sel + 1) % spells.length;
    const next = spells[this.run.conduit.sel];
    this.msg(`${next.name} readied.`, next.color);
    this.sfx('ui');
    return true;
  }

  /** Swings into empty air since the last scuff: every third one wears the edge. */
  whiffs = 0;
  /** Blows landed on chests this session, so each one rolls its own shatter chance. */
  chestBlows = 0;
  /** Throttles the broken-guard refusal so holding block can't spam it. */
  private guardWarnCd = 0;

  restWait = 0;
  /** Rest mending not yet a whole point of health. */
  restMend = 0;
  restLastHp = Infinity;

  /** Extra tiles of sight the floor has on you, from the Hunted curse. */
  get sightPenalty(): number {
    return (this.run.curse === 'hunted' ? 3 : 0) + (runOath(this.run, 'hunter') ? HUNTER_SIGHT : 0) - (runOath(this.run, 'silence') ? SILENCE_SIGHT : 0) - this.derived.traits.unseen - (this.anim?.unseenT > 0 ? 99 : 0);
  }

  emit(e: WorldEvent): void {
    this.events.push(e);
  }

  /**
   * Take `dealt` off a monster: the flinch, and the number floating off it.
   * Deciding whether that killed it stays with the caller, because what gets
   * said first — and when `killEnemy` rolls its loot — differs by source.
   */
  hurt(e: EnemyState, dealt: number, text: string, color: string): void {
    e.hp -= dealt;
    e.hurtT = 0.3;
    this.emit({ type: 'float', x: e.x, y: e.y, text, color });
  }

  /** Damage you dealt: filed in the codex, and noticed by whoever is keeping score. */
  recordDealt(enemyId: string, dealt: number): void {
    recordDamageDealt(this.state.bestiary, enemyId, dealt);
    if (dealt > 0) EnemyAi.ratsNotice(this, enemyId);
  }

  msg(text: string, color?: string): void {
    this.emit({ type: 'msg', text, color });
  }

  sfx(name: SfxName, x?: number, y?: number): void {
    this.emit({ type: 'sfx', name, x, y });
  }

  drainEvents(): WorldEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  press(a: Action): void {
    // A trace holds your hands: drawing is the only thing you can do
    // meanwhile, so a walk pressed mid-trace waits for the release.
    if (this.riteDraw) return;
    this.held.add(a);
    this.queued = a;
    this.travel = null;
  }

  /** A walk to somewhere known, under way, or null (`src/world/travel.ts`). */
  travel: Travel.Travel | null = null;

  /** Walk to the stairs or the fire over ground you know. Pressing it again stops. */
  travelTo(goal: Travel.TravelGoal): void {
    if (this.travel?.goal === goal) { this.travel = null; return; }
    Travel.begin(this, goal);
  }

  /** Whether you have seen a place `travelTo` could take you. */
  canTravel(goal: Travel.TravelGoal): boolean {
    return Travel.known(this, goal);
  }

  /** When the Tallyman last spoke, on the world clock. */
  tallySpoke = -Infinity;
  /** Seconds a dodge press has left to find its moment, or 0. */
  private dodgeBuffered = 0;

  /** Dodge at the next moment you can: now, or as the step under way lands. */
  dodge(): void {
    if (this.riteDraw || this.busy) return;
    this.dodgeBuffered = DODGE_BUFFER;
  }

  /**
   * Try the buffered dodge. True when it happened. A press that cannot work
   * (a wall, no room behind the monster, no breath) is dropped, not retried.
   */
  private tryDodge(): boolean {
    const a = this.anim;
    if (a.dodgeCd > 0) return false;
    this.dodgeBuffered = 0;
    const p = this.player;
    const push = (['left', 'right', 'back', 'forward'] as const).find((m) => this.held.has(m)) ?? 'forward';
    const dir = this.moveDir(push);
    const near = { x: p.x + DX[dir], y: p.y + DY[dir] };
    const far = { x: p.x + 2 * DX[dir], y: p.y + 2 * DY[dir] };
    const open = (t: { x: number; y: number }) => !blocksMove(this.floor, t.x, t.y);
    if (!open(near)) return false;
    const foe = enemyAt(this.floor, near.x, near.y);
    if (foe && (Boss.protectedByFog(this, foe) || !open(far) || enemyAt(this.floor, far.x, far.y))) {
      this.msg('There is no room to get past it.', '#888');
      return false;
    }
    const cost = foe ? DODGE_THROUGH_STAMINA : DODGE_STAMINA;
    if (p.stamina < cost) {
      if (a.windedCd <= 0) {
        a.windedCd = 1.6;
        this.sfx('winded');
      }
      return false;
    }
    p.stamina -= cost;
    a.sinceStamina = 0;
    a.dodgeCd = DODGE_COOLDOWN;
    a.dodging = true;
    this.queued = null;
    const to = foe ? far : near;
    this.startStep(to.x, to.y, foe ? DODGE_THROUGH_TIME : DODGE_TIME);
    if (foe) {
      // Past it, you come round to face its back.
      p.facing = turnAround(dir);
      a.yawFrom = a.yaw;
      // The short way round, whichever way you were looking.
      const turn = p.facing * (Math.PI / 2) - a.yaw;
      a.yawTo = a.yaw + Math.atan2(Math.sin(turn), Math.cos(turn));
      a.turnT = 0;
    }
    this.sfx('dodge');
    if (foe?.def === TALLYMAN_ID) Tallyman.passed(this);
    return true;
  }

  release(a: Action | 'block'): void {
    this.held.delete(a);
  }

  setBlock(on: boolean): void {
    if (on && this.riteDraw) return;
    if (on) this.confirmGuard();
    else this.guardPendingAt = null;
    this.guardFromTouch = false;
    if (on) this.held.add('block');
    else this.held.delete('block');
  }

  /**
   * A guard that may not be one yet. The left half of a phone screen both
   * blocks (tap or hold) and walks (drag), and a finger can't say which it
   * means until it moves or lifts. Raising the shield on touch made every
   * walk a parry attempt, and waiting to see would make every parry late.
   *
   * So the touch is held here, stamped with when it landed, and nothing
   * shows or costs anything. If the finger drags, `guardPending(false)`
   * forgets it. If it taps or holds still, `setBlock(true)` raises the guard
   * backdated to the touch. If a blow arrives first, `parries` settles it
   * the same way before judging the blow. Either way the parry window runs
   * from the moment the finger landed, exactly as if the shield had gone
   * up then.
   */
  guardPending(on: boolean): void {
    if (!on) {
      this.guardPendingAt = null;
      if (this.guardFromTouch) {
        this.guardFromTouch = false;
        this.held.delete('block');
      }
      return;
    }
    if (this.guardPendingAt !== null || this.held.has('block')) return;
    this.guardPendingAt = this.time;
    this.guardPendingCd = this.anim.parryCd;
  }

  /** Turn a pending touch into the guard it was, raised when the finger landed. */
  confirmGuard(): void {
    if (this.guardPendingAt === null) return;
    const since = this.time - this.guardPendingAt;
    this.guardPendingAt = null;
    // A real touch settles within a tap (see touch.ts); anything older is a
    // leftover from a finger the page never heard lift, not a guard.
    if (since > GUARD_PENDING_MAX) return;
    this.guardFromTouch = true;
    this.held.add('block');
    const a = this.anim;
    // The same conditions the update loop checks before raising a guard;
    // if any fails, the held block rises later by the usual path.
    if (a.blockT !== Infinity || a.attack !== 'idle' || a.cast || a.stunT > 0 || a.sip !== null || Combat.brokenGuardGear(this)) return;
    a.blockT = since;
    a.parryArmed = this.guardPendingCd <= 0;
    if (a.parryArmed) a.parryCd = Math.max(0, (a.ward ? PARRY_COOLDOWN * 0.6 : PARRY_COOLDOWN) - since);
    a.blockRaise = clamp(since / 0.12, 0, 1);
  }

  get busy(): boolean {
    return this.run.outcome !== 'active' || !!this.anim.transition || this.anim.sip !== null || !!this.anim.chew;
  }

  get moving(): boolean {
    return this.anim.moveT < 1 || this.anim.turnT < 1;
  }

  /** Begin the flask commitment. The charge is spent only when the sip lands. */
  sipFlask(): boolean {
    const flask = (this.run.flask ??= { charges: flaskMax(this.state.flask?.shards ?? 0, this.diff.flaskBonus), dregs: 0 });
    if (this.riteDraw) return false;
    if (this.player.hp >= this.derived.maxHp) {
      this.sipBuffered = 0;
      this.msg('You are already at full health.', '#888');
      return false;
    }
    if (flask.charges <= 0) {
      this.sipBuffered = 0;
      this.msg('The flask is dry.', '#888');
      return false;
    }
    if (this.busy || this.grabbed || this.anim.attack !== 'idle' || this.anim.cast || this.anim.sip !== null || this.anim.chew) return false;
    // Mid-step presses are buffered, not dropped: the sip starts the moment
    // the step lands, so walking never eats the input. Anything longer than
    // the buffer is a new decision, not a late one.
    if (this.moving) {
      this.sipBuffered = SIP_BUFFER_SECONDS;
      return false;
    }
    // The Cane reaches the sip and the step as well as the swing: what it
    // sells is doing *everything* a little sooner, which is the only way a
    // weapon with a cane's Attack is ever worth a weapon slot.
    this.anim.sip = (draught(this.state.flask?.infusion)?.sipSeconds ?? SIP_SECONDS) * this.derived.traits.haste;
    this.held.clear();
    this.setBlock(false);
    return true;
  }

  frontTile(dist = 1): { x: number; y: number } {
    return { x: this.player.x + DX[this.player.facing] * dist, y: this.player.y + DY[this.player.facing] * dist };
  }

  // -------------------------------------------------------------------------
  // Main update
  // -------------------------------------------------------------------------

  update(dt: number): void {
    dt = Math.min(dt, 0.05);
    // A strange floor may run the whole dungeon fast. Scaling the clock here —
    // once, before anything reads it — means the speed-up reaches the player,
    // the monsters, the shafts in flight, the torches and the run timer
    // together, rather than being sprinkled over whichever systems remembered
    // to ask. Nothing hits harder on a fast floor; it only arrives sooner.
    dt *= quirkTimeScale(this.floor.quirk);
    // A trace holds the world at a crawl: the beat lands, and the monsters
    // you are drawing around barely move. Everything else reads the same
    // dt, so the slowdown reaches the player, the monsters and the shafts
    // together — including the run clock, which is the honest price of it.
    if (this.riteDraw) dt *= RITE_SLOWMO;
    this.time += dt;
    if (this.run.outcome !== 'active') return;
    this.run.stats.time += dt;
    const a = this.anim;
    if (a.draught) {
      a.draught.t -= dt;
      if (a.draught.t <= 0) {
        const kind = a.draught.kind;
        a.draught = null;
        if (kind === 'kindled') {
          this.refreshDerived();
          this.msg('The kindling on your blade gutters out.', '#9a9aa8');
        }
      }
    }

    // Rot is run-clock based and therefore pauses naturally in town. Floors
    // are cleaned lazily when visited; no background ticking is needed.
    this.floor.morsels ??= [];
    const fresh = (m: { droppedAt: number }) => this.run.stats.time - m.droppedAt < MORSEL_ROT_SECONDS;
    if (!this.floor.morsels.every(fresh)) this.floor.morsels = this.floor.morsels.filter(fresh);

    this.run.thrown ??= { held: {}, retrieveCd: 0 };
    this.run.thrown.retrieveCd = Math.max(0, (this.run.thrown.retrieveCd ?? 0) - dt);
    a.snuffT = Math.max(0, a.snuffT - dt);
    a.riposteT = Math.max(0, a.riposteT - dt);
    a.bulwarkT = Math.max(0, a.bulwarkT - dt);
    a.unseenT = Math.max(0, a.unseenT - dt);
    if (a.ward) {
      a.ward.t -= dt;
      if (a.ward.t <= 0 || a.ward.x !== this.player.x || a.ward.y !== this.player.y) a.ward = null;
    }
    if (this.run.sigil && this.run.sigil.cd > 0) {
      const hunted = this.floor.enemies.some((e) => e.ai !== 'dead' && e.alert > 0 && manhattan(e.x, e.y, this.player.x, this.player.y) <= 8);
      this.run.sigil.cd = Math.max(0, this.run.sigil.cd - dt * (hunted ? 0.5 : 1));
    }

    if (a.transition) {
      a.transition.t += dt;
      if (!a.transition.done && a.transition.t >= 0.45) {
        a.transition.done = true;
        this.changeFloor(a.transition.dir);
      }
      if (a.transition.t >= 0.9) a.transition = null;
      return;
    }

    // Interpolation.
    if (a.moveT < 1) {
      a.moveT = Math.min(1, a.moveT + dt / a.moveDur);
      if (a.moveT >= 1) this.arrive();
    }
    if (a.turnT < 1) {
      a.turnT = Math.min(1, a.turnT + dt / TURN_TIME);
      const e = 1 - Math.pow(1 - a.turnT, 2);
      a.yaw = a.yawFrom + (a.yawTo - a.yawFrom) * e;
      if (a.turnT >= 1) this.turnReadyAt = this.time + TURN_REPEAT;
    }

    // Block raise/lower, and the parry window that opens as the guard comes up.
    // A bashed head guards nothing: stun drops the shield and locks it down.
    a.stunT = Math.max(0, a.stunT - dt);
    a.dodgeCd = Math.max(0, a.dodgeCd - dt);
    a.rangedParryT = Math.max(0, a.rangedParryT - dt);
    a.parryInvulnT = Math.max(0, a.parryInvulnT - dt);
    // A sip is a commitment: the guard stays down for the whole 0.5s, so a
    // blow mid-sip lands unblocked (see damagePlayer) and the heal still lands.
    const wantGuard = this.held.has('block') && a.attack === 'idle' && !a.cast && a.stunT <= 0 && a.sip === null;
    const brokenGuard = wantGuard ? Combat.brokenGuardGear(this) : null;
    const wantBlock = wantGuard && !brokenGuard;
    // A Wand or Rod guards nothing, so it only flicks up for the parry: it
    // rises while the window is open, then lowers even while held. A tap
    // flashes it; holding keeps nothing up. The fall is deliberately slower
    // than a shield's, so the flick reads instead of twitching.
    const parryOnly = this.derived.conduitHand === 'offhand';
    const flickWindow = PARRY_WINDOW * this.diff.parryWindow * CONDUIT_PARRY_WINDOW * (a.ward ? 2 : 1);
    const wantRaise = wantBlock && (!parryOnly || a.blockT <= flickWindow);
    a.parryCd = Math.max(0, a.parryCd - dt);
    if (wantBlock) {
      if (a.blockT === Infinity) {
        // Rising edge: this raise gets a window only if we're off cooldown.
        a.blockT = 0;
        a.parryArmed = a.parryCd <= 0;
        if (a.parryArmed) a.parryCd = a.ward ? PARRY_COOLDOWN * 0.6 : PARRY_COOLDOWN;
      } else {
        a.blockT += dt;
      }
    } else {
      a.blockT = Infinity;
      a.parryArmed = false;
    }
    a.blockRaise = clamp(a.blockRaise + (wantRaise ? dt : -dt) / (wantRaise ? 0.12 : parryOnly ? 0.3 : 0.12), 0, 1);

    // Refusing the guard says why, throttled like the winded cue: holding
    // block with a broken shield would otherwise fail in silence.
    this.guardWarnCd = Math.max(0, this.guardWarnCd - dt);
    if (brokenGuard && this.guardWarnCd <= 0) {
      this.guardWarnCd = 1.6;
      this.msg(`Your broken ${itemName(brokenGuard)} cannot guard — mend it at the forge.`, '#ff9070');
    }

    // Next movement, from the queue or held keys. Stun sits you out.
    // A buffered sip holds the next step, or a held walk key would start a new
    // step on the very tick the last one landed and the sip would never fit.
    if (!this.moving && a.transition === null && a.stunT <= 0 && !a.cast && a.sip === null && !a.chew && this.sipBuffered <= 0) {
      if (!(this.dodgeBuffered > 0 && this.tryDodge())) {
        const next = this.queued ?? this.heldMove();
        this.queued = null;
        if (next) this.doAction(next);
        else if (this.travel) {
          const on = a.attack === 'idle' && !this.held.size ? Travel.step(this) : (this.travel = null);
          if (on) this.doAction(on);
          if (on === 'forward' && a.moveT === 0) a.moveDur *= Travel.JOG;
        }
      }
    }
    this.dodgeBuffered = Math.max(0, this.dodgeBuffered - dt);

    // Attack timeline.
    if (a.attack !== 'idle') {
      a.attackT += dt;
      if (a.attack === 'windup' && a.attackT >= a.attackDur) {
        Combat.resolvePlayerAttack(this);
        a.attack = 'recover';
        a.attackT = 0;
        a.attackDur = a.attackRecovery;
      } else if (a.attack === 'recover' && a.attackT >= a.attackDur) {
        a.attack = 'idle';
        // The belt only holds the viewmodel for the length of the throw. Left
        // set, one javelin put shafts in your hands for the rest of the delve
        // and your sword was never seen again.
        a.attackThrow = false;
        a.attackSpell = null;
      }
    }

    if (a.cast) {
      a.cast.t -= dt;
      if (a.cast.t <= 0) {
        const id = a.cast.id;
        a.cast = null;
        Sigils.resolveSigil(this, id);
      }
    }


    if (this.sipBuffered > 0) {
      this.sipBuffered = Math.max(0, this.sipBuffered - dt);
      // One attempt when the step lands, so a refusal speaks once, not per tick.
      if (!this.moving) {
        this.sipBuffered = 0;
        this.sipFlask();
      }
    }

    if (a.sip !== null) {
      a.sip -= dt;
      if (a.sip <= 0) {
        a.sip = null;
        const flask = this.run.flask;
        if (flask.charges > 0) {
          flask.charges--;
          const level = clamp(this.state.flask?.potency ?? 0, 0, 4);
          const d = draught(this.state.flask?.infusion);
          Vitals.heal(this, this.derived.maxHp * (FLASK_POTENCY[level] + (d?.heal ?? 0) / 100));
          this.sfx('drink');
          Vitals.drinkDraught(this, d);
        }
      }
    }

    if (a.chew) {
      a.chew.left = Math.max(0, a.chew.left - dt);
      const target = Math.round(a.chew.total * (1 - a.chew.left / CHEW_SECONDS));
      const portion = Math.max(0, target - a.chew.delivered);
      if (portion) {
        Vitals.heal(this, portion, 'food');
        a.chew.delivered += portion;
      }
      if (a.chew.left <= 0) {
        const id = a.chew.id;
        a.chew = null;
        this.floor.morsels = (this.floor.morsels ?? []).filter((m) => m.id !== id);
        this.sfx('drink');
      }
    }

    // Stamina recovers; health never does on its own (flask, food, shrines and
    // leech only) — except on Normal, which mends you slowly while nothing hunts you.
    if (this.diff.restHeal > 0) Vitals.restHeal(this, dt);
    a.windedCd = Math.max(0, a.windedCd - dt);
    a.sinceStamina += dt;
    if (a.sinceStamina > STAMINA_DELAY && a.attack === 'idle') {
      const rate = (a.blockRaise > 0.5 ? STAMINA_REGEN * 0.3 : STAMINA_REGEN) * this.derived.traits.staminaRegen * this.diff.staminaRegen;
      this.player.stamina = Math.min(this.derived.maxStamina, this.player.stamina + rate * dt);
    }

    // Recall channel: it tears open a portal rather than yanking you home, so
    // the trip to town and back costs one scroll instead of the whole run.
    if (a.recall !== null) {
      a.recall -= dt;
      if (a.recall <= 0) {
        a.recall = null;
        Shrines.openTownPortal(this);
      }
    }

    Boss.checkBossSeal(this);
    Spells.updateConduit(this, dt);
    Hazards.updateAfflictions(this, dt);
    Boss.updatePitch(this, dt);
    Hazards.updateSurfaces(this, dt);
    Thrown.updateRetrieve(this, dt);
    Tallyman.updateClock(this, dt);
    EnemyAi.updateEnemies(this, dt);
    Projectiles.updateProjectiles(this, dt);
    this.run.rngState = this.rng.state;
  }

  private heldMove(): Action | null {
    for (const a of ['forward', 'back', 'left', 'right', 'turnLeft', 'turnRight'] as Action[]) {
      if (!this.held.has(a)) continue;
      if ((a === 'turnLeft' || a === 'turnRight') && this.time < this.turnReadyAt) continue;
      return a;
    }
    return null;
  }

  private doAction(act: Action): void {
    const p = this.player;
    if (act === 'turnLeft' || act === 'turnRight') {
      p.facing = act === 'turnLeft' ? turnLeft(p.facing) : turnRight(p.facing);
      this.anim.yawFrom = this.anim.yaw;
      this.anim.yawTo = this.anim.yaw + (act === 'turnLeft' ? -Math.PI / 2 : Math.PI / 2);
      this.anim.turnT = 0;
      Traps.reveal(this);
      return;
    }
    const dir = this.moveDir(act);
    const nx = p.x + DX[dir];
    const ny = p.y + DY[dir];
    if (blocksMove(this.floor, nx, ny) || enemyAt(this.floor, nx, ny)) {
      // Bump: tell the player why a door didn't budge.
      const d = doorAt(this.floor, nx, ny);
      if (d && !d.open && act === 'forward') this.interact();
      return;
    }
    this.startStep(nx, ny, STEP_TIME * (act === 'back' ? 1.25 : 1));
  }

  private moveDir(m: Move): Dir {
    const f = this.player.facing;
    return m === 'forward' ? f : m === 'back' ? turnAround(f) : m === 'left' ? turnLeft(f) : turnRight(f);
  }

  /** Set off for a tile, `seconds` away before armour and haste have their say. */
  private startStep(x: number, y: number, seconds: number): void {
    const p = this.player;
    if (this.anim.recall !== null) {
      this.anim.recall = null;
      this.msg('The recall fizzles as you move.', '#888');
    }
    this.anim.fromX = p.x;
    this.anim.fromY = p.y;
    p.x = x;
    p.y = y;
    this.anim.moveT = 0;
    const encumbered = this.derived.stats.speed < -12;
    this.anim.moveDur = seconds * (encumbered ? 1.2 : 1) * this.derived.traits.haste;
  }

  /** Called when a step completes. */
  private arrive(): void {
    this.anim.dodging = false;
    this.trail.push({ x: this.player.x, y: this.player.y, facing: this.player.facing, time: this.run.stats.time });
    this.trail = this.trail.filter((p) => this.run.stats.time - p.time <= 2.1).slice(-5);
    const p = this.player;
    this.anim.steps++;
    Traps.reveal(this);
    Boss.checkBossSeal(this);
    const f = this.floor;
    Thrown.collectThrownHere(this);
    const trap = trapAt(f, p.x, p.y);
    if (trap && trap.armed) {
      Traps.springTrap(this, trap, null);
      if (this.run.outcome !== 'active') return;
    }
    if (surfaceKindAt(f, p.x, p.y) === 'spores') Hazards.sporePuff(this, p.x, p.y);
    const s = stairsAt(f, p.x, p.y);
    this.sfx(biomeForFloor(f).flooded && !s ? 'splash' : 'step');
    if (s) {
      if (!s.down && this.run.depth === 1) {
        this.msg('You climb back into the daylight.', '#e8d8a0');
        this.finish('extracted');
        return;
      }
      // The fork: the first time down from depth 2, the road is chosen first.
      if (s.down && this.forkPending()) {
        this.emit({ type: 'fork' });
        return;
      }
      this.anim.transition = { t: 0, dir: s.down ? 'down' : 'up', done: false };
      this.sfx('stairs');
      return;
    }
    // Auto-collect coin and keys; mention anything else lying here.
    const pk = f.pickups.find((q) => q.x === p.x && q.y === p.y);
    if (pk) {
      Loot.collectLoose(this, pk);
      if (pk.items.length) this.msg(`Something lies here. [F] to search.`, '#c8b890');
    }
  }

  // -------------------------------------------------------------------------
  // Floors
  // -------------------------------------------------------------------------

  private changeFloor(dir: 'down' | 'up'): void {
    const run = this.run;
    this.travel = null;
    Tallyman.lost(this);
    // Said on the way out, while the floor you are leaving is still `this.floor`.
    const leaving = quirkDef(this.floor.quirk);
    if (leaving) this.msg(leaving.parting, leaving.color);
    // A floor transition cannot erase a charge that was still in flight.
    for (const pr of this.projectiles) {
      if (!pr.thrownBase) continue;
      // One already flying home is yours: it goes into the stock rather than
      // being dropped on the floor you are walking off, which would lose it.
      if (pr.returning) Thrown.collectReturn(this, pr.thrownBase);
      else Thrown.landThrown(this, pr.thrownBase, pr.tileX, pr.tileY);
    }
    this.retrieve(false);
    run.depth += dir === 'down' ? 1 : -1;
    const fresh = !run.floors[run.depth - 1];
    if (fresh) {
      // Pity guarantees: ≥1 shrine in depths 1–3, ≥2 in 4–6. Natural rolls
      // cover most runs; the force only bites on a drought.
      const force = shrinePityFor(run.floors, run.depth);
      const road = run.road && ROAD_DEPTHS.includes(run.depth) ? run.road : undefined;
      run.floors[run.depth - 1] = generateFloor(run.seed, run.depth, this.difficultyId, force, road, sealFloorMods(run.seals));
      // Dressed after generation and **before** the passes that follow, which
      // is deliberate and load-bearing rather than incidental. The lieutenant
      // pass then reads the floor it is actually going to stand on: a
      // Forbidden Pasture has no goblins, so it correctly cannot produce a
      // Goblin Quartermaster with nothing to command, and gets the Hoarder or
      // nothing. Your Shade is placed afterwards and so stays your Shade
      // rather than becoming a cow, which is also what you want.
      applyQuirk(run.floors[run.depth - 1]!, run.seed, this.difficultyId);
      placeSurfaces(run.floors[run.depth - 1]!, run.seed);
      Features.placeHunterMark(this, run.floors[run.depth - 1]!);
      Features.placeRiteCarving(this, run.floors[run.depth - 1]!);
      Features.placeLieutenant(this, run.floors[run.depth - 1]!);
      Features.placeRatKing(this, run.floors[run.depth - 1]!);
      if (!run.shadePlaced && placeShade(this.state, run.floors[run.depth - 1]!, run.seed, this.difficultyId)) {
        run.shadePlaced = true;
        this.msg('Something that wears your shape waits on this floor, holding what you lost.', '#9ab8ff');
      }
    }
    // Unbroken is kept the moment you stand on its depth with everything whole.
    const unbroken = runOath(run, 'unbroken');
    if (unbroken && unbroken.status === 'active' && run.depth >= UNBROKEN_DEPTH) {
      unbroken.status = 'kept';
      this.msg(`Depth ${UNBROKEN_DEPTH}, and nothing broken. The oath is kept: now bring it home.`, OATHS.unbroken.color);
    }
    const f = this.floor;
    const arrive = f.stairs.find((s) => s.down === (dir === 'up'))!;
    const spot = stairsFront(arrive);
    this.placePlayer(spot.x, spot.y, spot.facing);
    this.projectiles = [];
    this.spellFx = [];
    this.pitchFuses = [];
    this.pathCache.clear();
    // A new floor means a new path: stale trail entries point at tiles on the
    // floor you just left, and a backstep within 2s of the stairs would read
    // them against the wrong map.
    this.trail = [{ x: spot.x, y: spot.y, facing: spot.facing, time: this.run.stats.time }];
    if (dir === 'down' && run.depth > run.stats.deepest) {
      run.stats.deepest = run.depth;
      recordDepth(this.state.contracts, run.depth);
      const milestone = run.depth >= 5 ? 2 : run.depth >= 3 ? 1 : 0;
      if (milestone > (this.state.flask?.shards ?? 0)) {
        const shard = f.pickups.find((p) => p.x === spot.x && p.y === spot.y) ?? { id: `shard_depth_${run.depth}`, x: spot.x, y: spot.y, items: [], gold: 0 };
        shard.flaskShard = true;
        if (!f.pickups.includes(shard)) f.pickups.push(shard);
        this.msg('A Flask Shard waits at the stair.', '#9fe0cf');
      }
    }
    Traps.reveal(this);
    const quirk = quirkDef(f.quirk);
    const biome = biomeForFloor(f);
    // A strange floor announces itself instead of its biome. The biome is still
    // underneath it — the walls are the walls — but naming it would bury the
    // one thing the player needs to notice.
    this.msg(`Depth ${run.depth} — ${quirk ? quirk.name : biome.name}`, quirk ? quirk.color : '#d8c8a8');
    // Once, on the floor's first visit — same rule as a biome law's arrival
    // line below. Walking back up and down again re-announces the floor by
    // name, which is enough; the whole paragraph again is not.
    if (quirk && fresh) this.msg(quirk.arrival, quirk.color);
    const law = lawFor(biomeForFloor(f));
    if (law && fresh && !quirk) this.msg(law.arrival, law.color);
    if (run.depth === FINAL_DEPTH && dir === 'down') this.msg('The air is thick with ash. Something waits below the throne.', '#c080ff');
    this.emit({ type: 'floor' });
  }

  /** Whether the stair down from here forks and no road has been taken yet. */
  forkPending(): boolean {
    const run = this.run;
    return run.depth === FORK_DEPTH && !!run.roads?.length && !run.road && !run.floors[FORK_DEPTH];
  }

  /**
   * Take one of the two roads at the fork and go down it. The other is sealed
   * for the rest of the delve. Refused unless standing on the forking stair.
   */
  chooseRoad(biome: string): boolean {
    const run = this.run;
    const s = stairsAt(this.floor, this.player.x, this.player.y);
    if (!s?.down || !this.forkPending() || !run.roads!.includes(biome)) return false;
    run.road = biome;
    const other = run.roads!.find((b) => b !== biome);
    this.msg(`You take ${ROADS[biome].name}.${other ? ` ${ROADS[other].name} is sealed behind you.` : ''}`, ROADS[biome].color);
    this.anim.transition = { t: 0, dir: 'down', done: false };
    this.sfx('stairs');
    return true;
  }

  /** Debug/playtest hook: jump a floor without walking to the stairs. */
  changeFloorForTest(dir: 'down' | 'up'): void {
    this.changeFloor(dir);
  }

  finish(outcome: 'dead' | 'extracted'): void {
    if (this.run.outcome !== 'active') return;
    this.riteDraw = null; // an open trace ends with the run, unpaid
    if (outcome === 'extracted') Tallyman.lost(this);
    else if (this.run.killedBy === enemyDef(TALLYMAN_ID).name) Tallyman.collected(this);
    this.run.outcome = outcome;
    this.emit({ type: 'end', outcome });
  }

  /**
   * How many tiles down a clear line you read the floor. A better lamp buys one
   * more tile of warning — one extra step to stop in, which at a walk is the
   * difference between reading the floor and finding it the hard way.
   */
  get lookAhead(): number {
    return 2 + (metaLevel(this.state.meta, 'lantern') > 0 ? 1 : 0) + this.derived.traits.trapSense;
  }

  /** Grid line of sight (Bresenham). `inclusive` lets the target itself be opaque. */
  los(x0: number, y0: number, x1: number, y1: number, inclusive = false): boolean {
    const f = this.floor;
    if (Boss.crossesBossBoundary(this, x0, y0, x1, y1)) return false;
    let dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let x = x0, y = y0;
    for (;;) {
      if (x === x1 && y === y1) return true;
      if (!(x === x0 && y === y0) && blocksSight(f, x, y)) return false;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
      if (inclusive && x === x1 && y === y1) return true;
    }
  }

  // -------------------------------------------------------------------------
  // Player actions
  // -------------------------------------------------------------------------

  attack(): void {
    const a = this.anim;
    if (this.busy || this.riteDraw || a.attack !== 'idle' || a.stunT > 0 || a.cast) return;
    // A swing has to be paid for in full. This used to clamp at zero and land
    // anyway at staminaPower's 40% floor, so a spent player could attack for
    // free forever. Gating on "any stamina at all" is not enough either: the
    // trickle of regen at the tail of each recovery is always a sliver above
    // zero, which kept the free swings coming. How tired you are still shows
    // in the damage, through staminaPower — it just is not free any more.
    const profile: SwingProfile = this.derived.swing;
    // Riposte: the swing after a parry is free.
    a.riposteSwing = this.derived.traits.riposte && a.riposteT > 0;
    if (a.riposteSwing) a.riposteT = 0;
    const cost = a.riposteSwing ? 0 : profile.staminaCost;
    if (this.player.stamina < cost) {
      // Throttled hard: at the bottom of the bar almost every frame is a
      // refusal, and without this the breath loops under a held button.
      if (a.windedCd <= 0) {
        a.windedCd = 1.6;
        this.sfx('winded');
      }
      return;
    }
    a.attackPower = staminaPower(this.player.stamina, this.derived.maxStamina);
    this.player.stamina = Math.max(0, this.player.stamina - cost);
    a.sinceStamina = 0;
    a.attack = 'windup';
    a.attackT = 0;
    a.attackThrow = false;
    a.attackBase = null;
    a.attackWeaponUid = null;
    a.attackSnapshot = null;
    a.attackRecovery = profile.recovery;
    a.attackDur = profile.windup;
    a.blockRaise = 0;
    Sigils.rockAndStone(this);
    Spells.breakChannels(this);
  }

  /**
   * Throw one shaft of the equipped thrown weapon.
   *
   * On its own key, not on the attack button. Attack used to throw by itself
   * whenever nothing was adjacent, which meant the weapon decided for you: you
   * could not choose to close and stab, you could not swing at a barrel, and
   * stepping back from a fight spent a javelin you were saving. A throw is a
   * decision, so it gets a key.
   */
  hurl(): boolean {
    const a = this.anim;
    if (this.busy || this.riteDraw || a.attack !== 'idle' || a.stunT > 0 || a.cast) return false;
    const thrown = this.derived.thrown;
    const base = this.state.equipment.thrown?.ref;
    if (!thrown || !base) {
      this.msg('Nothing on your belt to throw.', '#888');
      return false;
    }
    if ((this.run.thrown?.held?.[base] ?? 0) <= 0) {
      this.msg(`Out of ${itemBase(base).name.toLowerCase()} — hold R to call them back.`, '#ff9070');
      return false;
    }
    if (this.player.stamina < thrown.staminaCost) {
      if (a.windedCd <= 0) {
        a.windedCd = 1.6;
        this.sfx('winded');
      }
      return false;
    }
    a.attackPower = staminaPower(this.player.stamina, this.derived.maxStamina);
    this.player.stamina = Math.max(0, this.player.stamina - thrown.staminaCost);
    a.sinceStamina = 0;
    a.attack = 'windup';
    a.attackT = 0;
    a.attackThrow = true;
    a.attackBase = base;
    a.attackWeaponUid = this.state.equipment.thrown?.uid ?? null;
    const throwing = thrownView(this.derived);
    a.attackSnapshot = {
      ...throwing,
      // thrownView's stats, not the player's: they carry the belt's own
      // elements and leech, which belong to this throw.
      stats: { ...throwing.stats },
      traits: { ...this.derived.traits },
      swing: { ...this.derived.swing },
    };
    a.attackRecovery = thrown.recovery;
    a.attackDur = thrown.windup;
    a.blockRaise = 0;
    Spells.breakChannels(this);
    return true;
  }

  /**
   * Cast the selected battle spell from the conduit in your offhand.
   *
   * It runs through the same wind-up and recovery a throw does, so it cannot
   * be stacked on a swing, and it costs stamina from the bar you fight with
   * as well as charges from the conduit's pool. Every refusal says why.
   */
  castSpell(): boolean {
    const a = this.anim;
    if (this.busy || this.riteDraw || a.attack !== 'idle' || a.stunT > 0 || a.cast) return false;
    const conduit = this.derived.conduit;
    if (!conduit) {
      this.msg('No conduit in your offhand to cast with.', '#888');
      return false;
    }
    const spell = this.selectedSpell();
    const pool = this.run.conduit;
    if (!spell || !pool) {
      this.msg('No spells loaded. Load them at the forge\'s Spells bench.', '#888');
      return false;
    }
    // Dr. Mantis Toboggan's Rod casts on credit: what the pool lacks is
    // taken in health, but never the last point.
    const blood = Spells.bloodPrice(this, spell.charges - pool.charges);
    if (blood < 0 || blood >= this.player.hp) {
      if (blood > 0) this.msg('The rod wants more of you than you have left.', '#c04050');
      else {
        const left = Math.ceil(conduit.regrow - pool.regrow);
        this.msg(`Your conduit is spent — a charge returns in ${left}s.`, '#9a8fd8');
      }
      return false;
    }
    if (this.player.stamina < spell.stamina) {
      if (a.windedCd <= 0) {
        a.windedCd = 1.6;
        this.sfx('winded');
      }
      return false;
    }
    if (blood > 0) {
      this.player.hp -= blood;
      this.emit({ type: 'float', x: this.player.x, y: this.player.y, text: `-${blood}`, color: '#c04050' });
      this.sfx('hurt');
    }
    a.attackPower = staminaPower(this.player.stamina, this.derived.maxStamina);
    this.player.stamina = Math.max(0, this.player.stamina - spell.stamina);
    pool.charges = Math.max(0, pool.charges - spell.charges);
    a.sinceStamina = 0;
    a.attack = 'windup';
    a.attackT = 0;
    a.attackThrow = false;
    a.attackSpell = spell.id;
    a.attackBase = null;
    a.attackWeaponUid = (this.derived.conduitHand === 'weapon' ? this.state.equipment.weapon : this.state.equipment.offhand)?.uid ?? null;
    a.attackSnapshot = spellView(this.derived, spell);
    a.attackRecovery = spell.recovery;
    a.attackDur = spell.windup;
    a.blockRaise = 0;
    this.sfx('magic');
    Spells.breakChannels(this);
    return true;
  }

  // -------------------------------------------------------------------------
  // Rites
  // -------------------------------------------------------------------------

  /** The rites you know, in the order the tablet lists them. */
  knownRites(): RiteDef[] {
    const known = this.state.ritesKnown ?? [];
    return RITES.filter((r) => known.includes(r.id));
  }

  /**
   * Whether the trace input may open right now. A rite needs a conduit with
   * two charges to burn, breath, and free hands. Every refusal says why,
   * like a cast's. With no id, any rite you know will do: the drawing
   * decides which one it was.
   */
  riteReady(id?: string): boolean {
    if (id ? !findRite(id) : false) return false;
    if (id ? !(this.state.ritesKnown ?? []).includes(id) : !this.knownRites().length) {
      this.msg(id ? 'You know no such rite. Its carving is still out there.' : 'You know no rite yet. Their carvings are still out there.', '#888');
      return false;
    }
    if (!this.riteAvailable(id)) {
      const pool = this.run.conduit;
      if (!this.derived.conduit || !pool || pool.charges < RITE_CHARGE_COST) {
        this.msg(`A rite needs ${RITE_CHARGE_COST} conduit charges. They recover between casts.`, '#9a8fd8');
      } else if (this.player.stamina < RITE_STAMINA) {
        this.msg(`Not enough breath for a rite — ${RITE_STAMINA} needed.`, '#ff9070');
      } else if (!this.riteDraw) {
        this.msg('Your hands are busy — the rite waits for them.', '#888');
      }
      return false;
    }
    return true;
  }

  /** The same check with nothing to say: for buttons deciding whether to show. */
  riteAvailable(id?: string): boolean {
    if (id ? !findRite(id) || !(this.state.ritesKnown ?? []).includes(id) : !this.knownRites().length) return false;
    // Mid-stride is fine: the step finishes in the slowed world, and no new
    // one starts until the release (see beginRiteDraw).
    if (this.riteDraw || this.busy || this.anim.attack !== 'idle' || this.anim.cast || this.anim.stunT > 0) return false;
    const pool = this.run.conduit;
    if (!this.derived.conduit || !pool || pool.charges < RITE_CHARGE_COST) return false;
    if (this.player.stamina < RITE_STAMINA) return false;
    return true;
  }

  /**
   * Open the trace: the world slows and the overlay draws what follows.
   * Hands and feet stop until the release, so opening one mid-stride is
   * safe — the step you were taking is simply forgotten. An id pins the
   * trace to that one rite (the lab, and tests); without one, the mark is
   * read against every rite you know when it closes.
   */
  beginRiteDraw(id?: string): boolean {
    if (this.riteDraw || !this.riteReady(id)) return false;
    this.riteDraw = { rite: id ?? null, points: [] };
    this.held.clear();
    this.setBlock(false);
    Spells.breakChannels(this);
    this.sfx('sigil');
    return true;
  }

  /** One sampled point of the trace, in 0..1 across the view. */
  addRitePoint(x: number, y: number): void {
    const draw = this.riteDraw;
    if (!draw || !Number.isFinite(x) || !Number.isFinite(y)) return;
    // Thin long strokes instead of silently cutting off their final legs. In
    // place: the trace's fire knows a stroke by its array, and a new array
    // would read as a new stroke and wipe it mid-draw.
    const pts = draw.points;
    if (pts.length >= 1024) {
      let keep = 0;
      for (let i = 0; i < pts.length; i++) if (i % 2 === 0 || i === pts.length - 1) pts[keep++] = pts[i];
      pts.length = keep;
    }
    const last = draw.points[draw.points.length - 1];
    if (last && Math.hypot(x - last.x, y - last.y) < 0.004) return;
    draw.points.push({ x, y });
  }

  /** Drop an open trace unpaid: menus, pauses and mode changes take it, never the rite. */
  cancelRiteDraw(): void {
    this.riteDraw = null;
  }

  /** The rites an open trace is read against: the pinned one, else all you know. */
  riteCandidates(draw: { rite: string | null } | null = this.riteDraw): RiteDef[] {
    if (!draw) return [];
    const pinned = findRite(draw.rite);
    return pinned ? [pinned] : this.knownRites();
  }

  /**
   * Close the trace and pay for it. The stamina and two charges burn
   * whatever the trace grades — a botch backfires on top, it never refunds.
   */
  endRiteDraw(): boolean {
    const draw = this.riteDraw;
    this.riteDraw = null;
    if (!draw || draw.points.length === 0) return false;
    // A run that ended mid-trace (killed while the world was slowed) casts
    // nothing: the trace is dropped unpaid, and a botch cannot lift the dead.
    if (this.run.outcome !== 'active' || this.player.hp <= 0) return false;
    const read = recogniseRite(draw.points, this.riteCandidates(draw));
    if (!read) return false;
    const pool = this.run.conduit;
    if (!pool || pool.charges < RITE_CHARGE_COST) return false;
    this.player.stamina = Math.max(0, this.player.stamina - RITE_STAMINA);
    this.anim.sinceStamina = 0;
    const charges = RITE_CHARGE_COST;
    pool.charges -= charges;
    pool.regrow = 0;
    const { def, grade } = read;
    this.events.push({ type: 'rite', rite: def.id, grade, points: draw.points.map(p => ({ ...p })) });
    if (grade === 'botch') {
      this.msg(`The ${def.name} turns in your hands!`, '#ff6a50');
      Spells.botchedRite(this, def);
      return true;
    }
    if (def.id === 'glacial_tomb') Spells.castGlacialTomb(this, def, grade);
    else if (def.id === 'judgement') Spells.castJudgement(this, def, grade, charges);
    else if (def.id === 'penguining') Spells.castPenguining(this, def, grade);
    else Spells.castMeteor(this, def, grade, charges);
    return true;
  }

  /** Seconds banked toward fire's next bite, and since the last word about it. */
  fireTick = 0;
  surfaceMsgCd = 0;

  /**
   * Begin charging returns for the equipped base across the run.
   *
   * Hold to channel: each shaft takes RETRIEVE_PER_SHAFT to leave the
   * floor. Release stops further launches; shafts already airborne still land.
   */
  retrieve(held = true): boolean {
    const a = this.anim;
    if (!held) {
      a.retrieving = null;
      return false;
    }
    if (a.retrieving) return true;
    const base = this.state.equipment.thrown?.ref;
    const thrown = this.derived.thrown;
    if (!base || !thrown) {
      this.msg('Nothing on your belt to call back.', '#888');
      return false;
    }
    if (this.busy || (a.attack !== 'idle' && !a.attackThrow) || a.stunT > 0 || a.cast) return false;
    const count = Thrown.retrievableCount(this, base);
    if (!count) {
      this.msg(`No ${itemBase(base).name.toLowerCase()} left to retrieve.`, '#888');
      return false;
    }
    a.retrieving = { base, left: count, t: RETRIEVE_PER_SHAFT };
    this.msg(`You raise your hand. ${count} ${itemBase(base).name.toLowerCase()} to retrieve.`, '#c8b890');
    return true;
  }

  /**
   * Every shaft of the belted base, wherever it is: in hand, on the floor, or
   * flying home. The three used to be shown — and counted — separately, which
   * is how the call could promise shafts the stock never received: the counter
   * moved when a shaft left the floor, the stock only when one arrived, and a
   * stop between the two lost the difference.
   */
  thrownCounts(): { held: number; cap: number; floor: number; flying: number; calling: boolean } | null {
    const base = this.state.equipment.thrown?.ref;
    const thrown = this.derived.thrown;
    if (!base || !thrown) return null;
    const floor = Thrown.thrownOnFloors(this, base);
    let flying = 0;
    for (const pr of this.projectiles) if (pr.returning && pr.thrownBase === base) flying++;
    return {
      held: this.run.thrown.held[base] ?? 0,
      cap: this.derived.thrownCapacity,
      floor,
      flying,
      calling: this.anim.retrieving?.base === base,
    };
  }

  /**
   * Begin a cast.
   *
   * Every refusal says why. It used to return false in silence for six
   * different reasons — no sigil attuned, still cooling, walking, mid-swing,
   * stunned, out of breath — so pressing the key and having nothing at all
   * happen was the normal experience of the feature, and indistinguishable
   * from it being broken.
   */
  castSigil(): boolean {
    const active = this.run.sigil;
    const a = this.anim;
    if (!active) {
      this.msg('No sigil attuned. Inscribe and attune one at the forge.', '#888');
      return false;
    }
    const def = sigil(active.id);
    if (a.cast) return false;
    if (this.riteDraw) return false;
    if (active.cd > 0) {
      this.msg(`${def.name} is still cold — ${Math.ceil(active.cd)}s.`, '#888');
      return false;
    }
    if (this.busy || this.moving || a.attack !== 'idle' || a.stunT > 0) {
      this.msg('You must stand still to cast.', '#888');
      return false;
    }
    if (this.player.stamina < def.stamina) {
      this.msg(`Not enough breath for the ${def.name} — ${def.stamina} needed.`, '#ff9070');
      return false;
    }
    this.player.stamina -= def.stamina;
    a.sinceStamina = 0;
    a.blockRaise = 0;
    a.cast = { id: def.id, t: def.cast };
    this.msg(`You raise the ${def.name}...`, '#9a8fd8');
    this.sfx('sigil');
    return true;
  }

  /** Bespoke legendaries this playthrough has turned up, oldest first. */
  get seenUniques(): string[] {
    return (this.state.lifetime.uniquesSeen ??= []);
  }

  /** Gear below this rarity drops identified: the Appraiser's second rank. */
  get identifyBelow(): Rarity | undefined {
    return metaLevel(this.state.meta, 'appraiser') >= 2 ? Rarity.Epic : undefined;
  }

  /** Relics this playthrough has identified, which is what opens a codex entry. */
  get knownUniques(): string[] {
    return (this.state.lifetime.uniquesKnown ??= []);
  }

  /** In a mimic's jaws: every other action waits for the bite. */
  private get grabbed(): boolean {
    return this.floor.enemies.some((e) => (e.grabT ?? 0) > 0 && e.ai !== 'dead');
  }

  /** What [F] would do right now, for the prompt. */
  interactionHint(): string | null {
    if (this.busy) return null;
    const f = this.floor;
    const t = this.frontTile();
    const door = doorAt(f, t.x, t.y);
    if (door) {
      if (isBossDoor(f, door) && door.locked && Boss.bossAlive(this)) return 'Sealed by fog';
      if (isBossDoor(f, door) && !door.open && !door.locked) return 'Part the fog';
      if (door.open) return enemyAt(f, t.x, t.y) ? null : 'Close door';
      if (door.locked) return this.run.keys.includes(door.keyId!) ? 'Unlock door' : 'Locked';
      return 'Open door';
    }
    if (secretAt(f, t.x, t.y)) return 'Push the marked wall';
    const trap = trapAt(f, t.x, t.y);
    if (trap && trap.armed && trap.found) return `Disarm ${TRAPS[trap.kind].name.toLowerCase()}`;
    const p = propAt(f, t.x, t.y);
    if (p && !p.used) {
      if (p.kind === 'chest') return 'Open chest';
      if (p.kind === 'carving') return 'Study the carving';
      if (p.kind === 'campfire') return 'Rest at the fire';
      if (p.kind === 'shrine') {
        // A stone that has already taken coin names its rising price and how
        // many offerings it has left, so the second and third are decisions.
        if (shrineKind(p) === 'coffer' && (p.offerings ?? 0) > 0) {
          const made = p.offerings ?? 0;
          return `${SHRINE_PROMPT.coffer(this.offeringCost(made))} (${COFFER_MAX_OFFERINGS - made} of ${COFFER_MAX_OFFERINGS} left)`;
        }
        return SHRINE_PROMPT[shrineKind(p)](this.offeringCost(p.offerings ?? 0));
      }
      if (isVessel(p)) return `Smash ${VESSELS[p.kind].label}`;
    }
    // A pile sharing the portal's tile wins the prompt, so loot that ended up
    // under a portal (as boss drops used to) can still be picked up.
    const portal = Shrines.portalHere(this);
    if (portal) return this.pickupNear() ? 'Search' : 'Step through the portal';
    if (Shrines.townPortalHere(this)) return this.pickupNear() ? 'Search' : 'Step through to Bleakmere';
    const s = stairsAt(f, t.x, t.y);
    if (s) return s.down ? `Descend to depth ${this.run.depth + 1}` : this.run.depth === 1 ? 'Leave the dungeon' : `Climb to depth ${this.run.depth - 1}`;
    if (this.pickupNear()) return 'Search';
    const morsel = this.morselNear();
    if (morsel) return `Eat the ${morsel.kind}${this.player.hp >= this.derived.maxHp ? ' (you are not hurt)' : ''}`;
    return null;
  }

  /**
   * One-button play (touch): swing at enemies, breakables and empty air;
   * otherwise do whatever [F] would (loot, open, pray, push, take the stairs).
   */
  contextAction(): { kind: 'attack' | 'interact'; label: string } {
    const f = this.floor;
    for (let d = 1; d <= this.derived.swing.reach; d++) {
      const t = this.frontTile(d);
      if (enemyAt(f, t.x, t.y)) return { kind: 'attack', label: '' };
      if (d === 1 && crackAt(f, t.x, t.y)) return { kind: 'attack', label: '' };
      // Something you can see hiding right in front of you is a target too.
      const hidden = d === 1 ? lurkerAt(f, t.x, t.y) : undefined;
      if (hidden && (hidden.lurk === 'buried' || hidden.spotted)) return { kind: 'attack', label: '' };
      if (blocksSight(f, t.x, t.y)) break;
    }
    const hint = this.interactionHint();
    if (!hint || hint.startsWith('Smash') || hint === 'Close door') return { kind: 'attack', label: '' };
    // A pile underfoot must never steal the swing: killing the first of two
    // monsters drops loot on your tile, and on touch that turned every tap
    // into the loot window instead of a hit on the second one. Doors, stairs
    // and portals still win, since running is a legitimate answer to a fight.
    if ((hint === 'Search' || hint.startsWith('Eat the ')) && Shrines.threatNear(this)) return { kind: 'attack', label: '' };
    return { kind: 'interact', label: shortLabel(hint) };
  }

  /** One rest a fire: health and breath back, and the fire is spent. Not while hunted, and not wasted on a whole hero. */
  private restAtFire(p: Prop): void {
    if (this.floor.enemies.some((e) => e.ai !== 'dead' && e.alert > 0)) {
      this.msg('Not while something is hunting you.', '#ffb070');
      return;
    }
    if (this.player.hp >= this.derived.maxHp) {
      this.msg('You are not hurt. The fire will keep.', '#b0a890');
      return;
    }
    p.used = true;
    const healed = Vitals.heal(this, this.derived.maxHp * CAMPFIRE_HEAL);
    this.player.stamina = this.derived.maxStamina;
    this.emit({ type: 'float', x: this.player.x, y: this.player.y, text: `+${healed}`, color: '#80e080' });
    this.sfx('drink');
    this.msg('You sit by the fire until it burns down. For a moment, nothing wants you dead.', '#ffcf90');
  }

  /** Collapse the open portal wherever it is. Safe to call with none open. */
  closeTownPortal(): void {
    const open = this.run.portal;
    if (!open) return;
    const floor = this.run.floors[open.depth - 1];
    if (floor) floor.props = floor.props.filter((p) => p.kind !== 'town_portal');
    this.run.portal = null;
  }

  pickupNear(): Pickup | undefined {
    const f = this.floor;
    const t = this.frontTile();
    return (
      f.pickups.find((p) => p.x === this.player.x && p.y === this.player.y && (p.items.length || p.flaskShard)) ??
      f.pickups.find((p) => p.x === t.x && p.y === t.y && (p.items.length || p.flaskShard) && !blocksSight(f, t.x, t.y))
    );
  }

  morselNear() {
    const t = this.frontTile();
    return (this.floor.morsels ?? []).find((m) =>
      (m.x === this.player.x && m.y === this.player.y) || (m.x === t.x && m.y === t.y && !blocksSight(this.floor, t.x, t.y)),
    );
  }

  interact(): void {
    if (this.busy || this.moving || this.grabbed || this.riteDraw) return;
    const f = this.floor;
    const t = this.frontTile();

    const door = doorAt(f, t.x, t.y);
    if (door) {
      if (isBossDoor(f, door) && door.locked && Boss.bossAlive(this)) {
        this.msg('Sealed by fog. The King must fall.', '#c0a0ff');
        this.sfx('locked', t.x, t.y);
        return;
      }
      if (door.open) {
        if (enemyAt(f, t.x, t.y)) return;
        door.open = false;
        this.sfx('door', t.x, t.y);
        return;
      }
      if (door.locked) {
        const key = f.keys.find((k) => k.id === door.keyId);
        if (!this.run.keys.includes(door.keyId!)) {
          this.msg(`Locked. It needs the ${key?.name ?? 'right key'}.`, '#c8a060');
          this.sfx('locked', t.x, t.y);
          return;
        }
        this.run.keys = this.run.keys.filter((k) => k !== door.keyId);
        door.locked = false;
        this.msg(`The ${key?.name ?? 'key'} turns. The vault opens.`, '#ffe08a');
        this.sfx('unlock', t.x, t.y);
      }
      door.open = true;
      this.sfx('door', t.x, t.y);
      Traps.reveal(this);
      return;
    }

    const trap = trapAt(f, t.x, t.y);
    if (trap && trap.armed && trap.found) {
      Traps.disarm(this, trap);
      return;
    }

    const secret = secretAt(f, t.x, t.y);
    if (secret) {
      secret.found = true;
      f.tiles[t.y * f.width + t.x] = FLOOR;
      this.sfx('secret', t.x, t.y);
      this.msg('The marked stones grind aside. A hidden room!', '#e8d8a0');
      this.emit({ type: 'secret', x: t.x, y: t.y });
      Traps.reveal(this);
      return;
    }

    const p = propAt(f, t.x, t.y);
    if (p && !p.used) {
      if (isVessel(p)) {
        Loot.breakProp(this, p);
        return;
      }
      if (p.kind === 'chest') {
        const tier = p.tier === 'none' ? 'chest' : p.tier;
        if (p.mimic) {
          // Its recovery is frozen while it chews, so this is the beat after the bite.
          const mimic = Loot.wakeMimic(this, p, 0.8);
          mimic.grabT = MIMIC_GRAB;
          const a = this.anim;
          a.stunT = Math.max(a.stunT, MIMIC_GRAB + MIMIC_SPAT);
          a.blockRaise = 0;
          this.held.clear();
          this.setBlock(false);
          this.sfx('alert', p.x, p.y);
          this.emit({ type: 'shake', amount: 0.8 });
          this.msg('The lid snaps shut on you — the chest grabs you and tries to eat you whole!', '#ff6a50');
          return;
        }
        p.used = true;
        this.sfx('chest', p.x, p.y);
        const loot = Loot.chestLoot(this, p, tier);
        if (loot.lost.length) this.msg(`Your blows cost you: ${summarizeLost(loot.lost)}.`, '#d0a070');
        const sigilDrop = Loot.rollSigil(this, 
          `chest:${p.id}`,
          tier === 'vault' || tier === 'secret' ? 0.22 : 0.03 * clamp((this.run.depth - 1) / 4, 0, 1),
        );
        if (sigilDrop) loot.items.push(sigilDrop);
        const tomeDrop = Loot.rollTome(this, `chest:${p.id}`, tomeChance(tier, this.run.depth));
        if (tomeDrop) loot.items.push(tomeDrop);
        let pk = Loot.dropLoot(this, p.x, p.y, loot.items, 0);
        if ((tier === 'vault' || tier === 'secret') && (this.state.flask?.shards ?? 0) < 3 && createRng(hashString(`flask-shard:${f.seed}:${p.id}`)).chance(0.04)) {
          pk ??= { id: `shard_${p.id}`, x: p.x, y: p.y, items: [], gold: 0 };
          pk.flaskShard = true;
          if (!f.pickups.includes(pk)) f.pickups.push(pk);
        }
        if (loot.gold) {
          this.run.gold += loot.gold;
          this.run.stats.goldFound += loot.gold;
          this.emit({ type: 'float', x: p.x, y: p.y, text: `+${gold(loot.gold)}`, color: '#ffd24a' });
          this.sfx('gold');
        }
        if (pk) this.emit({ type: 'loot', pickupId: pk.id });
        else this.msg('The chest is empty.', '#888');
        return;
      }
      if (p.kind === 'shrine') {
        p.used = true;
        Shrines.pray(this, p);
        // A refused prayer (too poor, too hurt) puts the shrine back unused.
        const pilgrim = runOath(this.run, 'pilgrim');
        if (p.used && pilgrim) {
          pilgrim.prayers = (pilgrim.prayers ?? 0) + 1;
          if (pilgrim.prayers === PILGRIM_PRAYERS) this.msg(`${PILGRIM_PRAYERS} shrines. The Pilgrim's oath is met: now bring it home.`, OATHS.pilgrim.color);
        }
        return;
      }
      if (p.kind === 'carving') {
        Features.studyCarving(this, p);
        return;
      }
      if (p.kind === 'campfire') {
        this.restAtFire(p);
        return;
      }
    }

    const portal = Shrines.portalHere(this);
    const town = Shrines.townPortalHere(this);
    if (portal || town) {
      // No slipping out of the throne fight through a town portal: the fog
      // holds you until the King falls. His own exit portal only exists
      // after that, so it is never blocked.
      if (town && Boss.playerInThrone(this) && Boss.bossAlive(this)) {
        this.msg('The fog smothers the portal. No way out but through him.', '#c0a0ff');
        this.sfx('locked');
        return;
      }
      const loose = this.pickupNear();
      if (loose) {
        this.emit({ type: 'loot', pickupId: loose.id });
        return;
      }
      this.sfx('recall');
      // The boss's portal is the way out; a town portal keeps the run alive.
      if (portal) this.finish('extracted');
      else this.emit({ type: 'town' });
      return;
    }

    const s = stairsAt(f, t.x, t.y);
    if (s) {
      // Interacting with stairs is one step, not a held movement key.
      this.queued = 'forward';
      return;
    }

    // A corpse usually leaves loot and food on the same tile. The pile wins:
    // eating first cost a 1.2s chew (and, at full health, the food itself)
    // before you could search. The loot window offers the food as well, so a
    // pile you only half-empty never hides the morsel under it; once the pile
    // is gone, [F] eats. Food still loses to doors and stairs above.
    const pk = this.pickupNear();
    if (pk) {
      this.emit({ type: 'loot', pickupId: pk.id });
      return;
    }
    Inventory.eatMorsel(this);
  }

  /** See `eatMorsel` in src/world/inventory.ts. */
  eatMorsel(): boolean {
    return Inventory.eatMorsel(this);
  }

  /** What an offering stone asks for at this depth. */
  offeringCost(offeringsMade = 0): number {
    // Every paid offering raises the next by 75%: the stone is a sink that
    // gets thirstier. D1 runs 55 → 96 → 168; D6 runs 180 → 315 → 551.
    return Math.round((30 + 25 * this.run.depth) * Math.pow(COFFER_PRICE_GROWTH, Math.max(0, offeringsMade)));
  }

  /** See `take` in src/world/inventory.ts. */
  take(pickupId: string, uid?: string): number {
    return Inventory.take(this, pickupId, uid);
  }

  /** See `canTake` in src/world/inventory.ts. */
  canTake(item: Item): boolean {
    return Inventory.canTake(this, item);
  }

  /** See `drop` in src/world/inventory.ts. */
  drop(uid: string, pickupId?: string): void {
    return Inventory.drop(this, uid, pickupId);
  }

  /** See `unidentifiedItems` in src/world/inventory.ts. */
  unidentifiedItems(): Item[] {
    return Inventory.unidentifiedItems(this);
  }

  /** See `use` in src/world/inventory.ts. */
  use(uid: string, targetUid?: string): void {
    return Inventory.use(this, uid, targetUid);
  }

  /** See `quickRefs` in src/world/inventory.ts. */
  quickRefs(): string[] {
    return Inventory.quickRefs(this);
  }

  /** See `moveQuick` in src/world/inventory.ts. */
  moveQuick(from: number, to: number): void {
    return Inventory.moveQuick(this, from, to);
  }

  /** See `quickUse` in src/world/inventory.ts. */
  quickUse(slot: number): void {
    return Inventory.quickUse(this, slot);
  }

  // -------------------------------------------------------------------------
  // Enemies
  // -------------------------------------------------------------------------

  /**
   * What is under your feet that you cannot look down at: pitch about to
   * catch, or fire already biting. The HUD shows it the way it shows
   * Threshold's ground, as light coming up off the bottom of the frame.
   */
  underfoot(): 'pitch' | 'fire' | null {
    const p = this.player;
    if (burningAt(this.floor, p.x, p.y)) return 'fire';
    return this.pitchFuses.some((fz) => fz.x === p.x && fz.y === p.y) ? 'pitch' : null;
  }

  fogWarned = false;

  /** Monsters winding up or mid-flurry this frame, for `DifficultyDef.maxAttackers`. */
  committed = 0;
  /** The ones among them you cannot see, for `BLIND_ATTACKERS`. */
  blindside = 0;

  /** True while a raised guard can still turn a blow aside — the renderer's tell. */
  get parryWindow(): boolean {
    const base = PARRY_WINDOW * this.diff.parryWindow * (this.derived.conduitHand === 'offhand' ? CONDUIT_PARRY_WINDOW : 1);
    return (this.anim.parryArmed && this.anim.blockT <= base) || this.anim.rangedParryT > 0;
  }

  facingName(): string {
    return DIR_NAMES[this.player.facing];
  }

  /** Living enemies the player can currently see (for the map). */
  visibleEnemies(): Set<string> {
    const out = new Set<string>();
    const p = this.player;
    for (const e of this.floor.enemies) {
      if (e.ai === 'dead' || e.lurk) continue;
      if (manhattan(e.x, e.y, p.x, p.y) <= 8 && this.los(p.x, p.y, e.x, e.y)) out.add(e.id);
    }
    return out;
  }

  /** Remaining free backpack slots (for the HUD). */
  get freeSlots(): number {
    return freeSlots(this.run.backpack);
  }

  /** Carried light after temporary sigil effects. */
  get playerLightRadius(): number {
    if (this.anim.snuffT > 0) return 2.5;
    const lightless = this.run.seals?.includes('lightless') ? LIGHTLESS_LIGHT : 0;
    return Math.max(2.5, lightRadius(this.state.meta) + this.derived.traits.light - lightless);
  }

  /** Base item info for the viewmodel. */
  weaponArt(): { id: string; materialId?: string } {
    // Casting holds the sigil up in front of you. It is the only tell that a
    // cast is happening at all from inside the view, and the lit frame in the
    // back half is what makes the moment it lands readable — without it a
    // sigil was a key that spent stamina and nothing more.
    const casting = this.anim.cast;
    if (casting) {
      const def = findSigil(casting.id);
      const total = def?.cast ?? 1;
      return { id: casting.t <= total * 0.45 ? 'vm_sigil_lit' : 'vm_sigil' };
    }
    // A throw shows no viewmodel of its own. The shaft leaves the player and
    // becomes a projectile; drawing a fistful of javelins for the length of the
    // wind-up put a second pair of hands in the frame beside the ones already
    // holding your weapon, which is not how anybody throws anything.
    const w = this.state.equipment.weapon;
    if (!w) return { id: 'vm_fist' };
    // A Stave casts from the weapon hand, so its stone lights there, for the
    // back half of the wind-up and the release, as a wand's does in the other.
    const a = this.anim;
    const c = this.derived.conduit;
    if (c && this.derived.conduitHand === 'weapon' && a.attackSpell
      && (a.attack === 'recover' || (a.attack === 'windup' && a.attackT > a.attackDur * 0.5))) {
      return { id: c.castViewmodel, materialId: w.materialId };
    }
    return { id: viewmodelFor(itemBase(w.ref)), materialId: w.materialId };
  }
}

export { PITCH_EVERY, PITCH_FUSE, SHADOW_STEP_EVERY, SHADOW_STEP_SECONDS } from './boss';

export { GLACIAL_TOMB_SECONDS, GLACIAL_TOMB_SIGHT_SECONDS, JUDGEMENT_POWER_PER_CHARGE, JUDGEMENT_SPARE_HP, METEOR_FALL_SECONDS, METEOR_POWER_PER_CHARGE, RITE_BOTCH_FREEZE, RITE_SIGHT, SPELL_FX_SECONDS, judgementEnds } from './spells';

export { COFFER_FIZZLE } from './shrines';
