/*
 * Headless playtest harness.
 *
 * docs/NEXT.md asks for this before any balance knob is touched: "Balance work
 * without numbers is vibes." It plays N seeded runs with one scripted policy and
 * reports distributions, so two builds can be compared rather than argued about.
 *
 * The bot is not a good player. It is a *consistent* one, which is the only
 * property that makes a before/after number mean anything. It sees the whole
 * floor (no exploration model), walks straight at what it wants, fights what
 * gets in the way, and goes home when it is hurt or full.
 */
import { createRng, Rng } from '../src/core/rng';
import { DIRS, DX, DY, Dir } from '../src/core/dir';
import { newGame } from '../src/state/game-state';
import { DifficultyId } from '../src/data/difficulty';
import { GameState } from '../src/state/game-state';
import { startRun, endRun, syncLoadout } from '../src/systems/run';
import { addItem, removeItem } from '../src/state/inventory';
import { World, WorldEvent } from '../src/world/world';
import { Floor, EnemyState, blocksMove, blocksSight, enemyAt, propAt, doorAt, tileAt, inBounds, FLOOR } from '../src/systems/dungeon';
import { ConduitSpellDef } from '../src/data/conduit-spells';
import { burningAt, oilBarrelAt, surfaceAt, surfaceKindAt } from '../src/systems/surfaces';
import { VENT_TELL } from '../src/data/surfaces';
import { biomeForFloor } from '../src/data/biomes';
import { enemyDef, BOSS_ID } from '../src/data/enemies';
import { bestiaryEntry } from '../src/systems/bestiary';
import { FINAL_DEPTH } from '../src/data/biomes';
import { dropIntoThroneRoom } from '../src/dev/boss-arena';
import { itemValue } from '../src/systems/items';
import { Equipment } from '../src/systems/player';
import { MetaLevels, META_UPGRADES } from '../src/systems/meta';
import { durability } from '../src/systems/items';
import { SIM_STEP } from '../src/core/fixed-clock';

/** The bot steps the world exactly as the game does. */
const DT = SIM_STEP;

export interface Policy {
  /** Probability of timing a real parry when an adjacent enemy winds up. */
  parrySkill: number;
  /** Drink below this fraction of max health. */
  drinkAt: number;
  /** Turn back for the stairs up below this fraction of max health. */
  fleeAt: number;
  /** Deepest floor this bot will try for. */
  targetDepth: number;
  /** Real seconds of sim allowed per floor before it gives up and moves on. */
  floorBudget: number;
  /** Loot urns as well as chests. */
  lootUrns: boolean;
  /** Seek the Ashen King on depth six before leaving. */
  fightBoss?: boolean;
  /**
   * Probability of sidestepping off the line when a ranged attacker (or the
   * King's volley) winds up in line at range, decided once per wind-up. Off
   * by default, so every profile that predates it keeps measuring what it did.
   */
  dodgeSkill?: number;
  /**
   * Swing only into an opening: an adjacent enemy recovering or reeling,
   * guard up otherwise. A swing still recovering when the next blow lands
   * cannot become a parry, so a bot that swings whenever it can never gets
   * to use its parry skill against anything with a short gap between blows.
   */
  patient?: boolean;
  /**
   * Use the conduit when one is worn and spells are loaded. Off by default, so
   * every profile that predates the battlemage keeps measuring what it did.
   */
  cast?: boolean;
  /**
   * Throw from the belt when one is worn: at anything coming down a line from
   * two tiles or more, and call the shafts back (hold R) once nothing is
   * hunting it. Off by default, so every profile that predates it keeps
   * measuring what it did.
   */
  throw?: boolean;
  /**
   * Once a mimic has bitten this save, the chance of reading the tell on the
   * next one and striking it awake instead of opening it, decided once per
   * chest. A person learns the chest from the first bite; a bot without this
   * opens every mimic it meets and dies to the second. Off by default.
   */
  wary?: number;
  /** Collects a line per decision. Debugging only — it is very noisy. */
  trace?: string[];
  /**
   * Fuzzing: the chance each tick of a random input on top of the bot's own
   * (a move, a swing, the guard, a sip, an item, a rite, ...), drawn from its
   * own stream so a run without it is the run it always was.
   */
  chaos?: number;
  /** Called after every tick with the world, for invariant checks. Must not change it. */
  onTick?: (w: World, tick: number) => void;
}

export const DEFAULT_POLICY: Policy = {
  parrySkill: 0.35,
  drinkAt: 0.5,
  fleeAt: 0.22,
  targetDepth: 6,
  floorBudget: 300,
  lootUrns: true,
};

export interface RunReport {
  seed: number;
  outcome: 'dead' | 'extracted' | 'timeout';
  depth: number;
  deepest: number;
  bossKilled: boolean;
  killedBy?: string;
  kills: number;
  time: number;
  gold: number;
  renown: number;
  itemsKept: number;
  valueKept: number;
  damageTaken: Record<string, number>;
  sips: number;
  morselsEaten: number;
  morselsRotted: number;
  parries: number;
  hitsTaken: number;
  blockedHits: number;
  trapsSprung: number;
  /** What the pack was carrying when it was dropped. Only a death loses anything. */
  itemsLost: number;
  valueLost: number;
  /** Casts released, by spell id; casts that struck nothing; hexes that took. */
  casts: Record<string, number>;
  /** Shafts thrown, and seconds spent with the call-back running. */
  throws: number;
  calling: number;
  spellMisses: number;
  hexes: number;
  /** Surfaces at work, whoever set them off: oil lit, monsters frozen, monsters slipping, monsters burned to death. */
  hazards: { lit: number; frozen: number; slips: number; burned: number };
  /** Most backpack slots occupied at any point, against the pack's capacity. */
  peakSlots: number;
  /** What those slots held at the peak, by item kind. */
  peakMix: Record<string, number>;
  capacity: number;
  brokenAtEnd: number;
  perFloor: FloorReport[];
  /** On a death in the throne room: the King's health left, and whether the bot was already trying to leave. */
  throneDeath?: { kingHp: number; leaving: boolean };
}

export interface FloorReport {
  depth: number;
  time: number;
  kills: number;
  enemies: number;
  containersLooted: number;
  containersTotal: number;
  items: number;
  hpLost: number;
  hpFracAtExit: number;
  /** Morsels whose chew started, and the share of max health they carried. */
  morsels: number;
  food: number;
}

// --- navigation --------------------------------------------------------------

/**
 * Passability for *planning*. `blocksMove` is the truth for a step that is
 * happening now, and it counts a shut door as a wall — correct in the sim, and
 * useless to a planner, which needs to know that the door is a door and can be
 * opened. Locked doors stay closed to the planner until the key is in hand.
 */
function passable(f: Floor, x: number, y: number, keys: string[]): boolean {
  if (!inBounds(f, x, y)) return false;
  if (tileAt(f, x, y) !== FLOOR) return false;
  const d = doorAt(f, x, y);
  if (d && !d.open && d.locked && !(d.keyId && keys.includes(d.keyId))) return false;
  const p = propAt(f, x, y);
  // Urns and barrels are smashed through; chests and shrines are walked around.
  // An oil barrel is never smashed through: it would leave the bot in a pool.
  if (p && p.blocking && (p.oil || (p.kind !== 'urn' && p.kind !== 'barrel' && p.kind !== 'root_cache'))) return false;
  // Burning oil is walked around, and a vent while it glows or burns, like a
  // player would. A quiet vent is walked over: walling them off for good
  // shut the bot out of rooms whose only way in ran across one.
  if (burningAt(f, x, y)) return false;
  const vent = surfaceAt(f, x, y);
  if (vent?.kind === 'vent' && ((vent.t ?? 0) <= VENT_TELL + 0.6 || (vent.burst ?? 0) > 0)) return false;
  return true;
}

function bfsFrom(f: Floor, sx: number, sy: number, keys: string[] = []): Int32Array {
  const W = f.width, H = f.height;
  const dist = new Int32Array(W * H).fill(-1);
  const q = [sy * W + sx];
  dist[sy * W + sx] = 0;
  for (let h = 0; h < q.length; h++) {
    const i = q[h], x = i % W, y = (i / W) | 0;
    for (const d of DIRS) {
      const nx = x + DX[d], ny = y + DY[d];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = ny * W + nx;
      if (dist[n] >= 0) continue;
      if (!passable(f, nx, ny, keys)) continue;
      dist[n] = dist[i] + 1;
      q.push(n);
    }
  }
  return dist;
}

/** First step of a shortest path from the player toward (tx,ty), or null. */
function stepToward(f: Floor, px: number, py: number, tx: number, ty: number, keys: string[] = []): [number, number] | null {
  const W = f.width;
  const dist = bfsFrom(f, tx, ty, keys);
  if (dist[py * W + px] <= 0) return null;
  let best: [number, number] | null = null;
  let bestD = dist[py * W + px];
  for (const d of DIRS) {
    const nx = px + DX[d], ny = py + DY[d];
    const n = ny * W + nx;
    if (n < 0 || n >= dist.length || dist[n] < 0) continue;
    if (dist[n] < bestD) { bestD = dist[n]; best = [nx, ny]; }
  }
  return best;
}

function dirTo(px: number, py: number, tx: number, ty: number): Dir | null {
  for (const d of DIRS) if (px + DX[d] === tx && py + DY[d] === ty) return d;
  return null;
}

// --- the bot -----------------------------------------------------------------

const CHAOS_MOVES = ['forward', 'back', 'left', 'right', 'turnLeft', 'turnRight'] as const;

/** A random input a player could give, through the same API the game's input code uses. */
function chaosInput(w: World, r: Rng): void {
  const pack = w.run.backpack.items;
  switch (r.int(0, 16)) {
    case 0: w.press(r.pick(CHAOS_MOVES)); break;
    case 1: w.release(r.pick(CHAOS_MOVES)); break;
    case 16: w.dodge(); break;
    case 2: w.attack(); break;
    case 3: w.setBlock(r.chance(0.5)); break;
    case 4: w.sipFlask(); break;
    case 5: w.interact(); break;
    case 6: w.hurl(); break;
    case 7: w.castSigil(); break;
    case 8: w.castSpell(); break;
    case 9: w.nextSpell(); break;
    case 10: w.retrieve(r.chance(0.5)); break;
    case 11: if (pack.length) w.use(r.pick(pack).uid); break;
    case 12: w.quickUse(r.int(0, 3)); break;
    case 13: { const pk = w.pickupNear(); if (pk) w.take(pk.id); break; }
    case 14: if (pack.length && r.chance(0.3)) w.drop(r.pick(pack).uid); break;
    case 15:
      if (w.riteDraw) {
        for (let i = 0; i < 4; i++) w.addRitePoint(r.float(0, 1), r.float(0, 1));
        if (r.chance(0.5)) w.endRiteDraw(); else w.cancelRiteDraw();
      } else w.beginRiteDraw();
      break;
  }
}

class Bot {
  private floorStart = 0;
  private lastHp: number;
  private blockedUntil = 0;
  private parryFor: string | null = null;
  /** The wind-up the last dodge decision was for, and whether it said to dodge. */
  private dodgeFor: string | null = null;
  private dodging = false;
  private stuck = 0;
  private leaving = false;
  /** Piles the pack had no room for. Walked past, never edited. */
  private skipped = new Set<string>();
  /** Chests already judged under `wary`: whether the tell was read. */
  private doubted = new Map<string, boolean>();
  private killsAtFloorStart = 0;
  private lastPos = '';
  report: RunReport;
  private floorRep!: FloorReport;
  private containersAtStart = 0;
  private knownMorsels = new Map<number, Set<string>>();

  private chaosRng: Rng;
  private ticks = 0;

  /** One tick of the world, with any chaos input first and the onTick hook after. */
  advance(): void {
    const w = this.w;
    if (this.policy.chaos && this.chaosRng.chance(this.policy.chaos)) chaosInput(w, this.chaosRng);
    w.update(DT);
    this.policy.onTick?.(w, this.ticks++);
  }

  constructor(private w: World, private policy: Policy, seed: number, private rng: Rng) {
    this.chaosRng = createRng(seed ^ 0x5eed);
    this.lastHp = w.player.hp;
    this.report = {
      seed, outcome: 'timeout', depth: 1, deepest: 1, bossKilled: false, kills: 0, time: 0, gold: 0, renown: 0,
      itemsKept: 0, valueKept: 0, damageTaken: {}, sips: 0, morselsEaten: 0, morselsRotted: 0, parries: 0, hitsTaken: 0,
      blockedHits: 0, trapsSprung: 0, itemsLost: 0, valueLost: 0, casts: {}, throws: 0, calling: 0, spellMisses: 0, hexes: 0, hazards: { lit: 0, frozen: 0, slips: 0, burned: 0 },
      peakSlots: 0, peakMix: {}, capacity: w.run.backpack.capacity, brokenAtEnd: 0, perFloor: [],
    };
    this.beginFloor();
  }

  private beginFloor(): void {
    const f = this.w.floor;
    this.floorStart = this.w.run.stats.time;
    this.killsAtFloorStart = this.w.run.stats.kills;
    this.containersAtStart = f.props.filter((p) => p.tier !== 'none').length;
    // A floor gets one report per run, however many times it is walked through.
    // Climbing out through five floors used to file five more reports, which is
    // how a 24-run sample claimed forty-eight visits to depth 1.
    const existing = this.report.perFloor.find((r) => r.depth === this.w.run.depth);
    if (existing) { this.floorRep = existing; return; }
    this.floorRep = {
      depth: this.w.run.depth, time: 0, kills: 0, enemies: f.enemies.length,
      containersLooted: 0, containersTotal: this.containersAtStart,
      items: 0, hpLost: 0, hpFracAtExit: 1, morsels: 0, food: 0,
    };
    this.report.perFloor.push(this.floorRep);
  }

  private endFloor(): void {
    this.floorRep.time += this.w.run.stats.time - this.floorStart;
    this.floorRep.kills += this.w.run.stats.kills - this.killsAtFloorStart;
    this.floorRep.hpFracAtExit = this.w.player.hp / this.w.derived.maxHp;
    this.floorStart = this.w.run.stats.time;
    this.killsAtFloorStart = this.w.run.stats.kills;
    const f = this.w.floor;
    this.floorRep.containersLooted = Math.max(
      this.floorRep.containersLooted,
      this.floorRep.containersTotal - f.props.filter((p) => p.tier !== 'none' && !p.used).length,
    );
  }

  /**
   * Read the frame's events. Damage is attributed here rather than by diffing
   * health, because only the events know whether a blow was blocked, parried,
   * or came out of the floor.
   */
  observe(events: WorldEvent[]): void {
    const r = this.report;
    // A trap can trigger without hurting the player (alarms and monster traps).
    // Attribution applies only to the following hurt in this event batch.
    let pendingPlayerTrap = false;
    for (const e of events) {
      if (this.policy.trace && (e.type === 'msg' || e.type === 'hurt')) this.trace(e.type === 'msg' ? `log: ${e.text}` : `hurt ${e.amount}`);
      switch (e.type) {
        case 'hurt':
          this.report.damageTaken[pendingPlayerTrap ? 'trap' : 'monster'] =
            (this.report.damageTaken[pendingPlayerTrap ? 'trap' : 'monster'] ?? 0) + e.amount;
          if (e.blocked) r.blockedHits++;
          pendingPlayerTrap = false;
          break;
        case 'trap':
          r.trapsSprung++;
          pendingPlayerTrap = e.kind !== 'alarm' &&
            e.x === this.w.player.x && e.y === this.w.player.y;
          break;
        case 'float':
          if (e.text === 'Parry!') r.parries++;
          else if (e.text === 'frozen') r.hazards.frozen++;
          else if (e.text === 'slips') r.hazards.slips++;
          break;
        case 'msg':
          if (e.text === 'The oil catches!' || e.text === 'The oil barrel bursts into flame!') r.hazards.lit++;
          else if (/^The .* burns\.$/.test(e.text)) r.hazards.burned++;
          // The world says what a spell did in words, and only in words.
          if (e.text.endsWith('finds nothing to strike.')) r.spellMisses++;
          else if (e.text.endsWith(' is a penguin.')) r.hexes++;
          break;
      }
    }
  }

  /** Live enemies that can reach us, nearest first. */
  private threats(): EnemyState[] {
    const p = this.w.player;
    return this.w.floor.enemies
      .filter((e) => e.ai !== 'dead' && e.hp > 0 && !enemyDef(e.def).unkillable)
      .map((e) => ({ e, d: Math.abs(e.x - p.x) + Math.abs(e.y - p.y) }))
      .filter((t) => t.d <= 8 && this.w.los(t.e.x, t.e.y, p.x, p.y))
      .sort((a, b) => a.d - b.d)
      .map((t) => t.e);
  }

  private eat(): boolean {
    const morsel = this.w.morselNear();
    if (!morsel || !this.w.eatMorsel()) return false;
    this.report.morselsEaten++;
    this.floorRep.morsels++;
    this.floorRep.food += morsel.remaining;
    return true;
  }

  private hasHeal(): boolean {
    return (this.w.run.flask?.charges ?? 0) > 0;
  }

  /** One decision tick. Returns false when the run is over. */
  step(): boolean {
    const w = this.w;
    if (w.run.outcome !== 'active') return false;
    const p = w.player;
    const d = w.derived;

    // Account for damage taken since last tick.
    if (p.hp < this.lastHp) {
      this.floorRep.hpLost += this.lastHp - p.hp;
      this.report.hitsTaken++;
    }
    this.lastHp = p.hp;
    if (w.anim.retrieving) this.report.calling += DT;

    // The bot restates its whole intent every decision, so nothing may be left
    // held from the last one. A held key repeats on its own between decisions,
    // which is how a human plays and exactly not how a scripted policy should:
    // one decision has to mean one step, or the bot walks until it hits a wall.
    w.held.clear();
    if (w.run.backpack.items.length > this.report.peakSlots) {
      this.report.peakSlots = w.run.backpack.items.length;
      this.report.peakMix = {};
      for (const it of w.run.backpack.items) this.report.peakMix[it.kind] = (this.report.peakMix[it.kind] ?? 0) + 1;
    }
    if (w.busy || w.moving) return true;

    const hpFrac = p.hp / d.maxHp;
    const morsels = new Set((w.floor.morsels ?? []).map((m) => m.id));
    const known = this.knownMorsels.get(w.run.depth) ?? new Set<string>();
    for (const id of [...known]) if (!morsels.has(id)) { this.report.morselsRotted++; known.delete(id); }
    for (const id of morsels) known.add(id);
    this.knownMorsels.set(w.run.depth, known);

    // 1. Drink when hurt.
    if (hpFrac < this.policy.drinkAt && (!(w.floor.morsels ?? []).length || this.threats().length > 0)) {
      if (this.hasHeal()) {
        if (w.sipFlask()) this.report.sips++;
        return true;
      }
    }

    const threats = this.threats();

    // 1b. Step off the line of a volley being wound up.
    if (this.policy.dodgeSkill && this.dodge(threats)) return true;

    // 2. Spells, for a bot that carries a conduit and means to use it.
    if (this.policy.cast && this.cast(threats)) return true;
    if (this.policy.throw && this.throwBelt(threats)) return true;

    // 3. Fight what is next to us.
    const adjacent = threats.filter((e) => Math.abs(e.x - p.x) + Math.abs(e.y - p.y) === 1);
    if (adjacent.length) {
      // A patient fighter turns to the blow that lands first, not the nearest body.
      const soonest = this.policy.patient
        ? adjacent.filter((a) => a.ai === 'windup').sort((a, b) => a.timer - b.timer)[0]
        : undefined;
      const e = soonest ?? adjacent[0];
      const facing = dirTo(p.x, p.y, e.x, e.y);
      if (facing !== null && facing !== p.facing) {
        this.turnTo(facing);
        return true;
      }
      // Parry or block an incoming swing.
      if (e.ai === 'windup') {
        if (this.parryFor !== e.id) {
          this.parryFor = e.id;
          // Decide once per wind-up whether this bot gets the timing right.
          this.blockedUntil = this.rng.chance(this.policy.parrySkill) ? -1 : w.time + 0.6;
          if (this.blockedUntil === -1) w.setBlock(false);
          else w.setBlock(true);
        }
        // Held intent is cleared every decision, so the guard has to be
        // restated every tick too: a plain block held for one frame was never
        // up long enough to absorb anything, and every report read "blocked 0".
        if (this.blockedUntil === -1) { if (e.timer <= 0.10) w.setBlock(true); }
        else w.setBlock(true);
        return true;
      }
      this.parryFor = null;
      // An opening is a creature recovering with its guard down, or one left
      // reeling by a parry, which no guard turns.
      const opening = (e.vuln ?? 0) > 0 || (e.ai === 'recover' && (e.guard ?? 'down') === 'down');
      if (this.policy.patient && !opening) {
        w.setBlock(true);
        return true;
      }
      w.setBlock(false);
      if (p.stamina >= d.swing.staminaCost) w.attack();
      return true;
    }
    w.setBlock(false);
    this.parryFor = null;

    // Between fights, walk back to food instead of spending a flask charge.
    if (!threats.length && hpFrac < 0.98 && (w.floor.morsels ?? []).length) {
      const near = w.morselNear();
      if (near) {
        // Only a chew that actually started counts. Counting presses logged
        // hundreds of meals a run whenever a door or a pile took the press.
        if (this.eat()) known.delete(near.id);
        return true;
      }
      const food = [...(w.floor.morsels ?? [])].sort((a, b) =>
        Math.abs(a.x - p.x) + Math.abs(a.y - p.y) - (Math.abs(b.x - p.x) + Math.abs(b.y - p.y)),
      )[0];
      return this.navigate(food.x, food.y);
    }

    // Hurt and unhunted: the floor's campfire, if it is still burning. A minute
    // of trying is the limit: something that notices the bot on one tile and
    // loses it on the next had it stepping between the two until the run timed out.
    const fire = hpFrac < 0.6 && w.run.stats.time - (this.fireSince.get(w.run.depth) ?? w.run.stats.time) < 60 && !threats.length && !w.floor.enemies.some((e) => e.ai !== 'dead' && e.alert > 0)
      ? w.floor.props.find((q) => q.kind === 'campfire' && !q.used) : undefined;
    if (fire) {
      if (!this.fireSince.has(w.run.depth)) this.fireSince.set(w.run.depth, w.run.stats.time);
      const face = dirTo(p.x, p.y, fire.x, fire.y);
      if (face === null) return this.navigate(...this.tileBeside(fire.x, fire.y));
      if (face !== p.facing) this.turnTo(face);
      else w.interact();
      return true;
    }

    // 4. Objectives.
    const target = this.pickTarget(hpFrac);
    this.trace(target ? `goal ${target[0]},${target[1]}` : 'goal none');
    if (!target) {
      // Nothing left to do on this floor: descend, or leave if this was the last.
      return this.transition(hpFrac);
    }
    return this.navigate(target[0], target[1]);
  }

  /**
   * A person's answer to a telegraphed volley: step out of its line. Only a
   * ranged attacker or the King, winding up in line with us from two or more
   * tiles; the decision is made once per wind-up at `dodgeSkill`, and the
   * step goes to a free tile that no other wind-up is aimed down.
   */
  private dodge(threats: EnemyState[]): boolean {
    const w = this.w;
    const p = w.player;
    // Standing in fire, or in pitch about to catch: the floor comes first.
    const doomed = (x: number, y: number) => burningAt(w.floor, x, y) || w.pitchFuses.some((fz) => fz.x === x && fz.y === y);
    if (doomed(p.x, p.y) && this.rng.chance(this.policy.dodgeSkill ?? 0)) {
      for (const d of DIRS) {
        const x = p.x + DX[d], y = p.y + DY[d];
        if (blocksMove(w.floor, x, y) || enemyAt(w.floor, x, y) || doomed(x, y)) continue;
        const relative = (d - p.facing + 4) % 4;
        w.press(relative === 0 ? 'forward' : relative === 2 ? 'back' : relative === 1 ? 'right' : 'left');
        return true;
      }
    }
    const aimed = threats.filter((e) => {
      const b = enemyDef(e.def).behavior;
      const dist = Math.abs(e.x - p.x) + Math.abs(e.y - p.y);
      return e.ai === 'windup' && (b === 'ranged' || b === 'boss') && dist >= 2 && (e.x === p.x || e.y === p.y);
    });
    if (!aimed.length) { this.dodgeFor = null; return false; }
    const e = aimed[0];
    if (this.dodgeFor !== e.id) {
      this.dodgeFor = e.id;
      this.dodging = this.rng.chance(this.policy.dodgeSkill ?? 0);
    }
    if (!this.dodging) return false;
    const inLine = (x: number, y: number) => aimed.some((a) => a.x === x || a.y === y);
    for (const d of DIRS) {
      const x = p.x + DX[d], y = p.y + DY[d];
      if (blocksMove(w.floor, x, y) || enemyAt(w.floor, x, y) || inLine(x, y)) continue;
      const relative = (d - p.facing + 4) % 4;
      w.press(relative === 0 ? 'forward' : relative === 2 ? 'back' : relative === 1 ? 'right' : 'left');
      return true;
    }
    return false;
  }

  /**
   * The battlemage's turn. Looks down each of the four lines for the first
   * monster in it, since that is what a bolt or a hitscan spell would strike,
   * picks the spell this bot would want for it, turns, readies it and casts.
   * One decision per tick, like everything else: turning, cycling the spell
   * and casting are three ticks.
   *
   * The policy, kept simple so the numbers stay readable:
   * - **Hex** an elite, or anything while two or more are closing, but never
   *   one already a penguin, nor the King or a lieutenant (they refuse it).
   * - **Smite** the undead, whom holy hurts double.
   * - **Ember Bolt**, else **Rime Lance**, else Smite, at anything else
   *   still on its way in. Next to it, the bot swings instead.
   * - Never on a penguin, and never below a swing's worth of stamina after
   *   the cast, so a cast does not leave it unable to fight.
   */
  private cast(threats: EnemyState[]): boolean {
    const w = this.w;
    const p = w.player;
    const pool = w.run.conduit;
    const spells = w.conduitSpells();
    if (!w.derived.conduit || !pool || !spells.length || !threats.length) return false;
    const closing = threats.filter((e) => Math.abs(e.x - p.x) + Math.abs(e.y - p.y) <= 4).length;
    // Something already at arm's length decides the fight: turning away from
    // it to cast down another line is how a bot gets hit in the back, and
    // starting a cast into its wind-up is how it gets hit in the face.
    const engaged = threats.some((e) => Math.abs(e.x - p.x) + Math.abs(e.y - p.y) === 1);
    let best: { e: EnemyState; dir: Dir; dist: number; spell: ConduitSpellDef } | null = null;
    // Never set fire to oil it is standing in or beside.
    const hot = this.fuel(p.x, p.y) || DIRS.some((d) => this.fuel(p.x + DX[d], p.y + DY[d]));
    for (const dir of DIRS) {
      // Fuel along the line or round the target: a bolt of fire would set it off.
      let fuel = false;
      for (let dist = 1; dist <= 5; dist++) {
        const x = p.x + DX[dir] * dist, y = p.y + DY[dir] * dist;
        if (blocksSight(w.floor, x, y)) break;
        if (this.fuel(x, y)) fuel = true;
        const e = enemyAt(w.floor, x, y);
        if (!e) continue;
        if (engaged && (dist > 1 || e.ai === 'windup')) break;
        if (DIRS.some((d) => this.fuel(x + DX[d], y + DY[d]))) fuel = true;
        const spell = this.spellFor(e, dist, closing, spells, pool.charges, fuel && !hot);
        if (spell && (!best || dist < best.dist || (dist === best.dist && dir === p.facing))) best = { e, dir, dist, spell };
        break;
      }
    }
    if (!best) return false;
    const spell = best.spell;
    if (best.dir !== p.facing) { this.turnTo(best.dir); return true; }
    if (w.selectedSpell()?.id !== spell.id) { w.nextSpell(); return true; }
    if (!w.castSpell()) return false;
    this.report.casts[spell.id] = (this.report.casts[spell.id] ?? 0) + 1;
    this.trace(`cast ${spell.id} at ${best.e.def} (${best.dist})`);
    return true;
  }

  /**
   * The belt's turn. The first monster down each line, from two tiles to the
   * belt's range, is a target; the nearest wins and the bot turns, then
   * throws. Never while something is already at arm's length (that fight is
   * the sword's), and never below a swing's worth of stamina after the throw.
   * With nothing hunting it and shafts out, it holds R until they are home;
   * the call does not stop it walking, so it carries on with its errand.
   */
  private throwBelt(threats: EnemyState[]): boolean {
    const w = this.w;
    const p = w.player;
    const t = w.derived.thrown;
    const base = w.state.equipment.thrown?.ref;
    if (!t || !base) return false;
    const held = w.run.thrown?.held?.[base] ?? 0;
    if (!threats.some((e) => e.alert > 0)) {
      if (!w.anim.retrieving && (w.floor.thrown ?? []).some((m) => m.base === base && m.n > 0) && w.retrieve()) this.trace('call the belt back');
      return false;
    }
    if (held <= 0 || p.stamina - t.staminaCost < w.derived.swing.staminaCost) return false;
    if (threats.some((e) => Math.abs(e.x - p.x) + Math.abs(e.y - p.y) === 1)) return false;
    let best: { dir: Dir; dist: number } | null = null;
    for (const dir of DIRS) {
      for (let dist = 1; dist <= t.range; dist++) {
        const x = p.x + DX[dir] * dist, y = p.y + DY[dir] * dist;
        if (blocksSight(this.w.floor, x, y)) break;
        const e = enemyAt(w.floor, x, y);
        if (!e) continue;
        if (dist >= 2 && (!best || dist < best.dist || (dist === best.dist && dir === p.facing))) best = { dir, dist };
        break;
      }
    }
    if (!best) return false;
    if (best.dir !== p.facing) { this.turnTo(best.dir); return true; }
    if (!w.hurl()) return false;
    this.report.throws++;
    this.trace(`throw at ${best.dist}`);
    return true;
  }

  /** Oil, spores or an oil barrel on this tile: something fire would set off. */
  private fuel(x: number, y: number): boolean {
    const k = surfaceKindAt(this.w.floor, x, y);
    return k === 'oil' || k === 'spores' || !!oilBarrelAt(this.w.floor, x, y);
  }

  /**
   * The spell this bot wants for this monster, at this distance, or none.
   * Surfaces come first: fire at anything with fuel near it, frost at
   * anything standing in water (anywhere at all in the flooded Catacombs).
   */
  private spellFor(e: EnemyState, dist: number, closing: number, spells: ConduitSpellDef[], charges: number, fuel = false): ConduitSpellDef | null {
    if ((e.hexT ?? 0) > 0) return null;
    const p = this.w.player;
    const swing = this.w.derived.swing.staminaCost;
    const usable = (id: string) => spells.find((s) => s.id === id && s.charges <= charges && p.stamina - s.stamina >= swing && s.range >= dist);
    const hexable = e.def !== BOSS_ID && !e.lieutenant;
    if (hexable && (e.elite || closing >= 2)) {
      const hex = usable('hex');
      if (hex) return hex;
    }
    if (dist < 2) return null;
    if (fuel) {
      const ember = usable('ember_bolt');
      if (ember) return ember;
    }
    const wet = surfaceKindAt(this.w.floor, e.x, e.y) === 'water' || (biomeForFloor(this.w.floor).law === 'flood' && !surfaceKindAt(this.w.floor, e.x, e.y));
    if (wet) {
      const rime = usable('rime_lance');
      if (rime) return rime;
    }
    if (enemyDef(e.def).undead) return usable('smite') ?? usable('ember_bolt') ?? usable('rime_lance') ?? null;
    return usable('ember_bolt') ?? usable('rime_lance') ?? usable('smite') ?? null;
  }

  /** Where the bot wants to be standing next. */
  private pickTarget(hpFrac: number): [number, number] | null {
    const w = this.w;
    const f = w.floor;
    const p = w.player;
    const overBudget = w.run.stats.time - this.floorStart > this.policy.floorBudget
      || w.floor.enemies.some((e) => enemyDef(e.def).unkillable);
    // Fleeing is a commitment. Re-deciding it every frame made the bot climb
    // one flight, notice it was no longer on the floor that scared it, and go
    // straight back down — for the rest of the run.
    if (hpFrac < this.policy.fleeAt && !this.hasHeal()) this.leaving = true;
    const hurt = this.leaving;
    const full = w.run.backpack.items.length >= w.run.backpack.capacity;

    // The King is the one fight the run harness otherwise never measures: the
    // bot reaches depth six and turns straight round. FINAL_DEPTH and BOSS_ID
    // rather than 6 and 'ashen_king', so moving the throne room moves this too.
    if (!hurt && this.policy.fightBoss && w.run.depth >= FINAL_DEPTH && !w.run.stats.bossKilled) {
      const boss = f.enemies.find((e) => e.def === BOSS_ID && e.ai !== 'dead');
      if (boss) return this.tileBeside(boss.x, boss.y);
    }
    if (!overBudget && !hurt) {
      // Kill anything that has noticed us first — leaving archers alive behind
      // is how a consistent policy stops being consistent.
      const hunting = f.enemies.filter((e) => e.ai !== 'dead' && e.hp > 0 && e.alert > 0);
      if (hunting.length) {
        const near = hunting
          .map((e) => ({ e, d: Math.abs(e.x - p.x) + Math.abs(e.y - p.y) }))
          .sort((a, b) => a.d - b.d)[0];
        if (near.d <= 10) return this.tileBeside(near.e.x, near.e.y);
      }
      if (!full) {
        // Loose loot, then containers, nearest first.
        const spots: [number, number, number][] = [];
        for (const pk of f.pickups) {
          if (!pk.items.length && !pk.gold) continue;
          if (this.skipped.has(pk.id)) continue;
          spots.push([pk.x, pk.y, 0]);
        }
        for (const pr of f.props) {
          if (pr.used || pr.tier === 'none') continue;
          if (pr.tier === 'urn' && !this.policy.lootUrns) continue;
          spots.push([pr.x, pr.y, 1]);
        }
        if (spots.length) {
          const dist = bfsFrom(f, p.x, p.y, this.keys());
          let best: [number, number] | null = null;
          let bestD = Infinity;
          for (const [x, y, kind] of spots) {
            // Containers are blocking, so aim at the tile in front of them.
            const cands: [number, number][] = kind === 0 ? [[x, y]] : DIRS.map((dd) => [x + DX[dd], y + DY[dd]] as [number, number]);
            for (const [cx2, cy2] of cands) {
              const i = cy2 * f.width + cx2;
              if (i < 0 || i >= dist.length || dist[i] < 0) continue;
              if (dist[i] < bestD) { bestD = dist[i]; best = [cx2, cy2]; }
            }
          }
          if (best) return best;
        }
      }
    }
    return null;
  }

  /** When the bot first headed for each floor's campfire. */
  private fireSince = new Map<number, number>();

  private keys(): string[] { return this.w.run.keys; }

  private trace(msg: string): void {
    const t = this.policy.trace;
    if (!t || t.length > 60000) return;
    const p = this.w.player;
    t.push(`${this.w.run.stats.time.toFixed(1)}s d${this.w.run.depth} @${p.x},${p.y} f${p.facing} hp${Math.round(p.hp)} :: ${msg}`);
  }

  private tileBeside(x: number, y: number): [number, number] {
    const f = this.w.floor;
    for (const d of DIRS) {
      const nx = x + DX[d], ny = y + DY[d];
      if (!blocksMove(f, nx, ny)) return [nx, ny];
    }
    return [x, y];
  }

  /** Down the stairs, or out through the entrance when we are done. */
  private transition(hpFrac: number): boolean {
    const w = this.w;
    const f = w.floor;
    const p = w.player;
    // Nothing left to do and nowhere deeper to go: the delve is over, so walk
    // out. Without this the bot climbs off the bottom floor, finds the one
    // above it already emptied, and goes straight back down — for ever.
    if (w.run.depth >= this.policy.targetDepth &&
        (!this.policy.fightBoss || w.run.stats.bossKilled)) this.leaving = true;
    const goDown = !this.leaving && w.run.depth < this.policy.targetDepth;
    const s = f.stairs.find((st) => st.down === goDown);
    if (!s) { this.finish('extracted'); return false; }
    // Stairs are used from the tile in front of them, facing in — the same as
    // every other interaction. Standing *on* them does nothing.
    const face = dirTo(p.x, p.y, s.x, s.y);
    if (face !== null) {
      if (face !== p.facing) { this.turnTo(face); return true; }
      this.endFloor();
      const was = w.run.depth;
      // Taking the stairs only *queues* a step onto them; the step has to land,
      // and then the fade has to play, before the floor is a different floor.
      // Watching `anim.transition` right after interact() sees nothing at all,
      // which is how the old harness filed three reports for depth 1.
      w.interact();
      for (let i = 0; i < 240 && w.run.depth === was && w.run.outcome === 'active'; i++) {
        // The stair below depth 2 forks: the bot takes the first road offered.
        if (goDown && w.forkPending()) w.chooseRoad(w.run.roads![0]);
        this.advance();
      }
      if (w.run.outcome !== 'active') { this.collect(); return false; }
      if (w.run.depth === was) { this.trace('stairs did not take'); return this.giveUp(); }
      this.beginFloor();
      this.lastHp = w.player.hp;
      return true;
    }
    const stand = this.tileBeside(s.x, s.y);
    return this.navigate(stand[0], stand[1]);
  }

  private navigate(tx: number, ty: number): boolean {
    const w = this.w;
    const p = w.player;
    const key = `${p.x},${p.y},${tx},${ty}`;
    if (key === this.lastPos) {
      if (++this.stuck > 240) { this.stuck = 0; this.trace(`stuck heading ${tx},${ty}`); return this.giveUp(); }
    } else { this.lastPos = key; this.stuck = 0; }

    if (p.x === tx && p.y === ty) {
      const morsel = w.morselNear();
      if (morsel && !this.threats().length && this.eat()) {
        this.knownMorsels.get(w.run.depth)?.delete(morsel.id);
        return true;
      }
      // Standing where we wanted. Face whatever we came for, then use the same
      // one-button path the touch controls use: urns and barrels are *smashed*,
      // not opened, and contextAction is the code that already knows that.
      for (const d of DIRS) {
        const pr = propAt(w.floor, p.x + DX[d], p.y + DY[d]);
        if (pr && !pr.used && pr.tier !== 'none') {
          if (d !== p.facing) { this.turnTo(d); return true; }
          break;
        }
      }
      // Piles are taken, not "interacted with": interact() only opens the loot
      // window for a human, and the bot has to do what the player then does.
      const pile = w.pickupNear();
      if (pile && (pile.items.length || pile.gold) && !this.skipped.has(pile.id)) {
        const moved = w.take(pile.id);
        this.floorRep.items += moved;
        // A pile the pack cannot hold is remembered and walked past. The old
        // version emptied it instead, which quietly rewrote the floor to make
        // the bot's life easier and made "items left behind" unmeasurable.
        if (!moved && pile.items.length) this.skipped.add(pile.id);
        if (moved) return true;
      }
      // Only act on the thing we came for. The old version fell through to
      // `interactionHint()`, which answers for whatever happens to be in front
      // — so arriving beside an open door meant closing it, every tick, until
      // the stuck counter fired. Stairs are handled by transition() and fights
      // by the adjacent-enemy branch; arriving here is always about loot.
      const front = propAt(w.floor, p.x + DX[p.facing], p.y + DY[p.facing]);
      if (front && !front.used && front.tier !== 'none') {
        if (front.mimic && this.policy.wary && bestiaryEntry(w.state.bestiary, 'mimic').worstHit > 0) {
          if (!this.doubted.has(front.id)) this.doubted.set(front.id, this.rng.chance(this.policy.wary));
          if (this.doubted.get(front.id)) {
            if (p.stamina >= w.derived.swing.staminaCost) w.attack();
            this.trace('strike the chest awake');
            return true;
          }
        }
        const act = w.contextAction();
        if (act.kind === 'attack') {
          if (p.stamina >= w.derived.swing.staminaCost) w.attack();
          else this.stuck++;
        } else {
          w.interact();
        }
        return true;
      }
      this.trace('arrived, nothing to loot');
      this.stuck += 30;
      return true;
    }
    const next = stepToward(w.floor, p.x, p.y, tx, ty, this.keys());
    if (!next) { this.trace(`no path to ${tx},${ty}`); return this.giveUp(); }
    const d = dirTo(p.x, p.y, next[0], next[1]);
    if (d === null) { this.trace('bad step'); return this.giveUp(); }
    // A nearby enemy can make the bot turn toward it every other tick. If that
    // repeatedly cancels route movement, use the same strafe/back controls a
    // player has to leave the tile without first turning away from the threat.
    if (this.stuck > 4 && d !== p.facing && !doorAt(w.floor, next[0], next[1])
      && !propAt(w.floor, next[0], next[1])) {
      const relative = (d - p.facing + 4) % 4;
      w.press(relative === 2 ? 'back' : relative === 1 ? 'right' : 'left');
      return true;
    }
    if (d !== p.facing) { this.turnTo(d); return true; }
    // A closed door in the way: open it.
    const door = w.floor.doors.find((dd) => dd.x === next[0] && dd.y === next[1] && !dd.open);
    if (door) { w.interact(); return true; }
    // Planning routes through urns and barrels, because a player walks through
    // them — by breaking them. Movement still refuses, so the step has to
    // become a swing or the bot stands there until the stuck counter fires.
    const block = propAt(w.floor, next[0], next[1]);
    if (block && !block.used && (block.kind === 'urn' || block.kind === 'barrel' || block.kind === 'root_cache')) {
      if (p.stamina >= w.derived.swing.staminaCost) w.attack();
      else this.stuck++;
      return true;
    }
    w.press('forward');
    return true;
  }

  private turnTo(d: Dir): void {
    const p = this.w.player;
    const left = (p.facing + 3) % 4;
    this.w.press(left === d ? 'turnLeft' : 'turnRight');
  }

  /** Nothing reachable: head for the exit, or end the run if that fails too. */
  private giveUp(): boolean {
    const w = this.w;
    const up = w.floor.stairs.find((s) => !s.down);
    if (up && (w.player.x !== up.x || w.player.y !== up.y)) {
      const next = stepToward(w.floor, w.player.x, w.player.y, up.x, up.y, this.keys());
      if (next) {
        const d = dirTo(w.player.x, w.player.y, next[0], next[1]);
        if (d !== null) {
          if (d !== w.player.facing) this.turnTo(d);
          else w.press('forward');
          return true;
        }
      }
    }
    this.finish('extracted');
    return false;
  }

  /** Give up where we stand. Only reachable when the floor cannot be walked. */
  private finish(outcome: 'dead' | 'extracted'): void {
    const w = this.w;
    if (w.run.outcome === 'active') w.run.outcome = outcome;
    this.collect();
  }

  private collected = false;

  /**
   * Close the books, exactly once.
   *
   * Settlement goes through the real `endRun`, so what this reports as banked
   * is what the town actually receives: the pack is kept or lost by the same
   * rule the game uses, the Soul Pouch applies, and renown is the number the
   * player would see on the results screen. Adding up the backpack by hand
   * reported carried loot as profit, which is not the same thing at all — a
   * death is the case where those two numbers diverge completely.
   */
  collect(outcome?: 'timeout'): void {
    if (this.collected) return;
    this.collected = true;
    const w = this.w;
    if (outcome === 'timeout') {
      // A timeout is a failure of the bot, not a result of the game. Settling
      // it through endRun would bank the pack as a successful extraction and
      // quietly fold a harness bug into the balance numbers, so it is recorded
      // and left unsettled instead. summarise() says so, loudly.
      this.endFloor();
      const r = this.report;
      r.outcome = 'timeout';
      r.depth = w.run.depth;
      r.deepest = w.run.stats.deepest;
      r.kills = w.run.stats.kills;
      r.time = w.run.stats.time;
      return;
    }
    this.endFloor();
    const r = this.report;
    r.depth = w.run.depth;
    r.deepest = w.run.stats.deepest;
    r.bossKilled = w.run.stats.bossKilled;
    r.kills = w.run.stats.kills;
    r.time = w.run.stats.time;
    r.killedBy = w.run.killedBy;
    const throne = w.floor.rooms.find((room) => room.role === 'throne');
    const p = w.player;
    if (w.run.outcome === 'dead' && throne && p.x >= throne.x && p.x < throne.x + throne.w && p.y >= throne.y && p.y < throne.y + throne.h) {
      const king = w.floor.enemies.find((e) => e.def === BOSS_ID);
      r.throneDeath = { kingHp: king ? Math.max(0, king.hp) / king.maxHp : 0, leaving: this.leaving };
    }
    const died = w.run.outcome === 'dead';
    r.outcome = died ? 'dead' : 'extracted';
    for (const slot of ['weapon', 'offhand', 'body', 'head', 'hands'] as const) {
      const it = w.state.equipment[slot];
      if (it && durability(it).broken) r.brokenAtEnd++;
    }
    const summary = endRun(w.state, died ? 'dead' : 'extracted');
    r.gold = summary.gold;
    r.renown = summary.renown;
    for (const it of summary.items) { r.itemsKept += it.qty; r.valueKept += itemValue(it) * it.qty; }
    for (const it of summary.lost) { r.itemsLost += it.qty; r.valueLost += itemValue(it) * it.qty; }
  }
}

// --- driver ------------------------------------------------------------------

export interface PlaytestOpts {
  runs: number;
  policy?: Partial<Policy>;
  seed?: number;
  /** Called with the fresh GameState before the run starts. */
  prepare?: (s: GameState, run: number) => void;
  /** The save's difficulty. Hard when absent, like every save before difficulty levels. */
  difficulty?: DifficultyId;
}

/**
 * A character who has already played. The bot always starts from `newGame`, so
 * without this every report is a first delve, and a first delve never reaches
 * the floors where the difficulty complaint actually lives.
 */
export function geared(equipment: () => Equipment, meta: MetaLevels = {}): (s: GameState) => void {
  return (s) => {
    s.equipment = equipment();
    s.meta = { ...meta };
  };
}

/** Roughly where the renown tree sits after a dozen successful delves. */
export const MID_META: MetaLevels = { toughness: 3, endurance: 2, pack_mule: 1, lantern: 1 };
export const DEEP_META: MetaLevels = { toughness: 5, endurance: 3, pack_mule: 3, lantern: 3, treasure_sense: 2 };

export function playOneRun(seed: number, policy: Policy, prepare?: (s: GameState) => void, difficulty: DifficultyId = 'hard'): RunReport {
  const state = newGame(createRng(seed));
  state.difficulty = difficulty;
  // newGame draws a random save id, and the day's roads at the fork are seeded
  // from it. Fix it, or two runs of the harness take different roads and stop
  // being comparable.
  state.saveId = `bot-${seed}`;
  prepare?.(state);
  return playDelve(state, seed, policy);
}

/**
 * One delve on a save that already exists: pack the consumables, go down,
 * and settle through endRun. A timeout is left unsettled (`state.run` stays
 * open), so a caller chaining delves has to decide what one means.
 */
export function playDelve(state: GameState, seed: number, policy: Policy): RunReport {
  packLoadout(state);
  startRun(state, seed);
  const w = new World(state);
  const bot = new Bot(w, policy, seed, createRng(seed ^ 0xa5a5a5));
  const maxTicks = 60 * 60 * 45; // 45 sim-minutes, hard stop
  let ticks = 0;
  while (w.run.outcome === 'active' && ticks++ < maxTicks) {
    if (!bot.step()) break;
    bot.advance();
    bot.observe(w.drainEvents());
  }
  if (w.run.outcome === 'active') bot.collect('timeout');
  else bot.collect();
  return bot.report;
}

export interface ThroneReport {
  seed: number;
  won: boolean;
  died: boolean;
  /** The King's health left when the fight ended, 0..1. */
  kingHp: number;
  /** Sim seconds from standing in the throne room to the fight's end. */
  time: number;
  sips: number;
  parries: number;
  hitsTaken: number;
  killedBy?: string;
}

/**
 * The King alone, without the six floors above him: the run starts in the
 * throne room (the dev arena's spot, `?autostart=boss`) and ends when he or
 * the bot falls, or after `limit` sim seconds. The bot fights what is next to
 * it, parries at `parrySkill`, steps off a volley's line at `dodgeSkill`, and
 * never leaves a melee telegraph or reflects a bolt, so a win rate here is a
 * floor on what a player manages.
 */
export function playThrone(seed: number, policy: Partial<Policy>, prepare: (s: GameState) => void, difficulty: DifficultyId = 'hard', limit = 300): ThroneReport {
  const state = newGame(createRng(seed));
  state.difficulty = difficulty;
  state.saveId = `bot-${seed}`;
  prepare(state);
  packLoadout(state);
  startRun(state, seed);
  const w = new World(state);
  dropIntoThroneRoom(w);
  const full = { ...DEFAULT_POLICY, ...policy, fightBoss: true, floorBudget: limit * 2 };
  const bot = new Bot(w, full, seed, createRng(seed ^ 0xa5a5a5));
  const start = w.run.stats.time;
  const king = () => w.floor.enemies.find((e) => e.def === BOSS_ID);
  for (let ticks = 0; ticks < limit * 60; ticks++) {
    if (w.run.outcome !== 'active' || w.run.stats.bossKilled) break;
    if (!bot.step()) break;
    bot.advance();
    bot.observe(w.drainEvents());
  }
  const k = king();
  const r = bot.report;
  return {
    seed, won: w.run.stats.bossKilled, died: w.run.outcome === 'dead' || w.player.hp <= 0,
    kingHp: k && k.ai !== 'dead' ? Math.max(0, k.hp) / k.maxHp : 0,
    time: w.run.stats.time - start, sips: r.sips, parries: r.parries, hitsTaken: r.hitsTaken,
    killedBy: w.run.killedBy,
  };
}

/**
 * Move the consumables out of the stash and into the pack before setting off.
 * Nobody leaves the healing draughts at home, and a bot that did was reporting
 * a difficulty nobody would actually play.
 */
function packLoadout(state: GameState): void {
  const pack = syncLoadout(state);
  for (const it of [...state.stash.items]) {
    if (it.kind !== 'consumable') continue;
    const moved = removeItem(state.stash, it.uid);
    if (!moved) continue;
    const left = addItem(pack, moved);
    if (left > 0) addItem(state.stash, { ...moved, qty: left });
  }
}

export function playtest(opts: PlaytestOpts): RunReport[] {
  const policy = { ...DEFAULT_POLICY, ...(opts.policy ?? {}) };
  const out: RunReport[] = [];
  for (let i = 0; i < opts.runs; i++) {
    const seed = (opts.seed ?? 1000) + i * 7919;
    out.push(playOneRun(seed, policy, opts.prepare ? (s) => opts.prepare!(s, i) : undefined, opts.difficulty));
  }
  return out;
}

// --- reporting ---------------------------------------------------------------

/** Renown to buy every upgrade to its last level — the yardstick for "slow". */
const META_TREE_COST = META_UPGRADES.reduce((sum, u) => sum + u.costs.reduce((a, b) => a + b, 0), 0);

function pct(n: number, of: number): string { return of ? `${((n / of) * 100).toFixed(0)}%` : '—'; }
function avg(xs: number[]): number { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }

export function summarise(reports: RunReport[], label: string): string {
  const L: string[] = [];
  const n = reports.length;
  L.push(`=== ${label} (${n} runs) ===`);
  const deaths = reports.filter((r) => r.outcome === 'dead');
  const timeouts = reports.filter((r) => r.outcome === 'timeout');
  if (timeouts.length) {
    L.push(`!! ${timeouts.length} of ${n} runs TIMED OUT (seeds ${timeouts.map((r) => r.seed).join(', ')}) — the bot got stuck, not the player. These are unsettled`);
    L.push('!! and excluded from banked/renown figures. Treat this whole block as a failed measurement.');
  }
  L.push(`outcome: ${pct(deaths.length, n)} dead, ${pct(n - deaths.length - timeouts.length, n)} out, ${pct(timeouts.length, n)} timeout`);
  L.push(`deepest: avg ${avg(reports.map((r) => r.deepest)).toFixed(2)}  ` +
    [1, 2, 3, 4, 5, 6].map((d) => `D${d}:${pct(reports.filter((r) => r.deepest >= d).length, n)}`).join(' '));
  const deathDepth = [1, 2, 3, 4, 5, 6].map((d) => `D${d}:${deaths.filter((r) => r.deepest === d).length}`).join(' ');
  L.push(`deaths by depth: ${deathDepth}`);
  const throneDeaths = reports.filter((r) => r.throneDeath);
  L.push(`Ashen King slain: ${reports.filter((r) => r.bossKilled).length}/${n}` + (throneDeaths.length
    ? `   died in the throne room: ${throneDeaths.length} (King left at avg ${(avg(throneDeaths.map((r) => r.throneDeath!.kingHp)) * 100).toFixed(0)}%, ${throneDeaths.filter((r) => r.throneDeath!.leaving).length} while trying to leave; ${throneDeaths.map((r) => r.killedBy).join(', ')})`
    : ''));
  const killers = new Map<string, number>();
  for (const r of deaths) killers.set(r.killedBy ?? '?', (killers.get(r.killedBy ?? '?') ?? 0) + 1);
  L.push(`killed by: ${[...killers].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} x${v}`).join(', ') || '—'}`);
  L.push(`run time: avg ${avg(reports.map((r) => r.time)).toFixed(0)}s  kills: ${avg(reports.map((r) => r.kills)).toFixed(1)}  sips: ${avg(reports.map((r) => r.sips)).toFixed(1)}  morsels: ${avg(reports.map((r) => r.morselsEaten)).toFixed(1)} eaten / ${avg(reports.map((r) => r.morselsRotted)).toFixed(1)} rotted  hits taken: ${avg(reports.map((r) => r.hitsTaken)).toFixed(1)}`);
  L.push(`damage taken: monsters ${avg(reports.map((r) => r.damageTaken.monster ?? 0)).toFixed(0)}, traps ${avg(reports.map((r) => r.damageTaken.trap ?? 0)).toFixed(0)} (${avg(reports.map((r) => r.trapsSprung)).toFixed(1)} sprung)  parries ${avg(reports.map((r) => r.parries)).toFixed(1)}  blocked ${avg(reports.map((r) => r.blockedHits)).toFixed(1)}`);
  // Banked means settled through endRun(): what the town actually received,
  // after a death has taken the pack off you.
  L.push(`banked: ${avg(reports.map((r) => r.gold)).toFixed(0)}g + ${avg(reports.map((r) => r.itemsKept)).toFixed(1)} items worth ${avg(reports.map((r) => r.valueKept)).toFixed(0)}g   lost to deaths: ${avg(reports.map((r) => r.itemsLost)).toFixed(1)} items worth ${avg(reports.map((r) => r.valueLost)).toFixed(0)}g`);
  const renown = avg(reports.map((r) => r.renown));
  const hours = avg(reports.map((r) => r.time)) / 3600;
  L.push(`renown: ${renown.toFixed(1)}/run, ${hours > 0 ? (renown / hours).toFixed(0) : '—'}/sim-hour (whole tree costs ${META_TREE_COST})   broken gear at end: ${avg(reports.map((r) => r.brokenAtEnd)).toFixed(2)}`);
  // Gold *out* is not modelled: the bot never visits town, so it never pays a
  // smith, an appraiser or a merchant. Banked is income, not profit.
  L.push(`hazards: oil lit ${avg(reports.map((r) => r.hazards.lit)).toFixed(1)}, monsters frozen ${avg(reports.map((r) => r.hazards.frozen)).toFixed(1)}, slipped ${avg(reports.map((r) => r.hazards.slips)).toFixed(1)}, burned to death ${avg(reports.map((r) => r.hazards.burned)).toFixed(1)}`);
  const cast = reports.flatMap((r) => Object.keys(r.casts));
  if (cast.length) {
    const ids = [...new Set(cast)].sort();
    L.push(`casts: ${ids.map((id) => `${id} ${avg(reports.map((r) => r.casts[id] ?? 0)).toFixed(1)}`).join(', ')}  struck nothing ${avg(reports.map((r) => r.spellMisses)).toFixed(1)}  hexes taken ${avg(reports.map((r) => r.hexes)).toFixed(1)}`);
  }
  if (reports.some((r) => r.throws)) {
    L.push(`belt: ${avg(reports.map((r) => r.throws)).toFixed(1)} shafts thrown, ${avg(reports.map((r) => r.calling)).toFixed(0)}s calling them back`);
  }
  const kinds = [...new Set(reports.flatMap((r) => Object.keys(r.peakMix)))].sort();
  L.push(`pack: peaked at ${avg(reports.map((r) => r.peakSlots)).toFixed(1)} of ${avg(reports.map((r) => r.capacity)).toFixed(0)} slots; ${pct(reports.filter((r) => r.peakSlots >= r.capacity).length, n)} of runs filled it` +
    (kinds.length ? ` (at the peak: ${kinds.map((k) => `${k} ${avg(reports.map((r) => r.peakMix[k] ?? 0)).toFixed(1)}`).join(', ')})` : ''));
  L.push('note: income only — the bot never goes to town, so repairs, identification and restocking are unpriced.');
  L.push('per floor:');
  for (let d = 1; d <= 6; d++) {
    const fs = reports.flatMap((r) => r.perFloor.filter((f) => f.depth === d));
    if (!fs.length) continue;
    L.push(`  D${d} n=${String(fs.length).padStart(3)} time=${avg(fs.map((f) => f.time)).toFixed(0)}s kills=${avg(fs.map((f) => f.kills)).toFixed(1)}/${avg(fs.map((f) => f.enemies)).toFixed(1)} looted=${avg(fs.map((f) => f.containersLooted)).toFixed(1)}/${avg(fs.map((f) => f.containersTotal)).toFixed(1)} items=${avg(fs.map((f) => f.items)).toFixed(1)} hpLost=${avg(fs.map((f) => f.hpLost)).toFixed(0)} hpOut=${(avg(fs.map((f) => f.hpFracAtExit)) * 100).toFixed(0)}% food=${avg(fs.map((f) => f.morsels)).toFixed(1)} (${(avg(fs.map((f) => f.food)) * 100).toFixed(0)}% hp)`);
  }
  return L.join('\n');
}
