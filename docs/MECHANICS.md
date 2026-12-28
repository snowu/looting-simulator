# Looting Simulator — Mechanics Reference

Every system, with the numbers that are actually in the code. Keep this updated when you change a data file or a formula; each section names the file it comes from.

Last synced with the build of 2026-09-12.

---

## 1. The loop

One run is one **day**.

1. **Town (Bleakmere).** Sell, buy, craft, take contracts, spend renown, equip.
2. **Descend.** Six floors, each generated from the run seed and kept for the whole run, so you can walk back up.
3. **Come home** by the stairs you came down (floor 1's up-stairs is the exit) or through the portal left by the boss. A **Scroll of Recall** instead opens a two-way town portal, which does *not* end the day.
4. **Day advances**: market prices move, events tick, contracts age, the board is topped up, the merchant restocks.

Dying ends the day too, but you lose the backpack.

**A delve that never went below depth 1 does not count.** No renown, and **the day does not turn** — you come back to the same prices and the same board. You start standing on floor 1's up-stairs, so without that rule an about-turn and one step was both a free 4 renown and a free button for rerolling the market. Your haul still banks; it just was not a delve.

**Time in the dungeon.** The world advances in fixed steps of **1/60 s**, however fast the display draws, so the same seed and inputs play out the same on a phone at 30 fps and a monitor at 144 Hz. The picture is drawn between the last two steps, so a fast display still moves smoothly. A frame counts at most **0.1 s** of real time: a hitch costs that much and no more, and the game only slows down below 10 fps (it used to below 20). Every "per second" number in this document is per 60 steps.

*Files: `src/core/fixed-clock.ts`, `src/render/interp.ts`*

*Files: `src/systems/run.ts`, `src/main.ts`*

---

## 2. The player

*Files: `src/systems/player.ts`, `src/systems/combat.ts`, `src/world/combat.ts`, `src/world/vitals.ts`*

| Property | Value |
|---|---|
| Base health | 70 (+12 per Toughness level, + item Health) |
| Base stamina | 100 (+15 per Second Wind level, + item Stamina) |
| Health regeneration | **None** on Hard: flask, morsels, shrines and life leech only. Normal also mends slowly at rest (§14) |
| Stamina regeneration | 22/s, starting 0.9s after your last swing; 30% of that while blocking |
| Unarmed | 3 attack, 0.14s windup, 0.30s recovery, 9 stamina, reach 1 |
| Step | 0.24s per tile; backwards ×1.25; ×1.2 more if Speed < −12 |
| Turn | 0.17s per 90°, then a 0.16s pause before a held turn repeats |

**Stat list:** Attack, Defense, Health, Stamina, Block %, Speed %, Crit %, Loot Find %, Spell Focus %, Life Leech %, and four elemental damage stats (Fire, Frost, Shadow, Holy). Speed divides weapon windup and recovery (`1 + speed/100`, floor 0.5).

### Damage

Mitigation is `attack × max(floor, 1 − defense/(defense + k))`. `k` is how much armour it takes to halve a blow; `floor` is the share that always gets through.

**Your hits:** `mitigate(attack, enemyDefense, k=45) × resistance` + each elemental stat through `mitigate` at **half** the monster's armour, × its resistance; then × stamina power × random 0.9–1.1. Elemental damage is armour-*piercing*, not armour-ignoring: it used to be added flat after mitigation, which was harmless while deep monsters had 9 defense and became an outright bypass once they had 40. Crits are `Crit %` (capped 60%) for the weapon's crit multiplier — ×1.6 for everything except the **Dagger**, which crits for ×2.4.

**Stamina power:** `0.4 + 0.6 × min(1, stamina / (maxStamina × 0.5))`. At or above half stamina you hit full strength; empty, you do 40%.

**Their hits:** `mitigate(attack × 1.15, defense, k=75, floor=0.34) × random 0.85–1.15`. Elemental attacks ignore half your armour. `ENEMY_DAMAGE_MULT = 1.15` is the global difficulty knob.

The wide `k` and the high floor are deliberate. At `k=25` with a 20% floor, plate did not reduce damage so much as switch it off — a Hollow Knight needed twenty-six swings to kill a player in moonsilver. Armour should be the difference between four hits and nine, never the difference between dying and not noticing, so **a third of every blow always gets through**.

**Blocking:** absorbs `Block %` of a hit (shield stat; 30% with just a weapon, 12% bare-handed) and costs `absorbed × 1.3` stamina. Out of stamina, the guard breaks: you take the rest and the block drops. Blocking only works against attacks from the tile you face.

### Parrying

Raising the guard opens a **0.22s window**. A hit that lands inside it is not absorbed — it is denied outright, for no damage and no stamina.

| | |
|---|---|
| Window | 0.22s from the moment the guard starts to rise (0.35s on Normal); 0.13s with an offhand conduit (0.21s on Normal) |
| Cooldown | 0.75s, measured from when the window opened |
| Cost | Nothing. The cost is the risk of mistiming it |
| Requires | Facing the attack. No shield needed — a weapon or bare hands parry the same; a conduit parries on the tighter window above |
| Tell | Your shield flares pale gold while the window is open |

**Holding the guard up does not parry.** The window only opens on the *rising edge*, and the cooldown means at best one attempt per 0.75s — against wind-ups of 0.35–0.8s you have to meet the swing, not sit behind the shield. Mistime it and it is a normal block, so there is no cliff — unless the guard is a conduit, which blocks nothing and meets the blow whole.

**Against melee:** the attacker is staggered for **1 second** (never shorter than the recovery it would have had) and takes **double damage** for that whole second, from your blade, your belt and your spells alike. You are immune for the next **0.75s on Hard or 1.25s on Normal**, and other adjacent enemies are staggered for at least **0.5s**, preventing a cluster of near-simultaneous attacks from landing through a successful parry. Bosses are not exempt — this is the only way to open the Ashen King up, since he cannot be staggered out of his wind-up.

**Against ranged:** the bolt is **reflected**, keeping its damage and element, and flies back the way it came. The reflection leaves a **0.75s follow-up window on Hard or 1.25s on Normal** that can parry one more projectile, protecting against arrows stacked almost on top of each other. A reflected bolt hits **the first monster in its path** — which is usually the archer that fired it, but is whatever is standing in between. Incoming bolts still pass through monsters, so an archer's escort only shields it *after* you turn one around. Damage uses the target's own resistance, so a Flame Wraith's bolt turned onto a Frost Wisp lands at ×2.

A volley can lose up to two closely stacked bolts to one timed parry; the follow-up is spent after the second reflection.

*Files: `src/world/world.ts` — `PARRY_WINDOW`, `CONDUIT_PARRY_WINDOW`, `PARRY_COOLDOWN`, `PARRY_GRACE`, `PARRY_VULN_MULT`; `src/world/combat.ts` — `MELEE_PARRY_SPLASH_STUN`, `PARRY_STUN`, `parries`; `src/data/difficulty.ts` — `parryGrace`*

### Dodging

Dodge (V, middle click, R3, or the touch button) dashes **one tile** the way you are pushing, or forward if you are not.

| | One tile | Past a monster |
|---|---|---|
| When | the tile is free | a monster stands on it: you land on the tile **behind it, facing its back** |
| Time | 0.16s | 0.24s |
| Stamina | 20 | 35 |
| Cooldown | 1.2s | 1.2s |

- **While it moves, nothing hits you:** blows miss and bolts fly on through your tile. The exception is what cannot be avoided, such as the swing after a shield-bash.
- **Landing is an ordinary arrival:** traps, oil, fire and ice on the tile you land on all count.
- **It refuses, for free,** into a wall, with no free tile behind the monster, through the King's fog, or without the full stamina.
- **A press up to 0.25s early** (mid-step, or cooling down) still counts. Like a step, it works during a swing and with the guard up, and breaks a recall. It does not work while stunned, held, casting, drinking or eating.
- A raised shield covers only the side it faces, so landing behind a bearer gets round it until it turns.
- Heavy armour (under −12 Speed) makes the dash ×1.2 as long; the Impresario's Cane shortens it.

It opens nothing up: only a parry staggers. *Files: `DODGE_*`, `dodge`, `tryDodge` in `src/world/world.ts`*

**Life leech:** heals `leech%` of the health a blow actually took, on every hit that lands, including a blow a raised shield chips (`leech` in `src/world/vitals.ts`). A killing blow counts only what the monster had left, and a blow that took nothing heals nothing; otherwise at least 1. Until 2026-12-19 overkill counted whole and every hit healed at least 1, even at 0 damage. Every leech heal passes through `heal` (`src/world/vitals.ts`), so Eulogy Plate's half, Last Flask and the difficulty's `playerHealing` apply.

---

## 3. Controls

**Flick to turn** (`src/ui/mouse-turn.ts`): with the mouse captured (click the view, or press a movement, attack, guard or dodge key; it comes back by itself when a menu closes, and Esc frees it), a sideways flick is one 90° turn. It takes 100 pixels of travel within 0.16s; Settings offers 170 and 55, and an off switch. Slow drift, mostly vertical movement and the hand springing back within 0.3s do not turn you. One long sweep can turn you again.

See the README table. In short: W/S step, A/D turn, Q/E strafe, Space attack, Shift block, F interact/eat, T throw, R call your shafts back, V or middle click dodge, G cast your sigil, C cast your selected spell and Z or the wheel select the next, X trace a rite, 1 flask, 2–4 scrolls (identify, recall, flash, backstep), I pack, M map, Esc pause. On touch: drag anywhere to walk and turn (while that finger is out, a second finger dragging sideways strafes that way until it lifts), tap or press the big button for the context action, hold the shield to block.

**The one-button action** (tap the view, or the big button) swings at anything in reach and otherwise does whatever **[F]** would. One exception: a loot pile **underfoot never steals the swing while something is alive within 2 tiles**, or within 4 and hunting you. Killing the first of two monsters drops loot on your tile, and without that rule every tap became the loot window instead of a hit on the second one. Doors, stairs and portals still win over the swing, because running is a legitimate answer to a fight. **[F]** is unaffected — looting on the keyboard is always deliberate.

Every Mining Pick swing, whether it hits or misses, has a **1%** chance to add **“Rock and Stone!”** to the log. Inputs that cannot start a swing because the player is busy do not roll. This uses a flavor-only random stream and cannot change combat, loot or dungeon generation.

---

## 4. The dungeon

*File: `src/systems/dungeon.ts`*

Floors are generated from `hash(runSeed, depth)`, so the same seed always gives the same dungeon, and they persist for the whole run.

| Step | Rule |
|---|---|
| Size | `39 + 4 × (depth−1)` tiles square → 39 at depth 1, 59 at depth 6 |
| Rooms | Target `13 + min(depth, 5)`, 13 on the boss floor; 18% are halls (6–9 × 5–8), the rest 3–6 × 3–5, always 2 tiles apart |
| Corridors | Minimum spanning tree over room centres, plus 20% extra links for loops; carved by Dijkstra that prefers existing tunnels and avoids cutting through other rooms |
| Doors | 45% of eligible room entrances (a 1-tile gap flanked by wall) |
| Vault | One dead-end room per floor, locked; its key is placed in a room reachable without it |
| Secret room | `50% + 6% × depth`: a 3×3 room behind a pushable wall, marked with a faint local-stone arch and keystone |
| Shrine | 55% of floors, at most one shrine room per floor; pity guarantees ≥1 in depths 1–3 and ≥2 in depths 4–6 |
| Pillars | Rooms of at least 6×5 get pillars, never blocking a route |
| Stairs | Carved as alcoves — up in the start room, down in the farthest room; the boss floor has no down stairs |
| Torches | Placed on room walls, at least 5 tiles apart, density per biome; always one at the arrival point |
| Props | See the room-by-room table under [Containers](#containers). Eight or nine lootable things per floor |
| Enemies | `3 + 1.2 × depth + rooms/4`, never within 7 tiles of the arrival point; 15% spawn wandering in corridors instead of rooms. About a third fewer than before: fights are three to seven swings now instead of one, so the old count turned a floor into a queue |
| Loose loot | `1 + ⌈depth/2⌉` piles: 55% coins (`2–4 × depth`), otherwise a material stack |
| Traps | `2 + 1.5 × depth`, 70% in corridors, at least 4 tiles apart, never within 3 of the arrival tile; 70% of treasure/vault/secret rooms also get one inside |

Every generated floor is checked: all walkable tiles reachable, keys reachable without their own vault, stairs present. Failed layouts are regenerated (up to 40 attempts).

**Fog of war:** tiles within 2 (line of sight) plus a corridor cone 8 tiles ahead are revealed as you walk. The minimap and the M map only show explored tiles.

### The shape of a floor

*File: `src/systems/layouts.ts`*

After a floor is dug and furnished, its biome reworks the rock on its own dice. This moves no monster, chest, key, trap or door. It only opens rock, or fills floor nobody is using; locked vaults, hidden rooms and the throne stay sealed, and everything reachable stays reachable (`layouts.test.ts`). `FloorMods.plain` skips it, which is how the frozen Hard baselines are still checked.

| Biome | How it is built |
|---|---|
| The Ossuary | Cross-shaped chapels, pillared crypts, burial niches along the passages |
| The Sunken Catacombs | Two-wide canals, pillared vaults, neighbouring rooms joined by broad arches |
| The Vermin Burrows | Round dens, no square corners, tunnels that bulge |
| The Deep Mines | Tight tunnels, dead-end prospecting drifts, rock left standing in the rooms |
| The Frost Vault | Three-wide pillared halls opening into each other |
| The Emberworks | Rooms and chambers built round a furnace block you can circle |
| The Sporegrove | Caves run together into one ragged space |
| The Ashen Throne | Pillared rooms and three-wide halls; the throne room itself is untouched |

- **Loops:** up to 2 short tunnels a floor (not on the throne floor) join places at least 24 steps further apart than the cut is long.
- **Side chambers:** up to 3 a floor in the biome's own shape, each with a torch and usually a vessel and bones.

### Campfires

One a floor from **depth 2** down (a rare floor has no room for it), in an ordinary room, against a wall. **[F]** rests at it: **35%** of maximum health (`CAMPFIRE_HEAL`, through `heal`, so difficulty and gear apply) and all stamina. It burns out after one use. It refuses while anything on the floor is hunting you, and is not spent on full health. A lit one shows orange on the map once seen.

### Walking to a place you know

*File: `src/world/travel.ts`*

**[B]** walks back to the stairs up, **[N]** on to the stairs down, and the map has a button for each and for the campfire. It uses explored tiles only, at **0.7×** the usual step time, opens unlocked doors, and stops facing the stair without taking it. It goes round found traps, fire, vents and spores; where there is no way round it stops in front of them. Any movement, guard or swing, any wound, and any monster in sight or hunting within 8 tiles ends it.

### Biomes

| Depths | Name | Doors | Notes |
|---|---|---|---|
| 1–2 | The Ossuary | Wood | Stone brickwork, bone niches, memorial slabs, tended candle alcoves, warm torchlight |
| 3–4 | The Deep Mines | Wood | Rubble walls, timber supports, dirt floors |
| 1–3 | The Sunken Catacombs | Wood | Wet stone with a tide line, burial shelves, shallow water that splashes underfoot, cold fungus, drowned dead |
| 1–3 | The Vermin Burrows | Wood | Packed earth, root caches, vermin, stalkers and Delver Moles |
| 3–5 | The Frost Vault | Iron | Rimed masonry, five ice wall variants, two broken-rock-and-ice floors, clustered ceiling icicles; frost creatures are favored and fire creatures do not spawn |
| 3–5 | The Emberworks | Iron | Four soot-and-molten wall variants, iron grates, pulsing heat, fire creatures; fire creatures are favored and frost creatures do not spawn |
| 3–5 | The Sporegrove | Wood | Green stone, luminous fungus, spore hunters |
| 6 | The Ashen Throne | Iron | Obsidian with glowing mortar, banners, the King's arms, walls split to the fire, the boss |

---

### The route fork

*Files: `src/data/routes.ts`, `forkPending` / `chooseRoad` in `src/world/world.ts`, the fork overlay in `src/ui/dungeon-ui.ts`*

The first time you take the down stair on **depth 2**, it splits. A panel shows the day's **two roads**, each with its biome, main danger and what it tends to pay. Take one (click, or press **1** or **2**) and you go straight down; the other is sealed for the rest of the delve. **Esc** steps you back from the stair, and it asks again next time. The road sets the biome of **depths 3 and 4**; depth 5 rolls its own.

| Road | Biome | Danger | Pays |
|---|---|---|---|
| The Mine Road | Deep Mines | shieldbearers, the Barrow Champion, burrowers | metal, ore seams |
| The Frozen Road | Frost Vault | frost wisps, icebound guards (bring fire) | frost shards, moonstone |
| The Ember Road | Emberworks | flame wraiths, molten floors (bring frost) | flame shards, sunstone |
| The Spore Road | Sporegrove | spore hunters, the Bog Seraph | leather, crystal |

**Which two roads are open depends on the day**, not the delve: `roadsForDay(saveId, day, events)`, drawn without repeats. Active market events make a road likelier: Iron Shortage ×3 and War Drums ×2 for the Mines; Harsh Winter ×3 for the Frost Vault; Dragon Sighting ×3 and The Great Forge Burns ×2 for the Emberworks; Arcane Study ×3 and Royal Wedding ×2 for the Sporegrove. The town news names the day's two roads, so you can prepare for one. A new delve snapshots them into `run.roads`, and the choice is saved as `run.road`. Delves started before the fork existed have no roads and never fork.

### Biome laws

*Files: `src/data/laws.ts`, `ossuaryStir` / `collapse` / `noise` in `src/world/enemy-ai.ts`, `breakProp` in `src/world/loot.ts`*

Seven biomes each have one rule you can turn to your advantage; the four elemental ones are built on surfaces. The first time you arrive on such a floor, the log says so.

| Biome | Law | How it works |
|---|---|---|
| The Ossuary | **The dead do not stay down** | An undead monster's remains **stir 8s** after it dies (they glow and rise into view) and **stand 2s later** at **50%** health, `risen`, so they pay nothing twice and never rise again. Shattered or sanctified remains (see *The Gravecaller and remains*) stay down, as do the living and bosses. It only triggers as the 8s mark passes, so corpses you left behind don't all stand when you come back |
| The Deep Mines | **Braced walls come down hard** | Bringing down a cracked wall collapses its timbering: every monster on a tile beside the wall takes `30 + 12 × depth` blunt damage (× its blunt resistance) and reels for **1.2s** (bosses don't reel). You strike from beside it, so the roof never falls on you. The blows' noise draws monsters to you, often right beside the crack |
| The Sunken Catacombs | **The water carries** | The floor is flood from wall to wall. Frost that **lands** where a bolt stops (struck something, hit a wall, ran out of range) freezes the flood within **1 tile**, and holds whatever stands there (monsters 2.5s, you 1s; your own bolt never holds you). Along a bolt's path only pools freeze, and a frost weapon's blows freeze only a pool, never the flood. Flood ice thaws back into the flood after 20s. See *Surfaces* |
| The Frost Vault | **The ice is treacherous** | Two more ice pools. A monster that slips on the ice is also **open** (double damage) while it is down, 0.8s; an unblocked blow on you while you stand on ice puts you down for **0.6s** |
| The Emberworks | **The vents breathe** | **4 vents** per floor burst every **7–11s**, after a **1.2s** warning in which the grate and the room flare. A burst scorches whatever stands on the vent (2 of fire's ticks) and lights oil beside it. Monsters don't avoid vents |
| The Sporegrove | **The spores** | **4 patches** of puffballs (1–3 tiles). Treading on one, monster or you, puffs it away: every monster within **1 tile** is **blinded 3s** (it stumbles and loses its wind-up), and if you are within it your lamp dims for 3s. Fire makes spores **burst**: 2 of fire's ticks on the tile and the four beside it, lighting what is there |
| The Vermin Burrows | **Noise carries** | Every noise reaches **×1.75** further: cracked-wall blows, Wardcry's shout, alarm wards and a struck chest's clang. Breaking a **root cache** makes a racket that draws every monster within **12** tiles to the **cache**, not to you, which makes it a lure |

### Strange floors

*Files: `src/data/quirks.ts`, `src/systems/quirks.ts`*

Every so often the stairs do not go where stairs go. A floor **from depth 2 to
5** that is being generated for the first time in a delve has a chance of
rolling a **quirk** — **5%** at depth 2, rising **1.5 points per depth** to
9.5% at depth 5 — on its own stream (`quirk:<runSeed>:<depth>`), so the same
seed always gives the same strange floor and walking back up and down again
returns to it. Never depth 1, and never the throne.

There is no key, no branch and no rumour. You find out by walking down.

The floor itself is generated exactly like any other floor — same shape, same
seed, same stairs, same containers — and then **dressed**. Nothing a quirk does
can move a wall.

| | The Forbidden Pasture | The Silent Picture |
|---|---|---|
| Arrival | *The stairs end in grass. The sky is underneath you.* | *The colour goes out of the walls. Somewhere, a piano starts.* |
| What changes | The world is **upside down** — the camera rolls 180°, so the ceiling is beneath you and turning left looks like turning right. Your own weapon stays upright. Pale green daylight, and you can see **30 tiles** instead of 18 | **Black and white**: a luminance pass with the contrast pushed, the dither left on so it grains. The **simulation** runs at **×1.25** — you, the monsters, the shafts in flight and the run clock, scaled once at the top of the world update so nothing can fall out of step with anything else. The renderer's own flicker is not scaled; the torches gutter at their usual rate. A piano rag plays. Every creature wears a **top hat and a monocle**, and every melee weapon in your hands looks like a **cane** |
| The monsters | Every monster is replaced by **cattle of its own weight class** (matched on health, so the floor is as dangerous as its depth), and one becomes **The Prize Bull**. Cattle are weak to blunt and slash and resist pierce | Unchanged. The speed-up is the whole content: a flurry at ×1.25 is a different problem |
| Containers | Promoted **two tiers** — every urn is a chest, every chest a vault | Promoted **one tier** |
| Its relic | **The Prize Bull's Horn**, waiting on the far side of the floor | **The Impresario's Cane**, waiting on the far side of the floor |

The ×1.25 is a **clock**, not a damage number. Nothing on the Silent Picture
hits harder; it only arrives sooner.

Each floor's relic exists **nowhere else**: both carry a lock that keeps them
out of every Legendary roll in the game, including the King's guaranteed drop.
They are planted as a pickup on the walkable tile furthest from the arrival
stair, unidentified like any other relic.

### Surfaces: oil, water, ice and fire

*Files: `src/data/surfaces.ts` (rules and numbers), `src/systems/surfaces.ts` (placement and state), `updateSurfaces` / `elementReaches` / `freeze` / `slip` / `escapeFire` in `src/world/hazards.ts`, `stepOnto` in `src/world/enemy-ai.ts`*

Every fresh floor gets **pools** on the floor (`Floor.surfaces`), laid after generation on its own `surface:<runSeed>:<depth>` stream, so the floor itself and every golden hash are unchanged. Floors from before surfaces have none. A pool is 3–6 connected tiles grown from one tile of an ordinary room (normal, end, treasure, shrine), never on a stair or the tile in front of one, a door, a prop, a trap, or in the throne room.

| Biome | Oil pools | Water pools |
|---|---|---|
| Most biomes | 2 | 1 |
| Deep Mines (barrels) | 3 | 1 |
| Emberworks | 3 | 0 |
| Frost Vault | 1 | 2, laid as **ice** |
| Sunken Catacombs (already flooded) | 1 | 0 |

Every floor also gets **oil barrels** (`Prop.oil`, red hoops): **1**, or **2** in the Mines, the Emberworks and the Sporegrove (the barrel biomes). One stands against a wall, never beside a door, and only where it cuts nothing off (checked by a walk from the stair). It holds no loot. **Smashed**, it spills oil over its tile and up to **5** more (over bare floor or water). **Reached by fire**, it **bursts**: the spill goes up at once and **3** of fire's ticks land on its tile and the four beside it. The Emberworks also gets **vents** and the Sporegrove **spore patches** (*Biome laws*).

**One table, for everything.** Fire from any source lights oil and melts ice; frost from any source freezes water. The sources: a bolt crossing the tile (your Ember Bolt or Rime Lance, a monster's fire or frost bolt, a parried bolt), a blow landing on a monster there while it carries fire or frost (gear, a Kindled draught, a fire Weave), and the feet of a monster that is burning or made of fire (oil and ice only).

| Surface | What happens |
|---|---|
| **Oil** | Fire lights it: the tile burns for **6s**, then is bare floor. The fire walks to each touching oil tile after **0.3s**, one tile at a time |
| **Fire** | Every **0.5s** it bites whatever stands in it: you for `4 + 2 × depth` before armour (× the difficulty's trap damage, unavoidable like a trap), a monster for `10 + 5 × depth` × its fire resistance, raw (one that is immune to fire takes nothing and does not catch). A monster it bites **burns** (Ember Bolt's burn, twice the bite over 3s), so it carries the fire into any oil it runs through. Monsters never step into fire, and step out of it before anything else unless mid-swing. The playtest bot walks round it |
| **Water** | Fire never spreads onto it. A burning monster that steps in is put out. Frost freezes it into **ice for 20s**, and whatever stands in it: a monster is held **2.5s** (`frozenT`, drawn pale blue, out of whatever it was doing), you **1s** |
| **Ice** | Fire melts it back to water. A monster **struck on ice** (blow, throw or spell) **slips**: down for **0.8s**, out of its wind-up. Ice laid by a frozen biome stays until melted |

The Ashen King never freezes or slips, and is never blinded by spores. Every pool is drawn on its tile, with a few dim emissive pixels (oil's sheen, water's ripples, ice's glints) so it shows in a dark room; fire throws light and stands up as flames that shrink as it burns out.

### Elemental surfaces and residents

Wall choices use a position hash, without generation RNG. Emberworks uses five
slots: two soot-only walls, one split mortar seam, one molten bottom course and
one recessed furnace opening. Furnace candidates within two wall tiles of a
higher-priority candidate become soot brick, preventing adjacent grates. Pillars
use soot brick. Wall emissive pixels breathe at amplitude **0.35**, speed **3.8 rad/s**,
with phases offset by world position. Ambient light varies **±8% at 0.4 Hz**.
Floor and ceiling each have four separately hashed broken-basalt textures.
Floor glow uses amplitude/speed pairs **0.55/0.65**, **0.30/0.95**, **0.70/1.25**,
and **0.90/0.48** (speeds in rad/s); ceiling pairs range from **0.20/0.50** to
**0.38/1.31**. Warm residual light keeps the dry crust readable around the gaps. The ceiling
palette is dimmer than the floor. Emberworks doors use warped hot iron, with
matching locked art and a gentle **0.18/0.8** pulse.
Ceiling beads grow and wobble for **2.8–4.3 seconds** before detaching, then fall
with slower acceleration than Catacombs water. Floor bubbles swell for **1.25 s**
and burst at intervals of **6–10 s** at clear, on-screen floor sites. A burst
sprays 12 larger droplets; sites hidden by walls, pillars, closed doors or blocking
props are excluded. Moving out of view cancels the bubble and retries nearby.
Detaching beads glug, landings plop, and floor eruptions crack and thump, with
distance attenuation and stereo positioning. Both use a renderer-only
`lava-decor:seed:depth` stream, a pool capped at **5 beads / 28 particles**, and
at most two low orange lights. They freeze on pause and clear on floor changes.
Lava decoration has **no damage, collision, interaction or persisted state**;
texture changes also appear on existing saved floors.

The Frost Vault has five equally weighted wall textures and two floor textures;
only deep ice cracks glow (amplitude **0.15**, **1.1 rad/s**). Most ice is opaque
highlight or translucent glaze over stone. Other materials do not pulse.

Frost ceilings have **8–14 cluster centres**, at least four Manhattan tiles apart,
with **2–5 icicles** per centre where space permits. Height is **0.35–0.9 m**, with
sub-tile jitter up to **0.55 m**. Decoration uses `icicles:seed:depth`, its own
random stream. Icicles do not block movement, sight or interaction, emit no point
lights, and avoid stairs and doors. Existing saved floors stay as stored; newly
generated frost floors receive the clusters.

| Biome | Resident | Inherits all combat stats and scaling from |
|---|---|---|
| Emberworks | Scorched Bones | Skeleton |
| Emberworks | Cinder Guard | Skeleton Shieldguard |
| Emberworks | Emberback | Cave Spider |
| Emberworks | Slagborn | Ghoul |
| Frost Vault | Rimebound | Skeleton |
| Frost Vault | Hoarfrost Bat | Cave Bat |
| Frost Vault | Frozen Wretch | Ghoul |
| Frost Vault | Glacier Goblin | Goblin Shieldbearer |

These eight variants only spawn in their matching biome and keep their base's
minimum/maximum depth. Their element becomes their damage type, with **×0.45**
resistance to that element and **×1.6** vulnerability to the opposite. Every
other resistance is inherited. Base weight is halved, then the existing aligned
**×4** multiplier applies; variants never receive the favored-family multiplier.
The first material drop becomes the corresponding elemental shard, retaining its
chance and quantity; other drops, gold and item chance are unchanged.

**Delver Mole:** Burrows only, depths 1–3; HP 32, attack 9, defense 3, blunt;
step 0.65 s, windup 0.8 s, recovery 1 s, sight 5, scale 0.75, base weight 1
(and Burrows' favored-family multiplier). Skittish AI, ordinary depth scaling.
Raised digging claws use the existing frontal guard: **55% absorption**, **0.6 s
bash stun**, the same raise/hold/drop rhythm and guard-break rules as shields.
Blunt ×0.65, pierce ×1.4, slash ×1.3; flank it while its claws are raised.
Drops: rat hide 42% (1–2), bone 35% (1), copper 25% (1–2), gold 0–4,
item chance 2%. Burrows containers are **root caches**, with the same loot and
smash/open-tile behavior as urns.

### Depth 6 — The Ashen Throne (the boss floor)

Depth 6 is the bottom (`FINAL_DEPTH = 6`); there are no stairs down, only the way you came. It is generated differently from the floors above:

- A **9×11 throne room** is placed first, and the rest of the floor (8 rooms instead of `9 + depth`) is fitted around it.
- The throne room is forced to be a **dead end**: it gets exactly one connection, no loop links, and its entrance is an **iron door**.
- You arrive in the room **farthest from the throne**, so there's a floor to cross before the fight.
- **The Ashen King** waits two tiles inside, **alone**: a fight with him is a fight with him, not with whatever else is in reach while he winds up. The floor also carries 3 more wanderers than the usual `3 + round(1.2 × depth) + floor(rooms/4)`.
- Only the deep roster spawns here: **Ghouls, Frost Wisps, Hollow Knights, Flame Wraiths**. Skeletons stop at depth 4, archers and spiders at 5.
- Vaults, secret rooms (86% chance at this depth) and shrines still generate as normal. The key here is the **Ashen Key**.
- The biome has the densest torches of the game, iron doors and obsidian walls whose mortar glows.

**The fight.** 420 HP, 24 attack, 12 defense. It swings when adjacent and fires a **three-bolt shadow volley** when you line up at range 2+. It is immune to shadow, resists pierce (×0.95), takes ×1.5 from holy, and **can never be staggered** out of its wind-up — step out of the tile it aims at, block, or **parry**, which is the one thing that does stagger it and opens a second of double damage. Its volley can be parried a bolt at a time, and the returned bolt is shadow, which it is immune to, so turning his volley back is a way to stay alive rather than a way to hurt him.

**On its death** it drops a guaranteed **Legendary and an Epic item plus a blueprint**, star iron, shadow essence, a jewelled skull, 50% a dragon scale and 150–300 gold — dropped on a tile *beside* the king, because a **portal** opens on the tile he fell on and would otherwise bury the hoard. Killing it is worth **+25 renown** on top of the usual extraction reward (so 58 for a depth-6 extraction).

There is nothing below. Each new run rolls a fresh seed, so depth 6 can be farmed.

### The King's three phases

*File: `src/data/enemies.ts` (`KING_PHASES`), `src/world/boss.ts` (`checkBossPhase`)*

He was a very large trash mob: one telegraph, one volley, and thirty swings of
health. Then he was a crowd: two Hollow Knights beside him, so a guard that faces
one tile was always facing the wrong one. Now he fights **alone**, and the fight
asks a different question as it goes, each one a question the six floors above
already taught you, in their own vocabulary.

| | health | his moves | what changes | what it asks |
|---|---|---|---|---|
| **The Throne** | 100–65% | plain blow, thrust, sweep | the fight as it was, but the thrust reaches over a step back and the sweep catches a step aside | can you read a telegraph, and answer it with the guard rather than the feet? |
| **The Dark** | 65–30% | plain blow, feint, flurry, thrust | he puts out every torch in the throne room, and takes the **Shadow Step** (below) | can you fight blind, when he is not where you left him? |
| **The Last Stand** | 30–0% | plain blow, slam, sweep, flurry | the crown splits; he is faster, raises a ward of shadow that turns blows the way a shieldbearer's guard does, and flings **burning pitch** (below) | can you parry under pressure while the floor tells you where not to stand? |

The moves are the attack moves of section 5, with the same tells and the same
pricing, authored per phase in `KING_PHASES` rather than rolled from a creature
set.

**The Shadow Step** (the Dark onward). He melts into the dark and re-forms on a
tile beside you: never behind you, and on a flank rather than in front whenever
one is open, because the point is to make you turn. For **0.8s**
(`SHADOW_STEP_SECONDS`) he is a `lurk`, off his tile for every purpose: nothing
strikes him and nothing is struck. A violet puff marks where he will stand for
the whole of it, and he comes back in the ambusher's 0.5s recovery, so a step
costs you your facing, never a free blow. Once every **6s**
(`SHADOW_STEP_EVERY`): at once if you have backed off to two tiles or more,
and toe to toe only after another 3s, so the Dark is a fight and not a
teleporter. Rites cannot find him while he is gone.

**Burning pitch** (the Last Stand, Hard only). Every **7s** (`PITCH_EVERY`),
within three tiles of you, he flings pitch at your feet: your tile and up to
two beside it become oil, which catches after **1.2s** (`PITCH_FUSE`) and burns
like any oil (section 4, *Surfaces*). It never takes a way out while it leaves
you fewer than two clean neighbours, and never covers more than two. He stoops
to throw it, 0.6s of recovery, so the beat after is yours: step off, or punish
him and pay for it. Your own tile is the one you cannot look down at, so pitch
or fire under you shows as a glow up off the bottom of the frame and a status
line, the way Threshold's ground does.

**He stays one creature.** The phases change his sprite family, his glow, his
wind-up, his recovery, his moves and whether he carries a guard — and nothing else. His id,
name, resistances, hoard and health are untouched, because the codex, the field
notes and the one guaranteed relic in the game are all keyed off them.
`enemyView(def, hp, maxHp)` folds the phase into a copy of the stat block, so the
guard rhythm, the sprite picker and the volley all read the fields they always
read and simply get a different answer on the last floor.

**Which phase he is in is derived from his health**, not stored — so it cannot
drift out of step with the bar. `EnemyState.phase` only remembers how far the
fight has been *announced*, so each turn lands once. A phase crossed and skipped
in a single big hit still happens: the loop steps through every stage between,
or a crit inside a parry window would mean the room never goes dark.

**The turn.** He reels for 1.2s and cannot act while the room changes around
you — the same grace beat the mimic gets when it unfolds, and what keeps a
transition from being a free hit. Deliberately *not* a `vuln` window: that
belongs to the parry, and giving it away would cheapen the thing the last phase
exists to teach. Anything he already had in the air is cleared when the lights
go, because losing the room and three unseen bolts in the same instant is the
one genuinely unfair combination here.

**The dark is permanent.** The torches are removed from the floor, not dimmed,
so they do not come back — and the renderer rebuilds its lights from that list
every frame, so it is the whole effect. Only the throne room's own sconces go;
the corridor you came down stays lit, so the way back is still readable. The
automap is untouched, because the map is a memory of where you have walked, not
eyesight. This is also the moment the Lantern Wick finally earns its renown.

**Testing it.** `npm run dev` then `?autostart=boss` kits you out in the
depth-6 ladder gear and stands you at the back of the throne room. Dev builds
only — the helper is behind an `import.meta.env.DEV` guard and its module is
dropped from a production bundle.

**Measured.** `npx vitest run --config vitest.playtest.config.ts scripts/king.bench.ts`
stands the bot in the throne room in the depth-6 ladder kit with a perfected
flask and fights him at four skills (the chance of timing a parry and of
stepping off a volley's line; it swings only into an opening and steps off
pitch). On 2026-10-17, 24 seeds a row:

| skill | Hard: won | Hard: died in phase 1/2/3 | Normal: won |
|---|---|---|---|
| 35% | 0/24 | 7 / 13 / 4 | 24/24 |
| 55% | 6/24 | 0 / 11 / 7 | 24/24 |
| 80% | 18/24 | 0 / 1 / 5 | 24/24 |
| 100% | 20/24 | 0 / 0 / 4 | 24/24 |

With the two knights the same bot won **0/24 at every skill** on Hard: it could
only ever face one of three. The bot never steps out of a melee telegraph or
reflects a bolt, so these are a floor on what a person manages.

## 5. Monsters

*File: `src/data/enemies.ts`*

<!-- generated: monster-stats -->

| Monster | Depths | HP | Atk | Def | Type | Resists / weaknesses | Behaviour | Windup | Recovery | Step | Sight |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Drowned Bones | 1–3 | 34 | 8 | 3 | blunt | undead: **blunt ×1.5**, slash ×0.6, pierce ×0.55, **fire ×1.4**, frost ×0.6, **holy ×2**, shadow ×0.5 | melee | 0.7 | 1 | 0.7 | 6 |
| Gravecaller | 2–5 | 34 | 7 | 3 | shadow | undead: **blunt ×1.5**, slash ×0.6, pierce ×0.55, **holy ×2**, shadow ×0.5 | ranged | 0.6 | 1 | 0.5 | 8 |
| Your Shade | 1–6 | 60 | 12 | 6 | shadow | **holy ×1.5**, shadow ×0.5 | melee | 0.6 | 0.9 | 0.5 | 7 |
| The Tallyman | 3–5 | 100 | 24 | 0 | shadow | — | melee | 0.75 | 1.1 | 0.36 | 99 |
| Goblin Quartermaster | 2–5 | 70 | 10 | 6 | slash | **slash ×1.4**, pierce ×1.25 | melee | 0.5 | 0.8 | 0.45 | 8 |
| The Hoarder | 2–5 | 90 | 8 | 4 | pierce | slash ×1.3, pierce ×1.2 | skittish | 0.5 | 0.8 | 0.42 | 7 |
| The Rat King | 2–3 | 110 | 11 | 3 | pierce | slash ×1.3, pierce ×1.15 | melee | 0.7 | 1.1 | 0.9 | 6 |
| Tunnel Stalker | 2–4 | 25 | 9 | 1 | pierce | **slash ×1.35**, **fire ×1.5** | skittish | 0.4 | 0.75 | 0.26 | 5 |
| Ember Archer | 3–5 | 39 | 12 | 4 | fire | pierce ×1.2, fire ×0.5, **frost ×1.6** | ranged, fire bolt, speed 6, range 4 | 0.8 | 1.5 | 0.4 | 8 |
| Rime Archer | 3–5 | 39 | 12 | 4 | frost | pierce ×1.2, **fire ×1.6**, frost ×0.5 | ranged, frost bolt, speed 6, range 4 | 0.8 | 1.5 | 0.4 | 8 |
| Gloom Archer | 4–5 | 43 | 13 | 4 | shadow | pierce ×1.2, **holy ×1.7**, shadow ×0.5 | ranged, shadow bolt, speed 6, range 4 | 0.85 | 1.55 | 0.42 | 8 |
| Dawn Archer | 4–5 | 43 | 13 | 4 | holy | pierce ×1.2, holy ×0.5, **shadow ×1.5** | ranged, holy bolt, speed 6, range 4 | 0.85 | 1.55 | 0.42 | 8 |
| Icebound Guard | 3–5 | 66 | 13 | 10 | frost | undead: **blunt ×1.5**, slash ×0.6, pierce ×0.55, **fire ×1.7**, frost ×0.4, **holy ×2**, shadow ×0.5 | melee, shield (blocks 70%) | 0.7 | 1.1 | 0.65 | 7 |
| Spore Hunter | 3–5 | 63 | 14 | 5 | pierce | slash ×1.2, **fire ×1.7**, shadow ×0.7 | skittish | 0.55 | 0.9 | 0.42 | 6 |
| Giant Rat | 1–3 | 14 | 5 | 0 | pierce | **slash ×1.4**, pierce ×1.3 | melee | 0.38 | 0.65 | 0.3 | 6 |
| Bog Seraph | 3–5 | 145 | 21 | 13 | pierce | blunt ×0.85, **slash ×1.5** | melee | 0.7 | 1 | 0.65 | 6 |
| Goblin Cutpurse | 1–4 | 28 | 8 | 2 | slash | **slash ×1.4**, pierce ×1.25 | skittish | 0.45 | 0.7 | 0.4 | 7 |
| Goblin Archer | 2–4 | 20 | 8 | 1 | pierce | **slash ×1.4**, pierce ×1.25 | ranged, pierce bolt, speed 6.5, range 4 | 0.7 | 1.3 | 0.35 | 8 |
| Goblin Shieldbearer | 2–4 | 40 | 8 | 6 | slash | **slash ×1.4**, pierce ×1.25 | melee, shield (blocks 75%) | 0.5 | 0.8 | 0.45 | 6 |
| Cave Bat | 1–3 | 16 | 6 | 0 | pierce | blunt ×0.85, **slash ×1.4**, pierce ×1.3 | melee, floats | 0.24 | 0.4 | 0.2 | 5 |
| Skeleton | 1–4 | 30 | 9 | 4 | slash | undead: **blunt ×1.5**, slash ×0.6, pierce ×0.55, **holy ×2**, shadow ×0.5 | melee | 0.55 | 0.9 | 0.55 | 7 |
| Skeleton Archer | 2–5 | 26 | 9 | 4 | pierce | undead: **blunt ×1.5**, slash ×0.6, pierce ×0.55, **holy ×2**, shadow ×0.5 | ranged, pierce bolt, speed 7, range 5 | 0.75 | 1.4 | 0.5 | 8 |
| Skeleton Shieldguard | 3–5 | 50 | 11 | 9 | slash | undead: **blunt ×1.5**, slash ×0.6, pierce ×0.55, **holy ×2**, shadow ×0.5 | melee, shield (blocks 75%) | 0.6 | 0.9 | 0.55 | 7 |
| Ceiling Crawler | 2–5 | 30 | 10 | 2 | pierce | slash ×1.3, **pierce ×1.35**, **fire ×1.5** | melee | 0.42 | 0.8 | 0.28 | 5 |
| Cave Spider | 3–5 | 36 | 11 | 3 | pierce | slash ×1.3, **pierce ×1.35**, **fire ×1.5** | melee | 0.42 | 0.8 | 0.28 | 5 |
| Ghoul | 3–6 | 72 | 16 | 8 | slash | undead: **slash ×1.35**, pierce ×1.3, fire ×1.3, **holy ×2**, shadow ×0.5 | melee | 0.65 | 1 | 0.75 | 6 |
| Ember Wisp | 3–5 | 30 | 11 | 2 | fire | blunt ×0.7, slash ×0.8, pierce ×0.6, fire ×0, **frost ×2** | ranged, fire bolt, speed 5.5, range 4, floats | 0.7 | 1.45 | 0.42 | 8 |
| Frost Wisp | 4–6 | 36 | 13 | 2 | frost | blunt ×1, slash ×0.8, pierce ×0.6, **fire ×2**, frost ×0 | ranged, frost bolt, speed 5, range 4, floats | 0.8 | 1.6 | 0.45 | 8 |
| Hollow Knight | 5–6 | 135 | 21 | 20 | slash | undead: blunt ×1.2, slash ×0.7, pierce ×1.25, **holy ×1.6**, shadow ×0.5 | melee, shield (blocks 75%) | 0.7 | 1 | 0.65 | 7 |
| Barrow Champion | 5–6 | 170 | 24 | 14 | blunt | undead: **blunt ×1.5**, slash ×0.55, pierce ×0.5, **holy ×2**, shadow ×0.5 | melee | 0.85 | 1.2 | 0.8 | 7 |
| Flame Wraith | 5–6 | 82 | 19 | 6 | fire | blunt ×0.7, slash ×0.8, pierce ×0.6, fire ×0, **frost ×2** | ranged, fire bolt, speed 5.5, range 4, floats | 0.75 | 1.4 | 0.5 | 8 |
| Mimic | any chest | 46 | 13 | 8 | pierce | blunt ×1.25, pierce ×1.1, **fire ×1.35** | melee | 0.52 | 0.8 | 0.32 | 8 |
| Calf | 2–5 | 22 | 6 | 2 | blunt | blunt ×1.3, slash ×1.25, pierce ×0.85, holy ×0.9 | skittish | 0.42 | 0.7 | 0.34 | 6 |
| Wandering Heifer | 2–5 | 44 | 10 | 4 | blunt | blunt ×1.3, slash ×1.25, pierce ×0.85, holy ×0.9 | melee | 0.75 | 1.15 | 0.8 | 5 |
| Bull | 2–5 | 82 | 15 | 7 | blunt | blunt ×1.3, slash ×1.25, pierce ×0.85, holy ×0.9 | melee | 0.8 | 1.1 | 0.6 | 8 |
| The Prize Bull | 2–5 | 130 | 18 | 10 | blunt | blunt ×1.3, slash ×1.25, pierce ×0.85, holy ×0.9 | melee | 0.85 | 1.15 | 0.55 | 10 |
| The Ashen King | 6 (boss) | 330 | 32 | 22 | shadow | undead: pierce ×0.95, **holy ×1.5**, shadow ×0 | boss, shadow bolt, speed 4.5, range 3 | 0.8 | 1 | 0.8 | 12 |
| Scorched Bones | 1–4 | 30 | 9 | 4 | fire | undead: **blunt ×1.5**, slash ×0.6, pierce ×0.55, fire ×0.45, **frost ×1.6**, **holy ×2**, shadow ×0.5 | melee | 0.55 | 0.9 | 0.55 | 7 |
| Cinder Guard | 3–5 | 50 | 11 | 9 | fire | undead: **blunt ×1.5**, slash ×0.6, pierce ×0.55, fire ×0.45, **frost ×1.6**, **holy ×2**, shadow ×0.5 | melee, shield (blocks 75%) | 0.6 | 0.9 | 0.55 | 7 |
| Emberback | 3–5 | 36 | 11 | 3 | fire | slash ×1.3, **pierce ×1.35**, fire ×0.45, **frost ×1.6** | melee | 0.42 | 0.8 | 0.28 | 5 |
| Slagborn | 3–6 | 72 | 16 | 8 | fire | undead: **slash ×1.35**, pierce ×1.3, fire ×0.45, **frost ×1.6**, **holy ×2**, shadow ×0.5 | melee | 0.65 | 1 | 0.75 | 6 |
| Rimebound | 1–4 | 30 | 9 | 4 | frost | undead: **blunt ×1.5**, slash ×0.6, pierce ×0.55, **fire ×1.6**, frost ×0.45, **holy ×2**, shadow ×0.5 | melee | 0.55 | 0.9 | 0.55 | 7 |
| Hoarfrost Bat | 1–3 | 16 | 6 | 0 | frost | blunt ×0.85, **slash ×1.4**, pierce ×1.3, **fire ×1.6**, frost ×0.45 | melee, floats | 0.24 | 0.4 | 0.2 | 5 |
| Frozen Wretch | 3–6 | 72 | 16 | 8 | frost | undead: **slash ×1.35**, pierce ×1.3, **fire ×1.6**, frost ×0.45, **holy ×2**, shadow ×0.5 | melee | 0.65 | 1 | 0.75 | 6 |
| Glacier Goblin | 2–4 | 40 | 8 | 6 | frost | **slash ×1.4**, pierce ×1.25, **fire ×1.6**, frost ×0.45 | melee, shield (blocks 75%) | 0.5 | 0.8 | 0.45 | 6 |
| Delver Mole | 1–3 | 32 | 9 | 3 | blunt | blunt ×0.65, slash ×1.3, **pierce ×1.4** | skittish, shield (blocks 55%) | 0.8 | 1 | 0.65 | 5 |

<!-- /generated: monster-stats -->

Spawn weights: Giant Rat 3, Goblin Cutpurse 1 (3 until it learned to steal: a quarter of every depth-1 floor was pickpockets), Goblin Archer 2, Goblin Shieldbearer 1.5, Cave Bat 2.5, Skeleton 2, Skeleton Archer 2, Skeleton Shieldguard 1.5, Cave Spider 3, Ghoul 2, Ember Wisp 2, Frost Wisp 2, Hollow Knight 1.5, Barrow Champion 1.5, Flame Wraith 1.5. The Ember Wisp is the Frost Wisp's shallow counterpart, sharing its sprite rows under a warm palette — it puts the first elemental enemy on depth 3, which had none. Every floor holds at least five kinds, and each gives blunt, slash and pierce something it is good against — depth 6 without the Barrow Champion had no bone left to break, which left the club line with nothing to do on the final floor. Mimics never enter the ordinary spawn pool.

**Depth scaling.** The stat block above is what a monster is on the shallowest floor it appears on. Two multipliers stack on top, both in `depthPower()`:

- **Over-level**, `1 + 0.12 × (depth − minDepth)` — a monster standing below its own home floor is a veteran of its kind.
- **The floor itself**, `1 + 0.5 × (depth − 1)` — the player's gear tracks the *floor number*, because depth is what decides which materials drop, so the monsters have to track it too or the two curves never meet.

Their product is the **health** multiplier. Damage and armour are expressed as fractions of it rather than scaled again: `attackPower = 1 + 0.55 × (power − 1)` and `defensePower = 1 + 0.45 × (power − 1)`. Health climbs fastest on purpose — a deep floor should be a longer fight you can lose slowly, not a coin flip that removes you in two blows. A Hollow Knight on depth 6 is therefore 529 health, 55 attack and 46 defense, not the 135/21/20 in the table.

A monster lighter than **55 health** (`STAGGER_HP`) is knocked out of its wind-up when you land a blow, which is what makes trading with a rat different from trading with a ghoul. Bosses never stagger.

### Monster drops

<!-- generated: monster-drops -->

| Monster | Materials | Gold | Gear chance |
|---|---|---|---|
| Drowned Bones | bone 50% (1–2) | 0–5 | 2.5% |
| Gravecaller | bone 50% (1–2), ancient tome 6%, shadow essence 4% | 2–10 | 4% |
| Your Shade | — | 0–0 | — |
| The Tallyman | — | 0–0 | — |
| Goblin Quartermaster | copper ore 60% (2–3), iron ore 40% (1–2) | 15–40 | 25% |
| The Hoarder | gold nugget 50% (1–2) | 20–50 | 20% |
| The Rat King | rat hide 100% (3–5), bone 60% (2–3) | 15–40 | 20% |
| Tunnel Stalker | spider silk 35% | 0–3 | 1% |
| Ember Archer | flame shard 22%, iron ore 20% | 4–13 | 4% |
| Rime Archer | frost shard 22%, iron ore 20% | 4–13 | 4% |
| Gloom Archer | shadow essence 12%, iron ore 20% | 5–15 | 4.5% |
| Dawn Archer | sunstone 8%, iron ore 20% | 5–15 | 4.5% |
| Icebound Guard | frost shard 25%, iron ore 30% (1–2) | 2–9 | 4% |
| Spore Hunter | leather 30% (1–2), crystal shard 13% | 2–10 | 3.5% |
| Giant Rat | rat hide 42% (1–2), bone 35% | 0–2 | — |
| Bog Seraph | leather 50% (1–2), bone 35% (1–2), crystal shard 15% | 8–22 | 8% |
| Goblin Cutpurse | copper ore 35% (1–2), linen 28% (1–2), timber plank 21%, bone idol 14%, bone 35% | 3–12 | 5% |
| Goblin Archer | copper ore 28% (1–2), linen 21% (1–2), timber plank 21%, yew stave 14%, bone 35% | 2–8 | 3.5% |
| Goblin Shieldbearer | copper ore 35% (1–2), timber plank 28% (1–2), iron ore 17%, bone 35% | 3–10 | 4% |
| Cave Bat | bone 35%, leather 15% | 0–3 | 1.5% |
| Skeleton | bone 49% (1–3), iron ore 24% (1–2) | 0–6 | 4% |
| Skeleton Archer | bone 42% (1–2), yew stave 17%, timber plank 21% | 0–8 | 3.5% |
| Skeleton Shieldguard | bone 49% (1–3), iron ore 28% (1–2) | 2–8 | 4% |
| Ceiling Crawler | spider silk 50% (1–2), bone 30% | 0–5 | 3% |
| Cave Spider | spider silk 42% (1–2), crystal shard 6%, bone 35% | 0–4 | 2% |
| Ghoul | leather 35% (1–2), bone 42% (1–3), silver chalice 14% | 5–20 | 7% |
| Ember Wisp | flame shard 21%, crystal shard 24% (1–2), sunstone 6% | 0–5 | 3% |
| Frost Wisp | frost shard 32%, crystal shard 24% (1–2), moonstone 6% | 0–5 | 3% |
| Hollow Knight | iron ore 56% (2–3), silver ingot 28% (1–2), moonsilver 6%, wardstone 6%, gilded candelabra 7% | 10–40 | 16% |
| Barrow Champion | bone 63% (2–4), silver ingot 32% (1–2), moonsilver 8%, wardstone 6%, ancient tome 7% | 10–34 | 8% |
| Flame Wraith | flame shard 32%, gold nugget 14%, emerald 6%, shadow essence 4%, wardstone 5%, ancient tome 6% | 5–25 | 9% |
| Mimic | — | 0–0 | — |
| Calf | leather 45% (1–2) | 0–4 | 3% |
| Wandering Heifer | leather 60% (1–3), bone 30% (1–2) | 0–8 | 6% |
| Bull | leather 70% (2–4), iron ore 30% (1–2) | 4–18 | 12% |
| The Prize Bull | leather 100% (3–5), star iron 18% | 40–90 | 40% |
| The Ashen King | star iron 100% (1–2), shadow essence 100% (1–2), dragon scale 50%, jeweled skull 100% | 150–300 | 100% |
| Scorched Bones | flame shard 49% (1–3), iron ore 24% (1–2) | 0–6 | 4% |
| Cinder Guard | flame shard 49% (1–3), iron ore 28% (1–2) | 2–8 | 4% |
| Emberback | flame shard 42% (1–2), crystal shard 6%, bone 35% | 0–4 | 2% |
| Slagborn | flame shard 35% (1–2), bone 42% (1–3), silver chalice 14% | 5–20 | 7% |
| Rimebound | frost shard 49% (1–3), iron ore 24% (1–2) | 0–6 | 4% |
| Hoarfrost Bat | frost shard 35%, leather 15% | 0–3 | 1.5% |
| Frozen Wretch | frost shard 35% (1–2), bone 42% (1–3), silver chalice 14% | 5–20 | 7% |
| Glacier Goblin | frost shard 35% (1–2), timber plank 28% (1–2), iron ore 17%, bone 35% | 3–10 | 4% |
| Delver Mole | rat hide 42% (1–2), bone 35%, copper ore 25% (1–2) | 0–4 | 2% |

<!-- /generated: monster-drops -->

Eligible monsters independently roll a morsel at `0.28 − 0.024 × (depth − 1)`; loot find does not modify it. Blueprint chance remains `0.8% + 0.4% × min(6, depth)`. Loot find multiplies material chances by `1 + find/200` and gear chance by `1 + find/100`.

### Monster AI

*File: `src/world/enemy-ai.ts`*

- **Idle / wander:** a step every 1.2–3.2s, staying within 3 tiles of where it spawned.
- **Noticing you:** needs line of sight within its sight range; walls, pillars and closed doors block it. Alert lasts 6 seconds after losing sight (8 if you hit it), during which it paths to where it last saw you.
- **Chasing:** breadth-first pathfinding, recomputed about 3 times a second, up to 18 tiles. Closed doors block monsters, so shutting one behind you works.
- **Attacking (the telegraph):** the monster commits to a **move**, leans in and flashes for its windup in that move's colour, then strikes. A plain blow commits to the tile you are standing in, so **stepping out of that tile makes it miss**. Then it's in recovery and can't act. See *Attack moves* below for the rest of the vocabulary.
- **Staggering:** hitting a monster with under 55 base HP during its windup interrupts it (0.5s recovery). Bosses never stagger.
- **Shields** (Shieldbearer, Shieldguard): while you are close the guard runs a rhythm you can read off the sprite — the shield sweeps center (**raise**, 0.25s), holds (**up**, 1.4s), drops (**down**, 1.6s). A frontal blow into the raise is answered with a shield-bash: your guard drops, you are **stunned for 1 second**, and the bearer starts a swing you cannot dodge. A frontal blow into the hold is **absorbed for 75%** with no stagger; three chips running sag the guard and drop it early. Blows from behind, mid-swing, while reeling, or into the dropped guard land full — and break the chip count. Flank them, meet their swing, or time the drop.
- **Ranged:** only fire along a row or column with clear sight. They back away if you close to melee and sidestep to line up a shot. Bolts travel tile by tile, so strafing out of the line dodges them.
- **Skittish** (goblins): flee below 35% health. The chance is **2% per step** while it stands deciding (`SKITTISH_FLEE_PER_TICK`); mid-step it decides once per step.
- **Thieves** (the Goblin Cutpurse, and any *Thieving* elite): a melee blow that gets through (not parried, not blocked, and you survive it) takes one thing from your backpack: a piece of gear whole, or half a stack rounded up. Equipped gear is never at risk. The thief then flees at once, glowing gold so you can chase it in the dark, and the target bar says what it is carrying. It is a chase you can win, but have to work for. It runs at its normal pace (`THIEF_LADEN` is 1: you already outpace a goblin). After a step in your sight it has a **5%** chance to fumble its prize and stand still for **0.7s**. It runs in a panic, not cleverly: any step that isn't towards you, preferring to keep going straight, so it will bolt into a dead end. When it loses you it keeps sprinting for **2s** (`THIEF_BOLT`), then goes to ground, creeping one tile every **1s** (`THIEF_CREEP`) and still glowing. Every 4 steps, up to 3 times, 1–3 coins spill from its purse, leaving a short trail. Kill it and it drops what it took. If it spends **25 seconds** (`THIEF_ESCAPE`) out of your sight, it gets away and the item is gone. Cornered, it fights. It steals once; a thief that is already carrying does not steal again.
- **Boss:** melee when adjacent, otherwise a three-bolt shadow volley when aligned.


### How they come at you

*File: `src/world/approach.ts`*

- **The front first:** from a diagonal, a hunting monster takes the way in that you can see.
- **One at a time round the side:** only **1** may stand against you out of your view (`FLANKERS`), counting one on its way in. The rest hold two tiles off until there is room, so ordinary monsters do not put more than two on you unless you walk into them. Ambushers and the King follow their own rules.
- **Never without a sign:** before it steps in where you are not looking, a monster stops for **0.7s** (`FLANK_PAUSE`) with a growl from that side. Turn to it and it comes straight in.
- **Heard:** a hunting monster's steps, or wingbeats, sound from its side within **7** tiles while it is out of view.
- **Seen:** within **3** tiles, with a clear line to you, it lights that edge of the screen violet. Violet is close; red is a blow coming.
- **Archers** line up a shot from at least two tiles off, and back away from a near diagonal, not in beside you.

### Blows you cannot see

*Files: `src/world/danger.ts`, `src/world/enemy-ai.ts`*

The view covers one side of four, and a guard or parry only answers that side. So for the other three:

- **One at a time:** of the two monsters that may wind up at you at once, only **1** may be out of your view (`BLIND_ATTACKERS`). The King is exempt.
- **A longer tell:** a wind-up that begins out of your view takes **1.25×** as long (`BLIND_TELL`), and turning mid-swing does not change it. The King is exempt here too.
- **A warning:** the left, right or bottom (behind you) edge of the screen glows red while such a blow would still hit you, from the start of the wind-up and brighter as it closes. A shot lights its edge from 4 tiles out. A two-note cue plays from that side as the wind-up begins. The glow goes out when you turn to face it or step clear.

Standing still among four skeletons or four goblins on Hard, this takes blows from out of view down by about a third, and damage taken by 21–25%.

### Attack moves

*File: `src/data/attacks.ts`*

A creature carries a weighted **move set** and rolls one at the moment it
commits, so the same monster does not swing the same way twice running. A
creature with no set throws the plain blow every time, which is exactly what
every monster did before move sets existed.

The move multiplies the creature's own `windup`, `recovery` and `attack`, so a
fast creature's slam is still faster than a slow creature's.

| Move | Windup | Recovery | Power | Reach | Tell | What it does |
|---|---|---|---|---|---|---|
| Plain blow | ×1 | ×1 | ×1 | 1 | red flicker | The tile it aimed at, and only that tile |
| Jab | ×0.55 | ×0.7 | ×0.65 | 1 | pale yellow | Too fast to walk out of. Block it or wear it |
| Flurry | ×0.8 | ×1.8 | ×0.44 | 1 | pink | Three blows on one commitment, 0.26s apart, each re-aimed at where you are. The recovery afterwards is the longest in the game |
| Thrust | ×1.15 | ×1.1 | ×1.1 | **2** | blue | Reaches over the gap a step back just made. A wall in between stops it |
| Sweep | ×1.3 | ×1.25 | ×1.15 | 1 + flanks | orange | Also strikes the two tiles a sidestep would go to |
| Slam | ×2.1 | ×1.8 | ×1.9 | 1 | red, **growing** | Nearly twice the damage, with the sprite swelling as it gathers |
| Feint | ×1.6 | ×0.8 | ×1.35 | 1 | violet, **held steady** | The lean stalls once for 22% of the windup, at about the point an ordinary blow would have landed, then finishes. The hardest non-slam blow in the game if you spent your guard on the stall |

Reading them: the wind-up glow is the move. A steady glow instead of a flicker
is a feint holding its stall; a glow that grows with the sprite is a slam.

**A flurry's follow-ups are cancelled** if you open the creature up — a parry,
or anything else that leaves it vulnerable — so meeting the first blow is worth
doing even though two more are coming.

Every move is priced against the plain blow's damage over time and lands within
4% of it, except the sweep at 10% under. Move sets change what a fight asks of
you, not how hard it hits: measured across seven bot profiles, total damage
taken is flat while **hits taken rose about 28%** — the same damage in more,
smaller pieces. Numbers and method in `docs/ODDITIES.md`.

Who has one: vermin (rat, bat, tunnel stalker, mole) jab; spiders, ghouls,
spore hunters and mimics flurry; skeletons, goblin shieldbearers and your Shade
drill; shieldguards, icebound guards and the Quartermaster guard; the Cutpurse
feints; Drowned Bones, the Bog Seraph and the Wandering Heifer brute; the
Hollow Knight, the Barrow Champion and the Prize Bull do everything. Archers
and casters keep the projectile's beat, and **the King keeps his authored phase
script**.

### Floor lieutenants

*Files: `src/data/lieutenants.ts`, `placeLieutenant` / `lieutenantFalls` in `src/world/features.ts`, `rally` / `updateHoarder` in `src/world/enemy-ai.ts`*

When a floor from **depth 2 to 5** is first generated in a delve, it has a **40%** chance of a **lieutenant**, rolled on its own stream (`lt:<runSeed>:<depth>`). Never on the throne floor, placed at least 10 steps from the arrival stair, and announced by a clue in the log rather than by name.

| Lieutenant | Where | While it lives | When it dies |
|---|---|---|---|
| **Goblin Quartermaster** (70 HP, 10 attack, 6 defense; a goblin under a red war banner) | only on floors with at least 2 goblins, placed in the room with the most | every goblin on the floor deals **×1.25** damage and never flees | every goblin on the floor breaks and **flees**, and its **strongbox** drops: a vault-tier roll |
| **The Hoarder** (90 HP, 8 attack, 4 defense; a bloated rat with a sack of coin, glowing gold) | any floor | it walks to the nearest loot pile within **18** steps (never a key or a flask shard), stuffs it into its sack, and keeps **3** tiles away from you, fighting only when cornered in reach | everything it gathered spills out, plus its own gold and loot |
| **The Rat King** (110 HP, 11 attack, 3 defense; a crowned heap of rats, tails in a knot) | only the Vermin Burrows, depths 2–3 | each sixth of its health lost cuts a **rat** loose, up to **5**, and takes **10%** off its blows; each time, it squeals and every rat, bat, mole and stalker within **8** steps (14 with the Burrows' own noise) comes to it | every rat on the floor **flees**, and it always leaves **The Rat Hat** |

**The Rat King rolls on his own** (`ratking:<runSeed>:<depth>`, `placeRatKing`): **45%** on a Burrows floor at depth 2 or 3 (27% on Normal), never on a floor that has another lieutenant or a strange floor, and at most one a delve. He keeps to the biggest room far from the stair, walks slowly (0.9s a step), and until he notices you his squeal can be heard every 5s from within 16 steps. His clue: *"Something with far too many feet is dragging itself about down here."*

Clues: *"The goblins here move in formation. Somewhere on this floor, someone is giving orders."* and *"Coin scrapes across stone somewhere on this floor. Leave nothing lying around."*

### The Tallyman

*Files: `src/world/tallyman.ts`, `untouchable` in `src/world/boss.ts`*

The one thing that cannot be killed. He comes for a floor you have stayed on too long: **depths 3 to 5**, on Hard and Hardcore only, never on a strange floor or the throne.

| Time on the floor | What happens |
|---|---|
| 6:00 | A bell is struck and the torches gutter |
| 7:15 | The bell again: time to go |
| 8:00 | **He arrives**, 14 to 26 walking steps away, out of sight, and farther than you are from the stairs nearest you |

- **He always knows where you are,** and walks at 0.36s a step against your 0.24s (0.30s backwards).
- **Nothing hurts him:** blows, throws, spells, fire and traps do nothing, and nothing calms, blinds, chills, hexes or pushes him. Closed doors open for him; locked ones do not. Monsters in his way change places with him.
- **He hits like a bull** (24 attack, shadow, 0.75s wind-up). A guard works as usual. A parry holds him for a second, and a dodge goes past him.
- **The stairs lose him,** and so does leaving the delve. The next floor's clock is its own; the floor you lost him on keeps half of his (4:00), so he comes back to it sooner.
- **Getting away from him** the first time writes his page in the codex. He carries a scythe, a ledger and nothing you can have.
- The clock (`Floor.linger`) is the floor's own time, saved with it. It stops when the game is paused.
- HE SPEAKS LIKE THIS, and is always polite about it.

### The Gravecaller and remains

*Files: `src/data/necromancy.ts`, the Gravecaller pass at the end of generation in `src/systems/dungeon.ts`, `markRemains` / `updateRaiser` / `raiseCorpse` in `src/world/enemy-ai.ts`*

**The Gravecaller** is a hooded skeleton with a skull-topped staff: 34 health, 7 shadow attack, undead resistances (weak to blunt and holy), sight 8. It is never in the ordinary spawn pool. Its own pass places one on an **Ossuary or Catacombs** floor at depth 2+, with a `50% + 10% × (depth − 2)` chance, in a room that already has undead in it where possible. Those biomes only appear at depths 1–3, so in practice that means depths 2–3. It keeps about 3 tiles away and only swings if cornered.

**The chant.** When it's aware of you, off cooldown and has raised fewer than **3** this life, it picks the nearest fallen **undead** within **4 tiles** in its line of sight and chants over it for **2s** (`RAISE_CHANNEL`). The corpse glows green and is drawn upright as the chant runs. When the chant completes, the corpse stands at **50%** health, `risen` (it pays nothing when it falls again), in recovery for 0.8s before it may wind up. Then **6s** of cooldown. Goblins, rats and the like stay dead.

**Three answers:**
- **Break the chant.** Any damage to the Gravecaller breaks it (1.5s before it can start again). It's under the stagger threshold, so thrown shafts and reflected bolts work at range.
- **Shatter the remains.** A blunt killing blow, or one that overkills by **25%** of the monster's health (`SHATTER_OVERKILL`), leaves bones that can't be raised.
- **Sanctify them.** A killing blow while you have any Holy damage, or struck while standing on Threshold's consecrated tile, leaves remains that can't be raised. So does a kill by **Smite** (§9b), the one spell that sets remains.

The log says so ("The bones shatter…", "The remains are sanctified…") when a Gravecaller is within 10 tiles to care. Only melee killing blows and Smite set remains; a kill by a trap, a thrown shaft, any other spell or a Vengeful burst leaves ordinary remains. The placement pass doesn't mark its tile as occupied, so loose loot and keys land exactly where they always did. The Hard golden test removes it and still matches the pre-elite hash.

### Ambushers

*Files: `src/data/ambush.ts`, the ambush pass at the end of generation in `src/systems/dungeon.ts`, `updateLurker` / `emerge` / `knockOut` / `dive` in `src/world/enemy-ai.ts`*

Some monsters are not standing where you can see them. A **lurker** (`EnemyState.lurk`) clings to the ceiling or lies under the floor. Until it comes out it is not on its tile for any purpose: you walk under or over it, bolts pass it, it does not block other monsters, it doesn't count as a nearby threat (so it can't give itself away by stopping tap-to-loot), it doesn't show on the map, and it throws no light, not even as an elite.

**The fairness rule: an ambusher never deals damage the moment it appears.** It lands or surfaces on its own tile if that is free, otherwise on a free tile beside you. It then starts in recovery for **0.5s** (`AMBUSH_BEAT`) before it may wind up, with the normal red flash. An ambush costs you position, never a free hit.

| | Ceiling dropper | Buried |
|---|---|---|
| Who | **Ceiling Crawler** (30 HP, 10 attack, a Cave Spider's timing; never in the ordinary spawn pool) | **Tunnel Stalkers** on Vermin Burrows and Deep Mines floors (half of them, `STALKER_BURIED`), and a diving **Delver Mole** |
| Where | Over corridor tiles at least 8 steps from the arrival point: 1 per floor at depths 2–3, 2 at depths 4–5, none at depth 1 or on the throne floor | Wherever the stalker spawned |
| How you see it | Spotted by the same look that finds traps (the tiles ahead, plus the four beside you, with Lantern Wick and Charlie Work reaching further). Sounding finds any within 6. Spotted: a dark shape high up, red eyes showing. Unspotted: invisible | Always visible as a **mound** of turned earth (a flat decal that heaves slowly) |
| Set off by | You coming within 1 tile | You coming within 1 tile |
| The tell | **0.6s** (`DROP_SECONDS`) of falling, with dust and a skitter: "Dust sifts down from above — something skitters!" | **0.4s** of rumble: "The ground heaves!" |
| Strike it first | A spotted dropper on the tile you face can be hit from below | Any mound on the tile you face can be hit |

**Struck where it hides**, a lurker comes out at once, reeling for **1.5s** (`KNOCKOUT_STUN`) and open to double damage like a parried monster. The one-button tap swings at a visible lurker in front of you. A monster standing on that tile takes the blow instead: you hit what is in front of you, and the lurker above or below stays put until it comes out on its own, onto a free tile.

**The Delver Mole dives.** Once per life, below **35%** health, it goes under instead of fleeing. It travels as a mound one tile per **0.45s** (slower than you walk), heading greedily for the tile at your back, for **2–4s** or until it is beside you. Then it surfaces, preferring your back, under the same no-damage rule.

Placement uses its own stream (`ambush:<floorSeed>:<depth>`) after elites, so it moves nothing else. `hard-golden.test.ts` removes placed droppers and un-buries stalkers before matching the pre-elite hash.

### Elites

*Files: `src/data/elites.ts`, `promoteElite` in `src/systems/dungeon.ts`, `enemyView` in `src/data/enemies.ts`*

An ordinary spawn can be promoted to an **elite**: the same monster with one trait on top. The chance is **0 on depths 1–2**, then `3% + 2% × (depth − 2)`: **5% at depth 3, 7% at 4, 9% at 5, 11% at 6**, about 1.3 elites per floor from depth 3 down. It applies on every difficulty, with no Oath or Seal needed. The King is never promoted. The roll uses its own hashed stream (`elite:<floorSeed>:<enemyId>`) *after* generation, so it never moves a wall, a chest or another monster. `hard-golden.test.ts` proves this by demoting every elite and matching the pre-elite hash.

**Every elite can be read before it matters.** It throws light in its trait's colour, pulses slowly in that colour (never the fast red flicker of a wind-up), stands 10% taller, and its target bar shows the trait in its name and colour. Hovering the name gives the rule.

| Trait | Colour | Weight | Effect |
|---|---|---|---|
| Hasted | yellow | 3 | wind-up ×0.75, recovery ×0.75, step ×0.7 |
| Ironhide | steel | 3 | armour ×1.6, health ×1.25 more, step ×1.3 (slower) |
| Frenzied | red | 3 | below 50% health: wind-up ×0.7, recovery ×0.6, step ×0.8 |
| Vengeful | violet | 2 | 1.0s after it dies, its corpse bursts: its own tile and the four beside it, for 1.5× its blow, of its damage type. It hits you like any blow from that tile, so facing it you can block or parry; standing on the body you cannot. Monsters in the blast take it raw (× their resistance), so it can kill its friends and set off another Vengeful corpse. The corpse stays up, pulsing violet, until it goes off |
| Thieving | gold | 2 | steals like the Cutpurse (see *Thieves* above). Never on ranged monsters or on a born thief |

Every elite has **×1.5 health** on top of the depth curve (Ironhide ×1.875 in all), baked in at spawn. The timing and armour changes are read live through `enemyView`, so the stat block itself never changes. The name ("Hasted Skeleton") is display only: the codex, contracts and field notes still key off the monster's id, and an elite kill counts as a kill of its kind.

**Rewards:** gold ×2.5, gear chance ×3, material chances ×1.5. They lean on the same draws an ordinary kill makes, never add draws, so ordinary kills are unchanged.

---

## 6. Interacting

*Files: `interact` in `src/world/world.ts`, `src/world/shrines.ts`, `src/world/loot.ts`*

| Thing | What happens |
|---|---|
| Door | Opens/closes. Monsters can't open them |
| Locked door (vault) | Needs that floor's key, which is always findable without it; consumes the key |
| Masonry-marked wall | Push it aside to open a secret room |
| Chest | Opens into the loot window; gold goes straight to your purse. 12% are mimics: two pale points in the lid seam are the quiet tell. Strike it first: an honest chest glances your blow off (and may lose fragile loot), a mimic wakes; either way the clang carries |
| Urn / barrel | Smash by attacking or interacting; small loot |
| Shrine | One of three flavours — see below. The prompt names it before you touch it |
| Stairs | Walk into the alcove. Floor 1's up-stairs leaves the dungeon |
| Portal | Appears when the boss dies; steps you home and ends the run |
| Town portal | Opened by a Scroll of Recall; steps you to Bleakmere with the run still going |
| Loot pile | Coins and keys are picked up automatically; items open the loot window |

### Shrines

A shrine serves one of five gods, fixed per floor and rolled from its own seed stream. **You can tell which before you pray**: the flame, the orb and the light it throws across the room are a different colour, and the prompt names it. Praying is a decision, not a coin toss. Weights are font 4, idol 4, stone 3, blood 2, strife 2.

| | Colour | Prompt | What it does |
|---|---|---|---|
| **Font of Mending** | cold blue | *Drink at the font* | **60% of your health** and all of your stamina, **+1 flask charge** (never above max), and **lifts a curse**. Never harms you |
| **Hollow Idol** | violet | *Pray at the hollow idol* | **65%**: the same mend (including +1 flask charge) and a blessing. **35%**: a curse for the rest of the run, replacing any you carry (never a sworn Frailty) |
| **Offering Stone** | gold | *Offer N gold at the stone* | Up to **3 paid offerings** per stone, each costing **75% more** than the last (`30 + 25 × depth`, ×1.75 per offering made — D1: 55 → 96 → 168; D6: 180 → 315 → 551). Each offering has a **25% chance of silence**: the coin is taken and nothing answers, no mend and no blessing. Too poor? It stays unused — come back with the coin. The stone never refills a flask charge: a mend you can pay for three times would turn gold straight back into heals |
| **Sanguine Altar** | crimson | *Bleed at the red altar* | Pay **half your current HP** (rounded down, single use, refused at 1 HP — it cannot kill you) for `40 + 30 × depth + pay` gold. HP is a currency: bleed here, mend at a font |
| **Shrine of Strife** | ember orange | *Challenge the ember shrine* | Free to invoke, single use: `2 + ⌈depth/2⌉` depth-appropriate enemies rise around the shrine already alerted (never the boss). They drop ordinary loot, and the last trial-marked kill pays `60 + 40 × depth` gold. A trial thief that gets away with your things counts as gone. One trial at a time per run |

No shrine restores you outright any more. A font that refills the bar is a save point, and a save point every other floor is the end of attrition as a mechanic — so it is a large, welcome, *partial* mend, and it does not undo the delve.

At most one shrine room per floor at a 55% base rate, with pity guarantees: at least one shrine across depths 1–3 and at least two across depths 4–6 of a run. Droughts are capped at two floors.

**Blessings** (one per run, scaling with the depth prayed at): Fortune (+40 loot find, +5 per depth past 2), Fury (+30% damage: your Attack, your belt's, your conduit's Power and the elements on each), Warding (+6 defense, +1 per 2 depths), Vitality (+20% maximum health, healing the gained amount on pickup).

**Curses** (one per run, independent of your blessing — you can carry both):

| Curse | Effect |
|---|---|
| Frailty | −20% maximum health |
| Leaden Limbs | −15 speed: slower swings, and slower steps once total Speed is under −12 |
| Dulled Edge | −25% damage, on everything Fury raises |
| Hunted | monsters see you 3 tiles further |
| Brittle Bones | worn gear takes +1 wear per event |

A curse lasts until a **font** washes it off or the run ends, which is what makes crossing a floor for a blue light worth doing. Once you already hold a blessing an idol has little left to give you and the same 35% to take — so the second idol of a run is usually a worse bet than the first, and leaving it alone is a legitimate play.

**Scroll of Recall:** 5 seconds of standing still, then a **town portal** tears open on the tile in front of you. Moving, attacking or being hit cancels the reading.

### The town portal

Diablo's, in short: a two-way door that costs one scroll for the round trip.

- Stepping through puts you in **Bleakmere with the run still open** — the day does not advance, the market does not move, contracts do not age, and the dungeon is exactly as you left it.
- The coin you were carrying is **banked into your purse** on arrival, so you can spend what you found. It is no longer at risk if the rest of the delve goes badly.
- In town the Descend button becomes **Step back through the portal**. It drops you on the portal's own tile, at the depth you left from, and the portal **closes behind you**.
- **One at a time.** Reading a second scroll collapses the first portal and opens a new one where you stand.
- The portal is part of the save, so closing the browser in the middle of a portal trip and coming back still works.
- A portal trip never heals you: Bleakmere watches, it does not mend. Full health returns only with a new delve — the day turns, the hero rests.


### Cracked walls

*Files: `src/data/walls.ts`, `placeCracks` in `src/systems/dungeon.ts`, `strikeCrack` in `src/world/enemy-ai.ts`, the cracked-wall box in `src/render/level-mesh.ts`*

Some wall tiles are **cracked**: the biome's own wall with a fissure drawn over it. Any weapon breaks one in **3 blows** (`CRACK_BLOWS`), by decision, to be revisited after play. One quiet exception, kept as an easter egg and left out of the patch notes on purpose: an unbroken **Mining Pick** brings any cracked wall down in **one** blow ("The pick finds the fault line."). Every blow:
- **wears your weapon** by 2, like a landed hit
- is **loud**: monsters within **6 tiles** (`CRACK_NOISE`) are alerted to where you stand, through walls

A broken wall becomes floor for good. The tile, its floor, ceiling and inner walls are laid when the level is built, so the opening is finished the moment the box sinks away.

| Kind | What shows | Where | Breaking it |
|---|---|---|---|
| Shortcut | a plain fissure | a wall one tile thick between two floors at least **12 steps** apart the long way round | opens a new way through |
| Seam | a thin fissure with a few dull glints, noticed on a second look | a wall tile with exactly one open side | opens an alcove and spills **2–4** metal ore for the depth |
| Cache | a faint, broken mortar outline of a bricked-up niche with a hairline crack; the subtlest of the three | a wall tile with exactly one open side | opens an alcove with a hoard rolled like a **chest**, never less than `10 + 8 × depth` gold |

Per floor: 2 shortcuts, 1 cache, and `1 + 2 on Burrows/Mines floors + 1 from depth 4` seams, at least 6 tiles apart. None on the border, within a tile of a door, stair, secret or blocking prop, on a wall a torch hangs from, or on the throne floor. Breaking one only ever adds floor, so it can't strand a key or a stair. Placement is the last generation pass, on its own stream (`cracks:<floorSeed>:<depth>`); the Hard golden test removes it before matching the pre-elite hash.

The one-button tap swings at a cracked wall you face.

---

## 6a. Traps

*Files: `src/systems/dungeon.ts` (placement), `src/world/world.ts` (`TRAPS`), `src/world/traps.ts` (spotting, springing)*

Every trap starts **hidden and armed**. You spot one by looking at it: the tiles ahead down a clear line (**two**, or **three** with Lantern Wick) and the four tiles beside you are checked on every step and every turn. Spotting is not a dice roll — it is whether you were looking. A held W down a corridor gives you one step of warning, which is the whole point.

A spotted trap is drawn as a floor decal — cold iron against warm stone, so it reads by hue and value if you are looking at the floor, without glowing or being labelled. It stays marked on the automap (orange armed, grey spent) and can be disarmed with **[F]** from the tile in front. When sprung, the mechanism gives one short settling pulse and remains permanently visible at full value as distinct wreckage: a crossed dart plate, collapsed spikes, or a broken ward. It never fades out.

**Nothing shouts at you.** Springing one plays its sound, shakes the frame and names it in the log ("The floor gives way onto spikes!") — the same weight as taking any other hit. A first careless run down a corridor should cost you; what the game owes you is the means to do better next time, which is: the plate is genuinely visible, the log tells you what hit you, the sprung trap stays on the floor and the map to be looked at, and the disarm prompt appears when you face one.

| Trap | Damage | Type | On top of that |
|---|---|---|---|
| Dart trap | `5 + 3 × depth` | pierce | Fires from a pinhole in an adjacent wall |
| Spike pit | `9 + 5 × depth` | pierce | The heavy one: 39 at depth 6, before armour |
| Alarm ward | none | — | Every monster within 12 tiles gets 10s of alert pointed at the ward |

Damage goes through the normal mitigation, so armour and Warding help; **blocking does not**, since a trap is under you rather than in front of you. Each trap fires once and is then spent.

**Disarming always works** — the skill was noticing it, not fiddling with it. It yields salvage 60% of the time (25% for wards): iron or timber from a dart, iron or copper from spikes, bone or linen from a ward. That is what makes clearing one worth the detour instead of walking around it.

**Monsters set them off too**, taking 80% of the listed damage with no mitigation. Backing over a spike pit you have already found and letting a Hollow Knight follow you across it is a legitimate tactic.

Placement weights: 45% dart, 35% spikes, 20% ward. Treasure, vault and secret rooms are seeded first and prefer spikes, so greed is what gets guarded.

---

## 7. Loot and items

*File: `src/systems/items.ts`*

An item is **base × material × rarity × affixes × quality**. Nothing is stored except those; stats and names are derived.

| Rarity | Affixes | Value multiplier |
|---|---|---|
| Common | 0 | ×1 |
| Uncommon | 1 | ×1.35 |
| Rare | 2 | ×1.9 |
| Epic | 3 | ×2.8 |
| Legendary | 4 (and a unique name like "Duskfang") | ×4.5 |

**Rarity roll** (weights, `f = 1 + find/100`, floored at 0.1): Common `100 / f`, Uncommon `(18 + 4×depth) × f`, Rare `(4 + 1.8×depth) × f`, Epic `(0.5 + 0.6×depth) × f`, Legendary `(0.06 + 0.16×depth) × f`. Natural Rare, Epic, and Legendary drops unlock at depths **3, 5 and 6**; guaranteed boss rewards can exceed these gates. A Rare on the second floor made the first two floors' worth of Commons pointless the moment you saw one.

**Item level** = `depth × 2 + 0–2`. It sets affix strength. **Quality** = `0.86–1.08 + 0.04 × rarity`, a multiplier on the base stats.

**Material tier** drives the stat scaling: `base + perTier × (tier − 1)`, times quality, plus the material's own bonuses. Secondary recipe materials provide a structural bonus by category (Metal → Defense, Wood → Speed, Hide → Health, Cloth → Stamina, Bone → Attack), scaled by tier, plus their full material-specific modifiers. Crafted recipe mastery multiplies positive base and per-tier stats after quality; it does not multiply penalties, material bonuses, or affixes.

Natural equipment materials are gated by both tier and rarity, then weighted down by material rarity. First floor per tier is `1, 1, 2, 4, 5, 6` (`TIER_DEPTH`), and Rare, Epic and Legendary materials cannot appear before depths 3, 5 and 6. Tier 3 — silver, gold, ironwood — used to be reachable in the first chest you opened on floor one, which is most of why the power curve ran away: the gear ladder was three rungs ahead of the floor ladder by depth 2. The metal you are wearing should say how deep you have been. A visible consequence: **the day-one market does not stock iron**, because a day-one delver could not have brought any back.

The tier a floor aims for is `1 + 0.55 × (depth − 1)`, plus `−0.7 … +0.8` of spread, weighted by `e^(−1.6 × |tier − target|)`.

**Identification:** Common drops are identified; Uncommon and better arrive unknown, showing the base but hiding affixes, which **do not apply** until identified. Identify with a Scroll of Identify or pay the appraiser `10 + 12% of value` (Appraiser's Eye L1 makes that 40% cheaper; L2 identifies Rare and lower on the spot). Unidentified gear sells for 45% of its price.

**Item value** = `(baseValue × (1 + 0.9 × (tier − 1)) + materialValue × 1.5 + 4 × affix values) × quality × rarity multiplier`.

**Salvage** (at the forge) returns half the recipe's primary material, 50% of the secondary, and `20% × rarity` chance of a gem.

### Durability

Only the gear that takes the blows wears out. **Rings and amulets never degrade** — a ring that needs repairing is book-keeping, not a decision.

| Slot | Pool at tier 1 | At tier 5 |
|---|---|---|
| Weapon | 140 | 252 |
| Offhand | 130 | 234 |
| Body | 150 | 270 |
| Head | 120 | 216 |
| Hands | 110 | 198 |

The pool is `slotBase × (0.8 + 0.2 × material tier)`, so better metal lasts longer as well as hitting harder. Crafted recipe mastery also multiplies this pool.

**What costs a point:**

| | |
|---|---|
| Weapon | **2** per blow that **lands** on a monster (**3** on a two-hander's cleave). Every third swing at empty air costs **1** |
| Thrown belt | one per shaft that **hits**, and one more per shaft **called back**. Shortest pool in the game at 90 |
| Offhand | **2** per hit you **absorb** on the shield. A **parry costs nothing** — one more reason to meet the swing instead of hiding behind it |
| Armour | **2** on one worn piece, picked at random, each time a hit **gets through** unblocked |

The Brittle Bones curse adds **+1** to every wear event. Rings, amulets and `never_dulls` gear never wear.

**Breaking** is not a cliff you fall off blind: gear says so once when it drops under 25% ("close to failing") and once when it goes. Broken gear stays equipped and still gives **15% of its stats** — an emergency backup, not a build. But a broken shield cannot guard at all, and a broken edge cannot cleave: holding block with a broken guard earns you a warning, not a guard.

**Repairs** are at the forge, in the *Repairs* pane: `ceil(value × 0.5 × (1 − condition))` gold per piece plus a tier floor (T1 4g … T5 50g, pro-rated to missing durability), broken gear listed first, with a *Mend all*. Repair cost uses the item's **sound** value, so letting something rot is never the cheaper play. Buyers can see wear, though: worn gear sells for `0.45 + 0.55 × condition` of its price.

A 6-floor delve runs 150–350 landed blows, and a sound weapon takes 70 (tier 1) to 126 (tier 5), so one that starts the run at full will not always finish it. (The weapon's pool was 110 until Patch 133, when a tier-3 edge was gone in 77 blows. It is 98 now.) That is what the pack loadout and the town portal are for: carry a spare, or go home and mend.

### Relics: the bespoke legendaries

*Files: `src/data/uniques.ts`, `src/systems/relics.ts`*

**There are no Legendaries but these.** A Legendary roll no longer produces a
Rare with four affixes and a generated name — it is diverted into one of twelve
hand-authored relics, each a fixed base in a fixed material with one effect that
hooks a system the game already runs. A relic still takes **two** ordinary
affixes for texture (never four), rolls quality 1.08–1.26, and arrives
**unidentified** like any Rare+ drop: the name lands at the appraiser, and the
effect does nothing until you know what you are holding.

An affix may never roll on a stat a relic deliberately spends, so a Bright Error
cannot roll back the Block it gives up.

**Two registers, and a key to switch between them.** Every relic says what it
does twice: `rule` is plain words, which is what a tooltip shows by default and
what makes it feel like an object rather than a row in a spreadsheet; `detail`
is the same effect with every number in it. **Hold Shift** on a keyboard, or
**tap the tooltip** on a touchscreen, and the tooltip swaps register — durability
changes from `Condition 62%` to `Condition 74 / 120`, and item level, quality and
base value appear. Neither register is the real one; some decisions want the
sentence and some want the figure. **The codex reads the same way** — plain words
by default, numbers on Shift, with a *Numbers* button standing in for Shift on a
touchscreen. The swap is done in CSS off a `detail-mode` class on `<body>`, so a
screen that is already open changes register without being rebuilt and never
loses its scroll position or its selection.

Every figure in `detail` is locked to the constant it came from by
`src/__tests__/uniques.test.ts` — a tuning change that turns a rule into a lie
fails the suite rather than reaching a player.

| Relic | Base | Effect |
|---|---|---|
| An Entirely Ordinary Sword | Star-Iron Long Sword | +8 Attack; 0 durability lost per blow, ever, so no repair bill |
| The Implication | Moonsilver Dagger | +25% damage per banked parry, stacking to 3 (+75%). An unblocked hit drops it to 0; a blocked one keeps it |
| Champion of the Sun | Silver Mace | +70% damage to the undead, nothing against the living |
| Riggs' Answer | Moonsilver Kite Shield | A parried melee blow deals 100% of the attacker's damage back, at its own type, on top of the stun and doubled damage |
| Bergholt's Bright Error | Gold Buckler | +4 light radius (9.5 → 13.5); −42 Block %, absorbing 7–15% where a plain gold buckler takes 45% |
| Eulogy Plate | Star-Iron Plate | +14 Defense, +20 Health; **all** healing at exactly 50% |
| Charlie Work | Silver Band | +2 tiles of trap-reading: 4 ahead instead of 2 |
| Kitten Mittens | Shadow-Silk Gloves | −2 tiles off every creature's sight; a skeleton's 7 becomes 5 |
| The Big Toe | Wyrm-Bone Big Toe | +6 Attack; a 17% chance on each kill of a second morsel dropping beside the first |
| The Prize Bull's Horn | Wyrm-Bone Horn — *Forbidden Pasture only* | +4 Attack per consecutive blow landed without one landing on you, to 6 (+24). Any damage clears it, **including a blow you blocked**. Keeps the spear reach of 2 |
| The Impresario's Cane | Deep-Yew Cane — *Silent Picture only* | Wind-up, recovery, walking and drinking all take **92%** as long. A cane's Attack is a fraction of any real weapon at its depth, which is the trade |
| The Rat Hat | Rat-Hide Rat Hat — *the Rat King only* | Giant Rats ignore you until you hurt one; then every rat on that floor turns on you as usual. The next floor starts fresh. No other vermin is fooled, nor the Rat King. +4 Defense, +5 Speed, +10% Loot Find |
| Dr. Mantis Toboggan's Rod | Moonsilver Rod | +4 Attack (spell Power). A cast the pool can't cover is paid in health: **10% of max health per charge short**. Never the last point: a cast that would take it is refused |
| Fight Milk | *Legendary flask infusion* | While infused: stamina regen 22/s → 37.4/s, −20 max stamina; sip potency −10 points |

**Depth.** Legendary only becomes available at depth 6 (`rarityAvailableAtDepth`),
so relics are a bottom-of-the-dungeon thing by construction. Each also carries
its own `minDepth`.

**The King's promise.** The Ashen King's guaranteed Legendary is always one this
playthrough has **never held**, until the whole set has dropped; after that it is
any of them. Elsewhere an unseen relic is weighted ×6 against one you have.

**Relics locked to a floor.** The Horn and the Cane carry an `only` marker and
are kept out of every Legendary roll in the game — a chest cannot produce one,
and neither can the King's promise. Each waits on the far side of its own
strange floor instead, which makes them the only relics that can be found
**above depth 6**, since every other Legendary needs a depth-6 rarity roll.
Their bases are not in the drop pool either, so the only Horn and the only Cane
in the game are the ones their floors hand you.

**The Rat Hat is locked too,** to the Rat King rather than to a floor: he always
drops one, and nothing else ever does.

**The Big Toe is not locked.** Its base is an ordinary weapon found from depth
2 and forged at the bench like any other; only its Legendary is a relic, and
that comes from the usual depth-6 roll.

**Two records, because holding is not knowing.**

| | Field | Written when | Drives |
|---|---|---|---|
| Held | `lifetime.uniquesSeen` | it enters your **pack** | the King's "never held" promise |
| Named | `lifetime.uniquesKnown` | it is **identified** | the codex entry |

A relic left on the floor or lost with the run was never held. A relic in your
pack that the appraiser has not seen shows in the codex as *unappraised* — a
shape you are carrying and nothing more. The name is supposed to land at the
appraiser, and a codex that opened on pickup would hand you the identification
for free.

**Fight Milk** is a Legendary flask infusion. It is never stocked by a merchant
and never craftable: `0.8% × depthFactor` in a chest, `3% × depthFactor` in a
vault or secret chest, where `depthFactor` runs 0 at depth 1 to 1 at depth 5.
and never craftable. Installing it at the forge consumes the bottle and the
effect remains until another infusion replaces it. Legacy in-progress runs that
already drank one retain the old `run.tonics` effect until that delve ends.

**The codex** (Bestiary → Relics) lists all nine, locked to a silhouette until
found. Under `vite dev` each has an Unlock/Relock bench, the same as the creature
animation bench, so a new icon and a new effect can be read without a lucky drop.

### Containers

Each newly generated chest has a deterministic **12% chance to be a mimic**. It looks almost right: two pale points interrupt the lid seam, visible to someone who has learned to check without announcing the trick to a first-time player. It follows the Dark Souls rules:

- **Open it** and it grabs you. You are held for **1.1s** (no moving, guarding, drinking, parrying or interacting), then it bites once for **2.5× its normal attack** before armour. Guard, parry, parry grace and block stamina are all ignored; only armour softens it, and it can kill. It spits you out and you are down another **0.45s**, then the mimic has a 0.8s beat before its first ordinary wind-up.
- **The first bite a save ever takes never kills**, on Hard as on Normal: it leaves you on 1 health at worst, and the log names both tells. Nothing can be answered once the lid is up, so a death there teaches nothing. "Ever" is read off the codex (a mimic's worst hit on you, or a death to one), so it needs no save field, and every bite after that is the real thing.
- **Strike it first** and the blow only wakes it: no damage, it rises over 0.9s at **full health** and fights. No grab is possible.
- **Strike an honest chest** and the blow glances off: the chest stays shut. **Every blow breaks one thing inside**, and a blunt or two-handed weapon has a 55% chance of breaking a second. The order is worst first: one unit of a fragile piece (gem, valuable, consumable, blueprint), then one unit of a crafting material, then a dent of 40% of max durability in a piece of gear, and when nothing else is left, 25% of the remaining gold. On opening, the log lists what was lost. Measured over 150 chests, one blow costs 23–27% of a chest's value (sell value plus gold), and two cost 32–36%.
- **Any strike on a chest clangs.** Every living enemy within **7 tiles** (Manhattan, through walls) is alerted to your position.
- **An opened chest breaks in one blow**: it becomes splinters, stops blocking its tile, and makes no clang. Any loot pile on it stays.
- Every chest strike costs 1 weapon wear. Testing costs loot and noise; reading the lid tell and opening a chest you trust costs neither.

On touch, tap the action button to open a chest and hold it (0.35s) to strike it instead. Killing a mimic releases the same tier of hoard the chest would have contained, including vault and secret-chest rewards.

**Why it is 46 health and 13 attack.** At 58 and 17 the mimic was the strongest thing on depths 1–2 (twice a skeleton's blow, ten club hits to kill) and the most consistent killer in the playtest. The bot reads the death for what it is with `Policy.wary`: once a mimic has bitten the save, it reads the tell on the next one at that rate and strikes it awake. On 2026-10-17, over 48 seeds each, a fresh character (parry 35%) took a bite down to 21% of its health on average and then lost 8 of its 23 mimic fights. Neither a longer beat after the spit (2s) nor a smaller bite (×2) moved that; the lighter body halved it, to 4 deaths for the fresh character and 1–2 for the depth-4 kit (from 5), with overall death rates inside the noise. The bite stays ×2.5: it is the homage, and it is the price of not checking.

| Source | Contents |
|---|---|
| Urn / barrel | 40% a material (1–2), 30% gold `2 – (5 + 2×depth)`, 5% valuable |
| Chest | `8–18 × depth` gold, 1–2 material stacks, 17% gear, 18% valuable, 10% gem, 7% identify scroll, 5% blueprint, 0.8%×depth Fight Milk. Loot find scales the gear, valuable and gem rolls |
| Vault / secret chest | `40–75 × depth` gold, an Uncommon+ item (Rare+ from depth 4; 25% a second Uncommon+), a valuable, a gem, 35%/70% blueprint, 35% a scroll, 3%×depth Fight Milk |

Vault rooms contain one premium chest. Special chests roll at the current depth rather than advancing every reward table by one floor.

**Most urns are nothing**, which is what makes the one with a gem in it worth the swing, and a chest's gear chance is less than half what it was — a chest that hands you a weapon every other time is a vending machine, and you stop reading the room it is standing in. Vaults and secret chests are deliberately left generous: they are behind a key and behind a wall you had to read, and they are the two places in the dungeon that are supposed to pay.

**How many are on a floor** (`src/systems/dungeon.ts`):

| Room | Contents |
|---|---|
| Start | 25% one urn |
| Ordinary / stairs room | 12% a chest, 45% an urn, 15% a second urn, 50% a bone pile |
| Treasure | a chest, 15% a second, 1–2 urns |
| Vault | the vault chest and a bone pile |
| Secret | the secret chest |
| Shrine | the shrine, 40% an urn |
| Throne | 2 urns, 2 bone piles |

Plus `1 + ⌈depth/2⌉` loose piles on the floor, each 55% a little gold (`2–5 × depth`) and otherwise a material stack. That comes to eight or nine lootable things on a floor against a sixteen-slot pack. It used to be nineteen, and if every room pays then no room is worth remembering.

---

## 8. Materials and commodities

*File: `src/data/materials.ts`* — 30 tradeable goods. Tier drives crafted stats; value is the market's fair price.

| Material | Category | Tier | Rarity | Value | Bonus as primary / catalyst |
|---|---|---|---|---|---|
| Copper Ore | metal | 1 | Common | 8 | — |
| Iron Ore | metal | 2 | Common | 15 | — |
| Silver Ingot | metal | 3 | Uncommon | 42 | +3 Holy |
| Gold Nugget | metal | 3 | Rare | 75 | +3 Crit, +6 Find |
| Moonsilver | metal | 4 | Epic | 190 | +6 Frost, +4 Crit |
| Star Iron | metal | 5 | Legendary | 460 | +10 Shadow, +6 Attack, +5 Crit |
| Timber Plank | wood | 1 | Common | 5 | — |
| Yew Stave | wood | 2 | Uncommon | 22 | +3 Speed |
| Ironwood | wood | 3 | Rare | 64 | +2 Attack, +1 Defense |
| Rat Hide | hide | 1 | Common | 4 | — |
| Leather | hide | 2 | Common | 13 | — |
| Wyrm Leather | hide | 4 | Epic | 170 | +18 Health, +3 Defense |
| Dragon Scale | hide | 5 | Legendary | 520 | +10 Fire, +30 Health, +4 Defense |
| Linen | cloth | 1 | Common | 6 | — |
| Spider Silk | cloth | 3 | Uncommon | 36 | +4 Speed |
| Shadow Silk | cloth | 4 | Epic | 155 | +7 Shadow, +4 Crit, +4 Speed |
| Bone | bone | 1 | Common | 3 | — |
| Jade | gem | 2 | Uncommon | 46 | catalyst → Vital (+Health) |
| Crystal Shard | gem | 2 | Uncommon | 40 | catalyst → Tireless (+Stamina) |
| Moonstone | gem | 3 | Rare | 92 | catalyst → Lucky (+Crit) |
| Emerald | gem | 3 | Rare | 110 | catalyst → of Plunder (+Loot Find) |
| Frost Shard | gem | 3 | Rare | 96 | catalyst → Rimed (+Frost) |
| Sunstone | gem | 3 | Rare | 104 | catalyst → Blessed (+Holy) |
| Wardstone | gem | 3 | Rare | 98 | catalyst → of the Vigil (+Spell Focus) |
| Flame Shard | gem | 4 | Epic | 205 | catalyst → Blazing (+Fire) |
| Shadow Essence | gem | 4 | Epic | 230 | catalyst → of the Leech (+Leech) |
| Bone Idol | valuable | 1 | Common | 26 | sell only |
| Silver Chalice | valuable | 2 | Uncommon | 58 | sell only |
| Gilded Candelabra | valuable | 3 | Rare | 96 | sell only |
| Ancient Tome | valuable | 3 | Rare | 125 | sell only |
| Jewelled Skull | valuable | 5 | Epic | 280 | sell only |

---

## 9. Item bases

*File: `src/data/items.ts`* — stats shown at material tier 1, with the per-tier gain.

Bases are arranged into **gear lines** (`GEAR_LINES`), each running from the crudest piece to the strongest: dagger → short sword → long sword, club → mace → mining pick → war axe, buckler → kite → tower, cap → helm → great helm, jerkin → hauberk → plate, gloves → gauntlets, with spear, robe, band and pendant standing alone. Every step up a line is tuned to **beat the step below it forged two material tiers better** — a copper long sword edges out a silver short sword — so upgrading the base is always worth more than upgrading the metal. Each step also starts dropping one depth later and is proportionally scarcer in the drop table. Nothing is gated: a line is a power ordering, not an unlock chain.

| Base | Slot | Stats (tier 1) | Per tier | Windup / recovery / stamina / reach | Value | From depth |
|---|---|---|---|---|---|---|
| Dagger | weapon | 5 atk, 5 crit | +3 atk, +1.5 crit | 0.12 / 0.26 / 10 / 1 (crits ×2.4) | 18 | 1 |
| Short Sword | weapon | 12 atk | +4 atk | 0.18 / 0.36 / 16 / 1 | 28 | 2 |
| Long Sword | weapon | 21 atk | +5.5 atk | 0.26 / 0.48 / 24 / 1 | 55 | 3 |
| War Axe | weapon | 36 atk | +3.5 atk | 0.36 / 0.62 / 22 / 1 | 60 | 4 |
| Mining Pick | weapon | 26 atk, 2 crit | +4 atk | 0.30 / 0.54 / 20 / 1 | 52 | 3 |
| Mace | weapon | 15 atk | +4.5 atk | 0.28 / 0.52 / 17 / 1 | 45 | 2 |
| Spear | weapon | 19 atk | +4.5 atk | 0.24 / 0.56 / 17 / **2** | 48 | 2 |
| Club | weapon (wood/bone) | 6 atk | +4 atk | 0.22 / 0.44 / 16 / 1 | 10 | 1 |
| Halberd | weapon **2H** | 32 atk, −7 speed | +8 atk | 0.36 / 0.70 / 27 / **2** **cleave** | 118 | 3 |
| Great Maul | weapon **2H** | 40 atk, −12 speed | +9 atk | 0.48 / 0.78 / 31 / 1 **cleave** | 128 | 4 |
| Greatsword | weapon **2H** | 36 atk, −8 speed | +8 atk | 0.40 / 0.64 / 29 / 1 **cleave** | 172 | 5 |
| Big Toe | weapon (bone/hide) | 17 atk, −4 speed | +4 atk | 0.30 / 0.58 / 19 / 1 **cleave 40%, stagger 0.35s, 2 chips** | 44 | 2 |
| Horn | weapon (bone) — *not in the drop pool* | 20 atk | +4.5 atk | 0.26 / 0.54 / 18 / **2** | 60 | — |
| Cane | weapon (wood) — *not in the drop pool* | 8 atk, +4 speed | +3.5 atk | 0.16 / 0.32 / 9 / 1 | 40 | — |
| Throwing Knives | **thrown** | 5 atk | +1.4 atk | — (thrown only) | 26 | 2 |
| Throwing Axes | **thrown** | 12 atk | +2.8 atk | — (thrown only) | 58 | 3 |
| Javelins | **thrown** | 17 atk | +2.9 atk | — (thrown only) | 88 | 4 |
| Buckler | offhand | 1 def, 35 block | +1 def, +5 block | — | 18 | 1 |
| Kite Shield | offhand | 4 def, 55 block | +1.5 def, +5 block | — | 38 | 2 |
| Tower Shield | offhand | 8 def, 74 block, −10 speed | +2 def, +4 block | — | 60 | 3 |
| Cap | head (hide/cloth) | 1 def | +1 def | — | 9 | 1 |
| Helm | head (metal) | 4 def | +2 def | — | 30 | 2 |
| Great Helm | head (metal) | 9 def, 5 hp | +2.5 def | — | 55 | 3 |
| Robe | body (cloth) | 1 def, 10 stamina | +1 def, +5 stamina | — | 18 | 1 |
| Jerkin | body (hide) | 3 def | +2 def | — | 24 | 1 |
| Hauberk | body (metal) | 8 def, −5 speed | +3 def | — | 55 | 2 |
| Plate Armor | body (metal) | 15 def, −10 speed, −10 stamina | +4 def | — | 92 | 4 |
| Gloves | hands (hide/cloth) | 1 def, 3 speed | +1 def | — | 12 | 1 |
| Gauntlets | hands (metal) | 4 def, 1 atk | +1.5 def, +0.5 atk | — | 28 | 2 |
| Band | ring (metal) | 1 crit | +1 crit | — | 24 | 1 |
| Pendant | amulet (metal) | 5 hp | +5 hp | — | 34 | 2 |

### Weapon handling

Stamina does **not** regenerate mid-combo (`world.ts` gates regen on `attack === 'idle'` plus a 0.5s gap), so the axis that separates weapons is **how long one full bar lets you keep swinging, and what that bar buys**. Three classes:

| Class | Weapons | Feel |
|---|---|---|
| Blades | dagger, short sword, long sword | Highest DPS (45–58), smallest hits, shortest windup, shortest window (3.1–3.8s), worst damage per stamina (1.70–1.79) |
| Haft | club, mace, mining pick, war axe | Biggest hits (up to 50), longest windup (to 0.36s — you are committed), longest windows (4.5–5.5s), best damage per stamina (1.83–2.27) |
| Reach | spear, halberd | Reach 2; mid DPS, strong efficiency, hits from outside most enemies' range |
| Two-handed | greatsword, great maul, halberd | The hardest hits in the game, a cleave that spills into the rank behind, two guard chips — bought with the offhand slot, your footspeed and your stamina bar. See below |
| Thrown | throwing knives, throwing axes, javelins | A finite stock thrown at range, and a poor short weapon once it is gone. See below |

The **Dagger** is the crit weapon and the one build-scaling weapon. It carries its own Crit % (5, +1.5 per material tier) and crits for ×2.4 instead of ×1.6, so the same Crit % ring is worth more than twice as much on a dagger as on anything else. Bare it is an ordinary entry weapon (50 effective DPS, below a Short Sword); with +20 Crit % from gear it is second only to a Long Sword, and a build that stacks Crit % to the 60% cap makes it the strongest weapon in the game on both burst and damage per stamina bar. `lucky` and `fox` roll on every slot, and a tier-5 Band carries 5 on its own, so the cap is reachable if you commit to it.

A swing must be **paid for in full**: below its stamina cost the attack is refused. How tired you are still shows in the damage through `staminaPower` (down to a 40% floor), but a spent bar buys nothing. Holding attack on a fresh bar gives a burst — six swings with a short sword — then throttles to roughly one swing per second as regen trickles back.

Damage type is the second axis, and it is a **triangle**, not a ladder:

- **Blunt** crushes bone and rigid things — 1.5× on skeletons, 1.25× on the mimic, 1.2× on the Hollow Knight's plate.
- **Slash** opens unarmoured flesh — 1.4× on rats and goblins, 1.3× on spiders, 1.25× on ghouls; it skates off bone (0.6×) and plate (0.7×).
- **Pierce** punches through armour and hide — 1.25–1.35× on soft living things and 1.25× through the Hollow Knight's plate, but it finds nothing vital in a skeleton (0.55×) or a wraith (0.6×).

Averaged over the bestiary that lands at blunt ×1.13, slash ×0.99, pierce ×0.97, and every type now has four to six enemies weak to it. Blunt stays marginally ahead because the dungeon is undead-heavy, which is the point of the club line.

Neither axis alone picks a weapon. Ranked by burst the Long Sword leads (57 effective DPS); ranked by damage from one full stamina bar the order inverts and the War Axe leads (224 against the Long Sword's 177). Short fights favour blades, long ones favour haft.

Those two figures are a Rare kit with affixes. For a like-for-like comparison of the *bases* alone, `npm run tables` now prints a **weapon roster**: every base forged at tier 3 with no affixes, its average hit taken over the whole bestiary at each monster's home depth, and its DPS and damage-per-bar side by side. That is the table to read when placing a new weapon, and it is what the two-handed and thrown sections below are measured against.


### Two-handed weapons

Three bases take both hands: **Halberd**, **Great Maul**, **Greatsword**. Wearing one empties the offhand — `equipFrom` sends the shield back to whatever container the weapon came from, and refuses the swap outright if there is no room for it rather than eating the shield. `derivePlayer` applies the same rule a second time, independently, because the playtest harness and the boss arena build `Equipment` records by direct assignment and never call `equipFrom`; without it they would measure a maul *and* a tower shield and every number they print would be a build the game cannot produce.

| | With a shield | Two-handed | One-handed, no offhand |
|---|---|---|---|
| Block absorption | `stats.block`, 35–90% | **20%** | 30% |
| Parry | Unchanged | **Unchanged** | Unchanged |

**Two-handers hit harder than anything one-handed, and the cost is weight.** `npm run tables` prints every base on one ladder, forged at tier 3 and averaged over the whole bestiary:

| Base | Per hit | DPS | Damage per stamina bar | Swing cycle |
|---|---|---|---|---|
| **Great Maul** | **54.5** — the biggest in the game | 38.1 | **176** | 1.43s |
| **Greatsword** | 45.8 | **40.5** — the highest | 158 | 1.13s |
| **Halberd** | 40.6 | 35.6 | 150 | 1.14s |
| War Axe | 37.8 | 38.5 | 172 | 0.98s |
| Long Sword | 28.1 | 38.0 | 117 | 0.74s |
| Spear | 23.7 | 29.6 | 139 | 0.80s |

All three out-hit every one-handed weapon by a distance. What they cost is **Speed**, and that penalty is not one tax but three: `derivePlayer` divides windup and recovery by the speed factor, so the swing slows; every step you take slows; and past **−12 total speed** you tip into `encumbered` and your steps slow again by 20%. A Great Maul alone sits exactly on that line. A Great Maul over Plate Armour is well past it, and you will feel every corridor.

They also drink the bar: 27–31 stamina a swing against a Long Sword's 24 and a Spear's 17, which is three swings from a full bar on the maul.

This replaced an earlier rule that no two-hander could lead the table on DPS. That was the wrong knob — it kept them a rounding error behind the War Axe *while they also gave up a shield*, so there was no reason to carry one but flavour.

**Where they are not the answer:** the enemy armour curve (`ENEMY_ARMOUR_K = 45`) compresses flat damage hard, and the Ashen King has the most armour in the game. Against him a moonsilver Long Sword lands 44.8 and a moonsilver Great Maul lands 53.9 — a 58% Attack advantage becomes 20% — so the faster weapon wins the damage race and the maul is the *slowest* kill in the roster at 35.5s against the Long Sword's 24.1s. Against the Hollow Knight and the Barrow Champion, where blunt is strong and armour is lower, the maul is the fastest kill by a distance: 9.7s against a War Axe's 14.7s. That is the damage triangle doing its job, and the throne room is a parry fight rather than a damage race anyway — a parry doubles a 54-damage blow.

Each also pays the shield back in something a shield cannot buy:

- **Cleave**, on all three, at **25%** of the blow. It is centred on **the thing you hit, not on you**: every one of the eight tiles touching the target takes a quarter — beside it, diagonally, and *behind* it. Your own tile is excluded, because a swing that wrapped back around would be free damage on whatever had already closed, which is precisely the position a two-hander is meant to be bad in; the main target is excluded because it already took the blow in full. A cleave that catches anything wears the weapon twice.

  That centring is the whole difference between the cleave and a shield. A guard only ever covers the tile you face; the cleave covers the rank *behind* the tile you face, which nothing else in the game reaches. With a halberd, whose target is two tiles out, the cleave lands three tiles deep into a corridor.

  Each cleaved blow is **glancing**: one guard chip, never the two a full two-handed swing is worth, and it never bashes a shield open. Walking a two-hander into a line of shieldbearers is not a shortcut through their guards.

  It is deliberately a spill rather than a second swing. Against three bodies packed around the one you hit, a tier-3 Great Maul does about 42 into the target and 10 into each of the others — 72 across the group in one 1.2s cycle for 23 stamina, against a Long Sword's 28 into one of them. Better, and not remotely a reason to go looking for a crowd: it is what makes being caught by one survivable, not what makes starting one correct.
- **Stagger** adds seconds to a struck enemy's attack cooldown — 0.5s for the halberd, 0.3s for the other two. It buys time; it does not cancel a wind-up, because cancelling wind-ups is the parry's job and stays the parry's job. Weapons with an explicit `stagger` no longer get the light-enemy wind-up interrupt, so it replaces that rather than stacking with it.
- **Two guard chips** instead of one, so a shielded enemy's guard breaks in two blows rather than three. The **Mace** is the one-hander that shares this.
- The **halberd** keeps reach 2, the spear's trick, without a free hand for a shield.

They are **lines of one** in `GEAR_LINES`, like the spear. A line *step* is required to beat the step below it forged two material tiers better on its own stats, and a two-hander's compensation is paid in a slot that comparison cannot see; appending one to the blade or haft line would force it to be strictly better than everything under it. Each is tuned laterally against the whole ladder instead.

### Thrown weapons

Three bases are thrown rather than swung: **Throwing Knives**, **Throwing Axes**, **Javelins**.

**They are not weapons and do not take the weapon slot.** A belt of shafts has a slot of its own, so you wear one alongside whatever is in your hands — and unlike a shield, a two-hander does not displace it. A greatsword and a bandolier of javelins is a legal, and good, loadout.

Two consequences follow from that and are worth stating plainly:

- **The belt pays no stats.** Its Attack is what a *throw* is worth and is read separately; it never reaches your Attack, Defense or anything else. If it did, it would be a ninth gear slot and every build would wear three knives it never threw.
- **A throw is scored on the shafts alone.** Your sword never makes your javelins hit harder and good javelins never make your sword hit harder. Everything else about you — Crit, Life Leech, elemental damage — still rides along, because those are things about *you*. The belt's own elemental damage and Life Leech (its affixes, and its metal's: silver's Holy, moonsilver's Frost) are added on top, for its throws only — a Blazing belt sets javelins alight and leaves your sword as it was. One helper, `thrownView`, does this substitution for both the game and the balance harness, so the throw that is measured is the throw that happens.
- **A throw has no animation of its own.** The shaft leaves your body and is a projectile from that moment; your hands hold their rest pose. A throw runs through the same wind-up and recovery machinery a swing does, so once thrown weapons stopped having a viewmodel there was a melee weapon left on screen for those states to animate — hurling a javelin swung your greatsword. `anim.attackThrow` holds for the whole of both states and the renderer sits the pose out.
- **You throw with [T], never with the attack button.** Attack used to throw by itself whenever nothing was adjacent, which meant the weapon decided for you: you could not choose to close and stab, could not swing at a barrel, and stepping back from a fight spent a javelin you were saving. A throw is a decision, so it has a key. Point blank is allowed — you pressed the key, you meant it.

| Base | Stock (tier 1) | Per tier | Windup / recovery / stamina | Speed | Range | Power | DPS | A full belt is worth |
|---|---|---|---|---|---|---|---|---|
| Throwing Knives | 6 | +0.5 | 0.16 / 0.15 / 9 | 9 tiles/s | 4 | ×1.53 | 33.8 | 73 damage |
| Throwing Axes | 4 | +0.5 | 0.24 / 0.35 / 15 | 7 tiles/s | 5 | ×1.21 | 34.2 | 101 damage |
| Javelins | 2 | +0.5 | 0.32 / 0.44 / 19 | 8 tiles/s | 7 | ×1.31 | 34.0 | 77 damage |

DPS and belt value are measured at tier 3, averaged over the whole bestiary, by the weapon roster in `npm run tables`. Every belt throws at about **85%** of a Long Sword's rate of damage (34 against 40): the range is what you pay for, from four to seven tiles away. A full belt is three to seven shafts, and then it is nothing until you call them back. Belts used to match the Long Sword exactly, which made range free (#131).

**Recovery is the knob that matters.** The belt's value is fixed by its stock, so the recovery decides how much of it lands while one monster walks in from the belt's range (they close at 0.4–0.7s a tile). The recoveries were cut to 0.10 / 0.14 / 0.18s when throws lost their viewmodel, which put every belt at 47–62 DPS, above every weapon in the game, and let a belt empty itself into a single approaching monster before it arrived. They are 0.15 / 0.35 / 0.44s now: still quicker than the 0.34 / 0.46 / 0.58s they started at, and level with the Long Sword. `npm run playtest:belts` plays the careful bot in the depth-4 kit with and without each belt, throwing at anything coming down a line (`Policy.throw`); on 2026-10-17 it died 42% of the time with no belt against 46–58% with one, both before and after the retune — within the ±10% this sample can resolve. The bot never backs away while it throws, so a person gets more of the belt than it does.

`attack × thrown.power` is the number to compare against a weapon's Attack. Material and craft rank ride along, which keeps thrown weapons inside the power ladder rather than beside it: a tier-3 javelin lands near a Long Sword, and knives well under one. That is where a thing you can only do a handful of times, from outside its reach, belongs.

**The stock is finite and per-delve.** It is filled once — the first time you carry that base into a delve — and nothing refills it afterwards: not descending a floor, not sleeping in town. Stock is tracked per *base*, not per item, so a second set of javelins in the pack is not a second magazine.

A spent shaft flies, and where it stops — wall, enemy, or the end of its range — it lands on the floor as a marker on `Floor.thrown`, which persists with the floor: walk upstairs and back down and it is still lying where it fell. A shaft that hits something lands **on that thing's tile**, not the tile in front of it; landing it in front meant a point-blank throw fell at your own feet and was collected the same frame, so the one range at which a thrown weapon is supposed to be a bad idea was the one where it was free. Walking over a shaft collects it.

**Hold [R] to call them back, one at a time.**

| | |
|---|---|
| Rate | **One shaft leaves the floor every 0.75s**, then flies home at 11 tiles/s |
| Reach | The whole run. A shaft on another floor, or more than 9 tiles away, starts its flight 2 tiles in front of you instead of crossing the dungeon |
| Stamina | None. The wait is the whole cost — charging the bar you need *during* a fight for the thing you do *after* one paid for nothing |
| Durability | One point of belt wear per shaft, as it lands back in your hand |
| Cooldown | None. Old saves may still carry a `retrieveCd`; it only counts down |
| Stopped by | Letting go of R, swinging, casting, being stunned, taking a blow, unequipping the belt or changing floors. Walking does not stop it |

The key ignores repeats, so a held R starts the call once rather than restarting it at the key-repeat rate. All of T, R, G and C ignore key repeats.

A called shaft is never in limbo: it is a marker on the floor, a projectile in the air, or in your stock. The stock is credited when it reaches your hand, not when it leaves the floor, so stopping the call never loses what is already airborne — it still lands. Walking over a shaft collects it directly and spends the call's remainder, ending the call with no cooldown when nothing is left: the steps were the price. Changing floors keeps airborne shafts — they go into the stock rather than being dropped on the floor you walk off.

While the call runs your left hand comes up to meet them — the shield if one is worn, the bare hand if not. That raised hand is the whole animation. The HUD shows all three numbers at once (`Belt 3/6 · 2 out`, and `Calling them back · R to stop` while it runs), because showing only the stock is how the call used to promise shafts it never delivered.

The belt wears from both ends — once when a throw lands and again when that shaft is called home — so it has the shortest durability pool in the game (90 against a weapon's 140), and "these are getting blunt" is an honest reason to go back to town.

A landed shaft is a `Pickup`, never a resting `Projectile`: `updateProjectiles` deletes anything whose speed reaches zero on the same tick, and `changeFloor` discards the whole projectile array outright, so the conversion happens synchronously in the branch that stops the shaft.

---

## 9a. Sigils

*Files: `src/data/spells.ts`, `src/systems/spells.ts`, `src/world/world.ts` — `castSigil`; `src/world/sigils.ts` — `resolveSigil`, `refundSigil`*

Five sigils exist and **you carry exactly one**, chosen in Bleakmere before you descend. That single constraint is the whole design: you can never hold both the escape and the control, so a fight is played with the tool you guessed at upstairs.

**There is no mana bar.** A mana bar makes the cost fungible — you top it up in town and the spell is free in the moment it matters. Instead each sigil has its own long cooldown and the cast is paid in **stamina**, out of the same bar that swings and blocks.

| Sigil | Cast | Stamina | Cooldown | What it does |
|---|---|---|---|---|
| Wardcry | 0.35s | 30 | 70s | Shoves the enemy you face back one tile and leaves it reeling: `recover` for 1.2s, attack cooldown +1.4s, guard dropped. Against a wall it takes 10% of its max health as blunt instead, capped at 25. A boss only eats the 0.5s attack delay. **It shouts** — every enemy within 8 tiles is alerted to your position, through walls |
| Snuff | 0.5s | 25 | 90s | Every enemy within 12 tiles that is not already mid-wind-up loses your trail and drops out of `chase`. Then you are in the dark for 8s, and unseeable for the first 3 |
| Sounding | 0.8s | 20 | 45s | Reveals every tile within 6, finds the traps in it, and calls the bearing of any secret door in range |
| Threshold | 0.5s | 25 | 80s | Consecrates the tile you stand on for 8s: the parry window is **doubled** (0.44s) and the parry cooldown drops to 0.45s. Step off it and it is gone |
| Temper | 1.2s | 15 | 90s | Mends the most worn thing you are wearing by 25% of its maximum durability |

**Wardcry grants no vulnerability.** A parry pays a second of doubled damage; the push pays nothing. That is what makes the spell strictly worse than a parry whenever a parry is available, which is the safety property that keeps it from replacing the guard. The push costing you the floor's attention is the second half of the same bargain.

### Reading a sigil

The dial sits above the quick slots: the attuned sigil's icon, a wedge of darkness that burns off as the cooldown recovers, the seconds left in the middle, and a bar underneath while a cast runs. Full colour and a slow pulse means ready.

Casting holds the stone up in the middle of your view, rising as it charges (`vm_sigil`, then `vm_sigil_lit` in the back half), and landing washes the screen in the sigil's own colour with a shake, a float and a struck bell. **Every refusal says why** — no sigil attuned, still cold, moving, mid-swing, out of breath. It used to refuse in silence for six different reasons, which was indistinguishable from being broken.

Threshold is the one effect with nowhere to draw itself: it consecrates the tile you are standing on, and at eye height your own tile is entirely below the view. So it shows as a warm glow rising from the bottom of the screen, plus a **Consecrated ground** line in the status block that counts down.

**The cooldown runs at half speed while you are hunted** — any living enemy alerted within 8 tiles — so it recovers on the walk between fights and barely moves during one. Kills are the only thing that meaningfully shortens it mid-fight.

**A hit during the cast interrupts it** ("The sigil cast is broken by the blow.") and the cooldown does **not** start — the stamina is spent, the effect is not, and you may try again immediately.

### Cooldown on kill

Every kill takes time off the sigil, through `killEnemy`, so the sigil is a reward for fighting rather than a timer you wait out.

```
refund   = (2 + 8 × min(1, enemy.hp / 140)) × (1 + 0.25 × Warden's Vigil + Focus%/100)
applied  = min(refund, base cooldown × 0.20)
```

**20% of base cooldown is a hard per-kill cap**, so no build at any investment resets a sigil in fewer than five kills. Without the cap the maxed build resets Wardcry on three Hollow Knights and the throne room becomes a charge farm. A King-raised corpse pays once, not twice — `killEnemy` returns early on `e.risen`.

**Spell Focus %** is the item side of the same knob: it rolls as an affix and can be forged in, and it adds to the same multiplier as Warden's Vigil before the cap applies.

### Getting them

Sigil stones drop only where nothing else can carry them:

| Source | Chance |
|---|---|
| The Ashen King | Guaranteed, while any remain undiscovered |
| Vault and secret chests | 22% |
| Ordinary chests and chest mimics | 3%, scaled in from depth 1 to depth 5 |

The roll never offers a sigil you already know or are already carrying anywhere — stash, loadout, backpack or lying in a pickup on any floor of the current delve — so a run can never hand you a duplicate. It uses its own hashed stream (`sigil:<seed>:<depth>:<stream>`), so adding it did not reshuffle any floor that already existed.

A stone is **inscribed at the forge**, on its *Sigils* bench, which consumes it permanently into `state.spells`; you **attune** from the same bench. The forge's right-hand column is three tabs — Recipes, Repairs, Sigils — each badged when it wants attention, because stacking them put the recipe list a screen and a half down. Attunement cannot change mid-delve unless a town portal is open — the same rule that governs restocking.

### Delve Oaths

*Files: `src/data/oaths.ts`, `src/systems/oaths.ts`, the hooks in `src/world/`, the Oath Stone in the Descend panel (`src/ui/town.ts`)*

Pressing **Descend** for a new delve opens a *Before you go down* panel. Its **Oath Stone** offers **today's oaths**: **two hard and three medium**, drawn from the pool by the playthrough and the day (`oathsForDay`), so the offer turns with the days. **Swear as many as you dare**, or none; each takes hold when you descend (`run.oaths`) and is kept or broken on its own. **Not yet** (or Esc, or a click outside) closes the panel. Returning through a town portal or resuming an open delve skips it.

**Keep an oath and come home alive** (by the stairs or the King's portal; a town-portal trip doesn't end the delve) and it pays: a **medium** oath one lesson, a **hard** oath **two**. A lesson is an inscription or a **battle spell** you don't know (§9b; offered as `spell:<id>`, learned straight into the spellbook; a tome waiting in the stash counts as known). **Keep every oath you swore, having sworn at least two, and learn one more.** The lessons are chosen in town from a list at least one longer than the picks, drawn from the run's seed so a reload can't reroll them; the reward pane stays until every pick is used. With every inscription and spell already known, oaths pay renown instead: 10 per medium, 20 per hard, and 10 for the bonus. A broken or unkept oath loses only its own reward (and the bonus). No new oath can be sworn while a reward is unchosen.

| Oath | Tier | Rule | Objective |
|---|---|---|---|
| Blood Price | **hard** | Start cursed with **Frailty** (−20% max health); a Font of Mending won't lift it this delve and a Hollow Idol can't replace it | come home with **250 gold found** |
| Dry Throat | **hard** | The flask starts **empty**; fonts and dregs can still refill it | reach **depth 4**, then come home |
| Duelist | **hard** | Blocking absorbs **nothing**; a parry still works | **20 kills** (raised corpses don't count), then come home |
| Kingsbane | **hard** | Monsters hit **15%** harder | kill **the Ashen King**, then come home |
| Unbroken | medium | Everything you wear wears **×2** | reach **depth 4** with nothing worn breaking (kept on arrival), then come home |
| Hunter | medium | Monsters see you **2** tiles further; a **marked** elite on each of depths 2, 3, 4 (one of the three toughest monsters 8+ steps from the stairs, placed on first generation; a marked thief never gets clean away) | kill all **3**, then come home |
| Silence | medium | Monsters see you **2** tiles less, but every noise carries **×2** (stacking with the Burrows) | reach **depth 3** and come home without springing an **alarm ward** or casting **Wardcry** |
| Pilgrim | medium | A Hollow Idol curses **65%** of the time instead of 35% | pray at **3** shrines (a refused prayer doesn't count), then come home |

The HUD shows each oath and its progress; the results screen says which were kept and what they pay. Saves from before stacking are migrated (revision 29): a single sworn oath, a delve's single oath and a waiting reward all become lists.

### Ashen Seals

*Files: `src/data/seals.ts`, `src/systems/seals.ts`, `startRun` / `endRun` in `src/systems/run.ts`, the world's `diff` and `lootFind`*

Once the Ashen King has fallen to this playthrough (read from the bestiary's kill count, so it applies to heroes who beat him before Seals existed), the Descend panel also shows the **Ashen Seals**: stackable, stated complications for a delve. Set Seals stay set between delves until you break them. They're snapshotted into `run.seals` when the delve starts, and they only apply once unlocked.

| Seal | Effect |
|---|---|
| Seal of Teeth | monster damage ×1.2 (the delve's `enemyDamage`) |
| Seal of Multitudes | ×1.3 monsters on every floor generated this delve |
| Seal of Champions | +15 points of elite chance on every floor, from depth 1 |
| Seal of the Dry Well | the flask starts the delve 2 charges short, never below 1 |
| Seal of the Lightless | light radius −3 units (never below 2.5) |

**Each Seal** pays **+25% renown** for the delve and **+15 loot find** on every roll. Killing the King under more Seals than ever before sets `lifetime.bestSeals`, shown in the panel and on the results screen. The HUD shows *Sealed ×N*.

### Build properties

*Files: `src/data/properties.ts`, `src/systems/properties.ts`, `applyProperty` in `src/systems/player.ts`, the hooks in `src/world/`, the Inscribe bench in `src/ui/town.ts`*

A property is an effect that changes how a combat verb plays. Properties are **learned** (Delve Oaths pay them out) and kept for good in `state.properties`. At the forge's **Inscribe** bench you put a learned property onto a piece of gear, worn or stashed, for **150 gold** (`INSCRIBE_COST`). Each item holds one property, and inscribing again replaces it. Relics can't take one, and a property only counts on identified gear worn in a slot it was made for.

| Property | Gear | Effect |
|---|---|---|
| Riposte | weapon | After a parry, your next swing within **2s** costs no stamina and deals **×1.3** |
| Execution | weapon | Killing a monster that is reeling (`vuln`: parried or knocked out) refunds **×2** the usual sigil cooldown, within the usual 20% cap |
| Kindling | weapon | A blow with Fire damage on a monster below **50%** health also burns one adjacent monster for its fire share (× that monster's fire resistance) |
| Bulwark | shield | A block that soaks at least **10%** of your max health makes your next landed strike within **3s** deal **×1.5** |
| Retrieval | thrown belt | Called-back shafts hit each monster they pass through once, for **50%** of a throw, scored like one (`thrownView`: the belt's Attack, damage type, elements and leech). Until 2026-11-09 they were scored off your melee weapon instead |
| Last Flask | head, body, hands | While the flask has no charges, morsels and life leech heal **×1.5** |
| Countercharm | weapon, offhand | Each parry returns **1** charge to your conduit's pool, up to full. Nothing without a conduit |
| Requiem | hands | When a battle spell's hit kills, the charges it cost come back. A burn that finishes the job later doesn't count |

Riposte, Bulwark, the parry vulnerability and Marrow all multiply together. The tooltip shows the property in plain words, and its numbers on Shift or a tap.

## 9b. Conduits and battle spells

Added in save revision 30, additively: older saves learn Ember Bolt, load it, and learn the Wand recipe.

*Files: `src/data/conduit-spells.ts`, `src/systems/conduits.ts`, `spellView` in `src/systems/player.ts`, `src/world/world.ts` — `castSpell`; `src/world/spells.ts` — `castHitscan`, `spellLands`, `hexLands`, `updateHexed`, `updateConduit`, `refundConduit`; `src/world/hazards.ts` — `updateAfflictions`*

A **conduit** is an offhand that casts instead of guarding: the battlemage's trade. It is not a sigil — sigils stay one utility stone on a long cooldown. The one exception to "offhand" is the **Stave**, a two-handed weapon that is a conduit as well.

| Base | Material | Power (tier 1 / per tier) | Block | Charges | One back every | Spells loaded | From depth |
|---|---|---|---|---|---|---|---|
| Wand | wood | ×1.2 of its Attack: 10 / +3 → 12 / +3.6 | — (parry only) | 3 | 12s | 2 | 1 (starter recipe) |
| Rod | metal | 16 / +3.5, +2 Defense (+1/tier) | — (parry only) | 4 | 10s | 3 | 3 (blueprint, 160g) |
| Stave (2H weapon) | wood | 80% of its Attack: 26 / +6 Attack → 21 / +4.8 Power | 20% (two-hander) | 5 | 8s | 4 | 4 (blueprint, 220g) |

The Rod is the Wand's step up its gear line (`['wand', 'rod']`) and is better on every axis. **Power** is the conduit's Attack, read off it alone the way a belt's is: it never reaches your melee Attack, and your sword never reaches a spell. A conduit is not a shield — it does not wear, does not flare for the parry, and an offhand one absorbs nothing at all: Wand and Rod are **parry-only**, on a tighter **0.13s** window (×0.6 the usual 0.22s; Normal scales both the same way), and a mistimed guard meets the blow whole. Holding the guard with one only flicks it up for the parry — keeping it held raises nothing: tap to meet the swing and parry.

**The Stave** is a line of one (`['stave']`): a blunt two-hander (wind-up 0.32s, recovery 0.60s, 22 stamina, −4 Speed, the two-hander cleave, stagger 0.3) that is also the strongest conduit. Its Attack is a real melee Attack *and*, through `conduit.power` (0.8), its spell Power — the only base where one number feeds both. It pays a two-hander's price (no shield, 20% block) and swings lighter than the other three, since most of it is there to carry the stone. `PlayerDerived.conduitHand` says which hand holds the conduit; the cast lifts the Stave itself and lights its crown, where a Wand or Rod rises in the left hand.

**The spellbook.** Spells are learned for good into `state.spellbook`. Ember Bolt is known from the start; the rest come from **spell tomes**, rolled where sigil stones roll — every chest and mimic — on their own `tome:<seed>:<depth>:<stream>` stream, so adding them moved no chest's contents. A vault or secret chest rolls 18%; an ordinary one 0% on depth 1 rising to 5% at depth 5. Never a spell you know or are already carrying anywhere. A tome is read at the forge's **Spells** bench, which also **loads** spells (`state.loadedSpells`): load order is cast order, and a conduit reads as many from the top as it has slots. The loadout only changes in town or with a portal open, like sigil attunement.

**Casting.** V (touch: Cast; gamepad: tap D-pad Down) casts the **selected** spell; B (touch: ↻; gamepad: hold D-pad Down 0.4s) selects the next. A cast runs through the same wind-up and recovery as a throw, costs stamina from the bar you swing with and charges from the conduit's **shared pool**, and refuses with a reason when either is short. The pool lives on the run, not the item: it fills the first time a conduit is worn on a delve, and taking it off and on refills nothing.

| Spell | Element | Power × | Charges | Stamina | Wind-up / recovery | Speed / range | Rider |
|---|---|---|---|---|---|---|---|
| Ember Bolt | fire | 1.0 | 1 | 18 | 0.28 / 0.38 | 9 / 5 | **Burn**: 45% of the hit again, spread over 3s (stacks onto a burn already running) |
| Rime Lance | frost | 0.8 | 1 | 16 | 0.26 / 0.36 | 11 / 5 | **Chill** 4s: every wind-up runs ×1.5. A wind-up begun chilled finishes chilled. The Ashen King does not slow |
| Smite | holy | 0.9 | 1 | 18 | 0.32 / 0.38 | hitscan / 5 | A streak of light down onto the target. Not turned by a raised shield (it comes from above). ×2 on the undead through their own holy resistance (×1.5–2), not a second rule. What it kills is **sanctified**: no Gravecaller or Ossuary stir raises it |
| Hex | shadow | — | **2** | 22 | 0.38 / 0.44 | hitscan / 5 | No damage. **A penguin for 15s** (`HEX_SECONDS`): see below |

**Hitscan** (Smite, Hex): no bolt. At the release the spell lands on the first monster down your line within range; a wall or the King's threshold stops the line. A miss shows the spell's mark, smaller, at the end of the line. The marks (`World.spellFx`: Smite's streak, Hex's violet puff) are never saved.

**Hex.** The monster becomes a penguin (`ViewMods.hexed`): same health, resistances, undeath and name, but no shield, no projectile, no float, and a step of 0.7s. Whatever it was doing stops — a wind-up, a flurry, a feint, a Gravecaller's chant, a mimic's grip on you — and until the hex runs out it only waddles: about one random step every 0.8s, never an attack, a guard, a theft, a dive or a flight. **Damage does not break it.** Casting it again on a penguin resets the 15s. Elites are not spared. **The Ashen King and the floor lieutenants refuse it**, and a refusal hands the 2 charges back (the stamina is spent). It dies as itself: a kill drops the hex first, so its remains, its codex entry and any Gravecaller see the real creature. When the 15s run out it is itself again, alert, with a 0.8s pause before it may swing. No separate cooldown: 2 of a Wand's 3 charges is its price.

**How a spell is scored** (`spellView`): no physical Attack; the conduit's Power × the spell's multiplier is added to your matching elemental stat, and every other elemental stat is zeroed. So the whole hit is elemental, mitigated at half armour like any elemental damage, × the target's resistance to that element — fire gear makes an Ember Bolt hit harder and a Rime Lance not at all. Crits use the plain ×1.6 whatever is in your other hand; life leech applies; a parry opening doubles it. A raised monster shield takes a spell on the guard like a shaft.

**Regrow.** One charge grows back every *n* seconds while the conduit is worn. A kill adds `(1 + 4 × min(1, hp/140)) × (1 + 0.25 × Warden's Vigil + Focus%/100)` seconds of regrow, capped at a fifth of one charge's time — the sigil's rule.

**Weave**, the battlemage rule:

- A spell that lands **charges your weapon** with its element for **3s**: the next melee blow that lands carries +50% of the conduit's Power as that element, and spends it. A cleave's spill does not get a second helping.
- A melee blow that lands adds **1.5s** of regrow to the conduit.

So the loop is cast, close, strike, cast: standing back and casting runs the pool dry, and swinging without casting wastes the weave. After the Patch 101 cost pass the same harness has casting kits dying 21–38% against the shield's 25%, taking the same ~160–200 monster damage; casting now trades about 6 parries a delve for 15 casts.

**Payoffs.** Two build properties put charges back for doing something well (§9a, Build properties): **Countercharm** (weapon or offhand) returns a charge on every parry, and **Requiem** (hands) returns a spell's charges when its hit kills. **Dr. Mantis Toboggan's Rod** (relic, depth 4+) casts on credit, taking what the pool lacks in health (§7, relics). Kept Delve Oaths can teach the spells you don't know (§9a, Delve Oaths).

**Measured.** `npm run tables` prints every conduit casting every spell against the bestiary, beside the swing it shares a kit with (scored through the same `spellView`). At tier 3: a Wand's Ember Bolt (burn included) is 0.68× a Long Sword swing and its full pool 71 damage, under a belt of javelins (91); a Rod's is 0.98× and 136, about a belt of throwing axes (118); a Stave's 1.32× and 223. Smite is 0.57× a swing on the living and about 1× on the undead; Rime Lance is 0.38×, there for the chill. `npm run playtest:battlemage` plays the careful bot, which casts (`Policy.cast`), on the same 24 seeds in the depth-4 kit with the shield, a Rod never cast, a Rod cast, a Rod with both properties, a Wand and a Stave. On 2026-10-12 every one died 46–54% of the time against the shield's 50% (the idle Rod's 33% is within the ±10% this sample can resolve), taking the same ~200 monster damage; casting trades about 3 parries a delve for 20 casts. The bot casts at range only, Hexes elites and anything when two close in, and Smites the undead, so these are a floor on what a player gets from spells, not a ceiling.

## 9c. Rites

Added in save revision 31, additively: older saves know no rites, and no floor has heard one cast.

*Files: `src/data/rites.ts`, `src/systems/rite-draw.ts`, `beginRiteDraw` / `addRitePoint` / `endRiteDraw` in `src/world/world.ts`, `castMeteor` / `castGlacialTomb` / `castJudgement` / `castPenguining` in `src/world/spells.ts`, `placeRiteCarving` / `placeKingCarving` / `studyCarving` in `src/world/features.ts`*

A **rite** is a sigil you draw: a powerful room spell, cast by a deliberate drawing gesture. There are four, one per element:

| Rite | Mark | Effect | Sloppy trace | Botch |
|---|---|---|---|---|
| Rite of Meteor (fire) | V | Fire falls on every monster in the room | half the hit | fire on your own tile |
| Glacial Tomb (frost) | Z | Everything in the room is frozen for **5 s**, and anything else in sight within 8 tiles for **2.5 s** (`GLACIAL_TOMB_SIGHT_SECONDS`); the King is only chilled; penguins stay penguins; water under them freezes | half of each | half the hit, and you are frozen for 2 s |
| Rite of Judgement (holy) | triangle, apex up | A pillar of light on every monster in the room. Undead under **100 base health** (`JUDGEMENT_SPARE_HP`) **die outright and stay dead** (sanctified); the King, elites, lieutenants, the Hollow Knight and the Barrow Champion are struck at twice the living's damage instead. The living take holy fire at **2× conduit Power**, which no shield turns | the undead are only wounded, at twice the living's damage | the full hit, on you |
| The Great Penguining (shadow) | circle | Every monster in the room is a penguin for **15 s**, as Hex; the King and floor lieutenants refuse it, with no refund | 7.5 s | half the hit, and the conduit is drained to 0 |

**Meteor** (fire): fire falls on every monster in the room, scored like an Ember Bolt at **3× conduit Power** for a full trace, with the burn and the weave riding along. Every room target gets a falling star: it tracks the target for **0.45 seconds**, then lands its rolled hit, burn and stagger with a fire burst, floor flare, rumble and flash. Weak traces halve the hit. The visual mark lasts **1.4 seconds**, and an empty room still shows a fall onto stone without dealing damage. Pending falls are cleared on floor changes and respect the living throne boundary. Impacts call the common fire-on-tile reaction: oil ignites, oil barrels burst, spores catch and ice melts, even when a meteor falls on empty stone.

**Found, not given.** A **carving** (a standing slab, its rite's mark glowing in its element's colour) teaches one rite. Carvings are paced like the flask shards: the first floor at **depth 3 or deeper** owes a carving while you know no rite, **depth 5** while you know fewer than two, and your **King kill** while you know fewer than three (it rises 2–5 tiles from where he fell). Any other floor from depth 3 rolls a small chance — **2% / 3% / 4% / 5%** on depths 3 / 4 / 5 / 6. A promise stays owed until you study a rite, so a carving left unread comes back on a later delve. **At most one carving per delve** (`run.riteCarved`), never for a rite you know. Your first is always Meteor; after that the **Frozen Road** teaches Glacial Tomb on depths 3–4 while it is unknown, and otherwise the rite is drawn from those left. Floor carvings wait in the vault, else the secret room, else any normal room — placed after generation on their own `rite:` stream, so no floor moves underneath them. Study one where it stands (F, or the touch action button): the rite is learned for good and the mark goes dark. Nothing before depth 3, so the opening floors keep their tuning.

**Drawn, in slow motion.** Hold X (touch: tap Rite, drag, then Cast; gamepad: hold X, place the pen with the left stick if the mark does not start top-left, and draw with the right stick): a square tablet opens. **One tablet serves every rite you know**: you never pick one, the mark you draw is read against each of them and the best match is cast, graded on its own score. With more than one known, a legend under the title shows each mark, and as you draw the tablet names the rite your stroke reads as, shows its guide and burns in its colour (fire orange, frost blue, holy gold, shadow violet); with one, it shows that mark as before. A botch still names the closest mark, which decides how it backfires. The four marks were chosen to sit far apart for the matcher: each scores under 0.4 against the others; press and drag to draw one stroke, with Retry and Cancel available before casting. The trace previews full, half, or backlash strength. The fiery stroke ports claudemancy’s heat ramp, shimmer, ember halo and damped sparks to a pixel canvas. Successful casts resolve into a spinning ring that collapses into a burst; botches fade to ash. These effects run on real time without delaying the cast or consuming gameplay randomness. The world runs at 15% while the trace is open, and everything else waits for the release. Meteor’s mark is a simple impact V: down from one tip, up to the other, in one stroke and either way round. It is scored with claudemancy’s $P point-cloud matcher, including ±15° template tilts. Full power needs ≥0.65; ≥0.4 brings half power. Rounded corners and hand shake are forgiven, while taps, straight swipes and wrong shapes (upside down, sideways, a circle) still fail. With no rite ready, X interacts on the press as always; a trace can open mid-stride, and one still open when the run ends casts nothing. A clean trace lands the full rite, a shaky one half of it, and a botch brings the fire down on your own tile (20 + 2 per depth, leaving you on 1 health at worst — it humbles, never kills).

**Priced like the moment matters.** Finishing a trace costs **25 stamina and two conduit charges**, win or lose. There is **no floor limit**: repeat casts are allowed as charges recover, and unspent charges remain available for ordinary spells. The old `riteCastDepth` save field remains as history and is no longer a lock. A rite with no conduit, fewer than two charges, or insufficient stamina refuses with its reason. A trace opened into a menu, cancelled, or closed without drawing is dropped unpaid. Pointer hover never draws; beginning a new stroke replaces the previous attempt. Recognition resamples path length, so sparse pointer events and drawing speed do not change the result.

## The bestiary codex

*Files: `src/systems/bestiary.ts`, the Bestiary tab in `src/ui/town.ts`*

Every creature has a codex entry in three states:

| State | Shown |
|---|---|
| Unrecorded | A black silhouette and `???` |
| Met (killed at least once) | Silhouette, name, kill count, "notes needed" |
| Recorded (field notes read) | Full sprite, description, stats, **resistances**, and the animation bench |

**Field notes** drop from the creature they describe — `14%` a kill, guaranteed from the Ashen King — and only while that entry is unread, so the codex fills steadily and then stops costing drops. They are read where they lie: they never enter the pack, so a bad run cannot cost you the page and a full pack cannot block it.

The resistance row is the point. It is what tells you a Barrow Champion takes ×1.5 from blunt and shrugs off blades, which is the information the damage triangle is built around.

A recorded entry shows four tallies — **slain**, **deaths to it**, **best hit** landed on it and **worst taken** from it — alongside its own stats. All four accumulate from the first encounter whether or not the entry is read, so the numbers are already waiting the moment the notes are found. The same two extremes are kept lifetime-wide and shown in the Warden's Chronicle.

**The animation bench is a development tool and ships only in `vite dev`.** It hangs off `import.meta.env.DEV`, which Vite replaces at build time, so the whole block is dead-code eliminated from a production bundle — verified by grepping `dist` for its strings. It reproduces every state the dungeon renderer can put a creature in: both frames (played or held), the hurt, wind-up and death tints and the float hover, next to the sprite id, scale and swing timings, so a new sprite can be checked without hunting one down on a floor. It also carries an **Unlock / Relock** toggle for flipping an entry between the locked and recorded presentations. Its frame and tint controls stay disabled while an entry is unrecorded, so the locked view stays honest — a tint would otherwise paint the silhouette back in, and the attack frame's outline gives the shape away.

Stored as `state.bestiary`, added additively at save revision 12; an older save simply starts with an empty codex, and entries written before a field existed read as zero rather than breaking.

### Affixes

*File: `src/data/affixes.ts`* — value rolls between min and max plus `perLevel × item level`.

| Affix | Kind | Stat | Roll | Per level | Slots | From ilvl |
|---|---|---|---|---|---|---|
| Sharp | prefix | Attack | 1–3 | +0.5 | weapon, belt | 1 |
| Brutal | prefix | Attack | 4–7 | +0.9 | weapon, belt | 4 |
| Sturdy | prefix | Defense | 1–2 | +0.4 | armour | 1 |
| Bastioned | prefix | Defense | 3–5 | +0.7 | armour | 4 |
| Vital | prefix | Health | 4–8 | +1.5 | all | 1 |
| Tireless | prefix | Stamina | 6–12 | +1.5 | all | 1 |
| Lucky | prefix | Crit | 2–4 | +0.4 | all | 1 |
| Blazing | prefix | Fire | 2–4 | +0.8 | weapon, belt, jewellery | 3 |
| Rimed | prefix | Frost | 2–4 | +0.8 | weapon, belt, jewellery | 3 |
| Umbral | prefix | Shadow | 2–4 | +0.8 | weapon, belt, jewellery | 5 |
| Blessed | prefix | Holy | 2–4 | +0.8 | weapon, belt, jewellery | 2 |
| Graven | prefix | Spell Focus | 3–6 | +0.5 | head, ring, amulet | 4 |
| of the Bear | suffix | Health | 6–12 | +2 | all | 2 |
| of the Fox | suffix | Crit | 2–5 | +0.4 | all | 1 |
| of Swiftness | suffix | Speed | 4–8 | +0.6 | weapon, hands, jewellery | 1 |
| of the Leech | suffix | Leech | 2–4 | +0.3 | weapon, belt, jewellery | 3 |
| of Plunder | suffix | Find | 6–12 | +1.2 | all | 1 |
| of the Wall | suffix | Block | 5–10 | +0.6 | offhand | 1 |
| of Endurance | suffix | Stamina | 8–14 | +1.5 | all | 2 |
| of the Vigil | suffix | Spell Focus | 4–8 | +0.6 | head, ring, amulet | 3 |

At most 2 prefixes and 2 suffixes, never two affixes on the same stat.

**Thrown belts** roll only what a throw can use: Attack, an element and Life Leech. Until 2026-11-09 no affix named the belt slot, so every belt rolled none and an Epic javelin had a green one's stats. Belt affixes are drawn from a fork of the loot stream (`rng.fork('belt-affixes')`), so no other roll moved; save revision 32 fills in the affixes on belts found before then, seeded by each item's uid.

### Consumables

| Item | Effect | Rarity | Value | Stack |
|---|---|---|---|---|
| Healing Draught | Legacy save reference; unobtainable and refunded on migration | Common | 24 | 5 |
| Greater Healing | Legacy save reference; unobtainable and refunded on migration | Rare | 70 | 5 |
| Stamina Tonic | Legacy save reference; unobtainable and refunded on migration | Common | 16 | 5 |
| Scroll of Identify | Identify one item in the pack | Uncommon | 30 | 10 |
| Scroll of Recall | 5s channel, then a two-way town portal | Rare | 95 | 5 |
| Flash Scroll | A blinding flash at whatever faces you — see below | Rare | 210 | 5 |
| Backstep Scroll | Snaps you back to where you stood 2 seconds ago — see below | Rare | 160 | 5 |

### The flask, morsels and torn scrolls

Healing is a refillable flask and dungeon food, with two panic scrolls beside them. Potions are gone (see the legacy rows above).

- **Flask:** 3 charges, refilled to full at the start of every delve. **1** sips: a 0.5s commitment with the guard down — a blow mid-sip lands unblocked, and the heal still lands at the end. Pressed mid-step, the sip waits for the step to land (holding the next step, even with a walk key held) rather than dropping the input. Each sip restores 30% of max health. Refused at full health. All flask healing passes through `heal` (`src/world/vitals.ts`), so Eulogy Plate's half and the difficulty's `playerHealing` apply.
- **Charges:** +1 per Flask Shard, up to 6 (3 shards). Shards come from reaching depth 3, reaching depth 5, and the first Ashen King kill — each waits as a pickup where you earned it — then rarely (~4%) from vault and secret chests. A shard applies on pickup, never sits in the pack, and is stored on the playthrough, not the run.
- **Potency:** bought at the merchant that used to sell potions: 30% → 35% → 40% → 45% → 50% per sip for 250 / 700 / 1600 / 3200 gold.
- **Refills mid-delve:** a Font of Mending and a satisfied Hollow Idol mend 60% and add +1 charge (never above max). The Offering Stone never adds a charge.
- **Dregs:** healing wasted past full health fills a meter; at 50% of max health it empties into +1 charge if you are below max, otherwise it holds full. Resets each delve.
- **Infusions (draughts):** at the forge Flask bench, one stash material is consumed into the flask until replaced, and changes what a sip does. Strength follows the material's tier (1→5). Hide — *Thick*: +4/6/8/10/12 points of healing. Cloth — *Breath*: refills stamina, costs 10/8/6/4/2 points. Wood — *Quick*: the sip takes 0.40/0.35/0.30/0.25/0.20s instead of 0.5s, costs 10. Metal — *Iron*: the next blow within 12s is reduced by up to 10/15/20/27/35% of max health, costs 10. Bone — *Marrow*: the next landed strike within 6s deals x1.3/1.45/1.6/1.8/2 and staggers (not the King), costs 10. Fire, frost, holy and shadow-leech gems — *Kindled*: the weapon carries the gem's catalyst stat at twice the forge-rolled value for 8s, costs 10. Jade, Crystal, Moonstone, Emerald and Wardstone cannot be infused. Fight Milk is the legendary infusion: always on from delve entry (22/s → 37.4/s regen, −20 max stamina), costs 10. The HUD flask takes the draught's colour, and a bar across its top drains while an Iron, Marrow or Kindled effect waits. Only changeable in town.
- **Morsels:** Scrap (rat, bat, cutpurse, wisps) 10%, Cut (archers, shieldbearers, skeletons, spider) 12.5%, Heart (ghoul, Hollow Knight, Barrow Champion, Flame Wraith, mimic) 15% of max health. Per kill: `28% − 2.4% × (depth − 1)`, its own seed stream, untouched by loot find. Eaten with F where it lies (underfoot or faced): 1.2s chew, healing spread across it; a hit drops it with the uneaten remainder kept. Eating at full health is allowed and feeds dregs. Food never steals the one-button swing from a live fight, loses to doors and stairs, and loses to a loot pile on the same tile: [F] searches first, and the loot window has an **Eat** button, so a half-emptied pile never hides the food. Once the pile is gone [F] eats. Food shows on the automap, and rots 240s after dropping on the run clock. Rats and bats that reach a morsel first eat it over 1s (interruptible): the monster heals full and keeps +25% health and +15% attack, once each, slightly larger.
- **Flash and Backstep scrolls:** the two panic buttons, split out of Identify
and Recall because answering every wind-up for the price of an Identify would
make telegraphs decorative. Both are used like any consumable, both burn
whether they land or not, and both cancel a recall read, sip or chew in
progress. **Flash** (210g): needs the nearest living enemy within 3 tiles in
front of you, in sight, alerted and facing you — with no such target the light
still bursts, over nothing. Normal: blind 2s. Mid-wind-up: blind 3s, the swing
cancelled (*Caught it in the light!*). The Ashen King does not blink: no
blind, no cancelled wind-up, no lost trail, and the scroll still burns. Every flash washes the view white-hot for a beat. **Backstep**
(160g): returns you to the oldest tile of your last 2s still walkable and free,
at most 4 tiles back, keeping that facing; used while standing still, it burns
and comes to nothing. Works in the Ashen Throne. A blinded monster cannot start
an attack, drops its guard for the blind, stumbles one random step per ~0.6s
never toward you, and loses your trail when the blind ends if you are more than
2 tiles away.

---

## 10. Crafting

*Files: `src/systems/crafting.ts`, `src/data/recipes.ts`*

Every recipe has **material slots** — the first is the primary (it sets tier, colour and name), the rest are secondary, and most accept an optional **gem catalyst**.

- **Rarity** from the primary tier: tiers 1–2 → Common, 3 → Uncommon, 4 → Rare, 5 → Epic. A catalyst lifts it one step.
- **Item level** = `primary tier × 2 + catalyst tier`.
- **Affixes** are filled to match the item's rarity; a catalyst reserves one of those slots for its chosen affix (see the materials table).
- **Catalyst strength:** Tier 3 catalysts add +2 and Tier 4 catalysts add +5 to their guaranteed affix roll, making scarce gems meaningfully stronger than Jade and Crystal.
- **Quality** = `0.92–1.12 + 6% per Master Smith level`. Master Smith 3 adds an extra random affix, raising rarity when possible.
- **Recipe mastery:** the first blueprint unlocks a recipe at Rank 1. Advancing to Ranks 2, 3, 4, and 5 costs 2, 3, 4, and 5 duplicate blueprints respectively. Ranks 1–5 grant `0% / 8% / 16% / 26% / 40%` positive core stats and maximum durability.
- A craft records the recipe rank used to make it. Later mastery does not retroactively improve existing equipment, and old crafted gear without a recorded rank counts as Rank 1.
- Crafted items are always identified.

Blueprint rewards are one weighted draw over every depth-appropriate recipe. A recipe is weighted `0.4 ^ (position in its gear line)`, so a tier-1 blueprint is 2.5× scarcer than the line's entry piece and a tier-2 one 6.25× scarcer; an unknown recipe is worth **3×** its weight, and a Rank 5 one is worth nothing. Depth is the only gate — a recipe is never locked behind another recipe's mastery. Multiple blueprints rolled together avoid duplicates when alternatives exist. A capped recipe appears only when every eligible recipe is capped; extra copies can still be sold.

Known from the start: dagger, short sword, club, buckler, cap, jerkin, gloves, band. The rest come from blueprints found in the dungeon or bought (long sword 140, war axe 150, mining pick 115, mace 110, spear 120, kite shield 120, tower shield 200, helm 100, great helm 190, robe 80, hauberk 180, plate 320, gauntlets 110, pendant 130).

---

## 11. The market

*File: `src/systems/market.ts`*

Prices are per commodity and move once per day:

```
supply  ×= 0.55                       (your dumping decays)
fair     = value × eventMultiplier / (1 + supply × 0.05)
price   += 0.38 × (fair − price) + price × volatility × gauss()
volatility = 0.06 + 0.015 × rarity
clamped to [0.25 × value, 4 × value]
```

While an event is pulling a price towards its level, the day's noise can slow it but never turn it round: under a ×1.5 shortage a price below `fair` does not fall. Once it reaches the event's level it wanders as usual.

- **Spread:** you buy at `price × (1 + impact) × 1.15`, sell at `price × 0.8`. Silver Tongue moves both by 4% per level. **Impact** is how far one unit moves the price, up when you buy and down when you sell: `1.2% × (1 + rarity)`, so 1.2% for a Common and 6% for a Legendary. You pay the price as it stands *after* your unit leaves the shelf, so buying a thing and selling it straight back always loses money (`promises.test.ts`).
- **Slippage:** every unit you sell drops the price by `1.2% × (1 + rarity)`, and buying pushes it up the same way. Dumping 20 silver visibly tanks silver.
- **Stock:** the merchant holds 40 common / 14 uncommon / 5 rare / 2 epic units once that material's tier and rarity have been reached in the delve, restocking 30–70% per day. Legendary materials are never stocked. An event scales that target by `1 / mult²`: an Iron Shortage (×1.5) leaves 18 of 40, and the shelf is cut down to it the day the shortage begins; a Silver Glut (×0.55) lets the shelf grow to 46 of 14.
- **Gear prices** use a separate daily sentiment per category (weapons, armour, jewellery). You sell gear for `value × sentiment × 0.5` (0.6 for other kinds) and buy at `value × sentiment × 1.35`.
- **Wares:** 6 rolled items (60% Common, 30% Uncommon, 9% Rare, 1% Epic before depth gates) plus 2 depth-appropriate blueprints, refreshed daily.
- **History:** 30 days, shown as sparklines with Market Insider L1; L2 reveals tomorrow's event.
- **Trend arrow:** the change over the last 5 days, or, while an event moves that commodity, over the days since the newest such event began (`commodityTrend`), so the arrow beside an Iron Shortage shows what the shortage is doing rather than what iron did the week before.

### Events

One or two run at a time, announced the day before as a rumour.

| Event | Effect | Days |
|---|---|---|
| Iron Shortage | all metals ×1.5 | 3–5 |
| Silver Glut | silver ×0.55, chalices ×0.7 | 3–4 |
| Collectors' Fair | valuables ×1.8 | 2–3 |
| War Drums | weapons ×1.45, armour ×1.3, iron ×1.25, leather ×1.3 | 3–5 |
| Harsh Winter | hides and cloth ×1.5 | 3–5 |
| Royal Wedding | gems ×1.6, gold ×1.5, jewellery ×1.5 | 2–4 |
| Temple Crusade | silver ×1.7, chalices ×1.6, bone idols ×0.5 | 3–4 |
| Adventurers Returned | weapons/armour ×0.7, jewellery ×0.75, valuables ×0.8 | 2–3 |
| Rat Plague | rat hide ×0.4, bone ×0.6 | 2–4 |
| Dragon Sighting | dragon scale ×2, wyrm leather ×1.5, flame shard ×1.4 | 3–5 |
| Arcane Study | tomes ×1.8, crystal ×1.6, moonstone ×1.4 | 3–4 |
| The Great Forge Burns | all wood ×1.7 | 2–4 |

---

## 12. Contracts

*File: `src/systems/contracts.ts`* — a board of 5, at most 3 accepted at once, 3–6 days to run (delve 4–7).

A contract you accepted and have already met **does not age**: it waits on the board ("waiting for you") until you turn it in. The day turns as a delve ends, which is exactly when slay and delve contracts get met, so until 2026-12-19 one on its last day expired before you reached the guild. Deliver and gear contracts count as met when the stash holds the goods at the moment the day turns.

| Kind | Ask | Reward |
|---|---|---|
| Deliver | N of one kind of material (metal, wood, hide, cloth, bone, gems, valuables) at a minimum colour, within your depth range | `(value × qty × 1.5–2.1) × 1.5^steps` gold, `1 + ⌊tier/2⌋ + steps` renown, for the material you choose |
| Gear | An item of a slot at a minimum rarity | `(60 + 90 × rarity² + 20 × depth) × 1.5^steps × quality` gold, `1 + rarity + steps` renown, for the item you choose |
| Slay | 3–7 of a monster (only counts once accepted) | `(hp × 0.9 + 8) × count` gold, 2 renown |
| Delve | Reach a depth (only counts once accepted) | `80 × depth` gold, `3 + depth` renown |

**Deliveries pay for the colour you hand in** (`deliverPay`): a delivery names a kind of material and a colour ("Deliver 3 Uncommon or better metal"), priced off the material it was rolled from. Any material of that kind at that colour or better counts, as long as you hold the whole amount of one of them; at the guild you choose which. `steps` is colours above the ask. A material a colour up is worth about three times as much, so one colour above pays about what the market would and two pay less: the guild is for the colour it asked for, or one better. Selling spare materials keeps back what an accepted delivery would take by default (`reservedFor`): the cheapest qualifying material you hold enough of, else the one you hold most of. Deliveries posted before 2026-12-19 name one exact material and still pay as written.

**Gear contracts pay for what you hand in** (`gearPay`, `RARITY_STEP_PAY`): `steps` is how many colours the item sits above the asked rarity, and `quality` is its roll (about 0.85–1.2). At the guild you choose which matching stash piece to hand in, and each shows its pay, the colours above the ask and its quality, best first; inscribed, crafted and relic pieces are listed but need a second tap. ×1.5 a step is set so that an item two colours above the ask pays about its market sale price (median sale prices, `itemValue × 0.5`: Uncommon 83g / Rare 167g at depth 3, Rare 270g / Epic 509g at depth 5), so handing in a better piece pays well without making the guild the best shop for great ones. Until 2026-12-19 a gear contract paid the posted reward whatever you handed in, and took the cheapest matching piece without asking.

---

## 13. Renown and upgrades

*File: `src/systems/meta.ts`*

**Renown earned:** coming home gives **4 / 8 / 13 / 20 / 33** for a deepest floor of 2 / 3 / 4 / 5 / 6 (`EXTRACT_RENOWN`), plus 25 for killing the boss — **unless you never went below depth 1, which pays nothing and does not turn the day either** (see section 1). Dying gives `depth − 1`. Each floor down pays about 1.6× the one above because it takes longer to reach and kills more often; a flat `2 + 2 × depth` paid *less per hour* the deeper you went, so farming floor 2 was the fastest way to buy upgrades. `npm run renown` prices runs aimed at each depth under the shipping table.

| Upgrade | Effect per level | Costs |
|---|---|---|
| Pack Mule | +2 backpack slots | 3, 6, 11 |
| Toughness | +12 max health | 3, 6, 10, 15, 22 |
| Second Wind | +15 max stamina | 3, 7, 12 |
| Soul Pouch | Keep your 3 most valuable backpack slots and 20% of carried gold on death | 5, 10, 16 |
| Silver Tongue | Merchants pay 4% more, charge 4% less | 4, 8, 13, 20 |
| Market Insider | L1 price history; L2 tomorrow's event | 5, 12 |
| Master Smith | +6% crafted quality; L3 an extra affix | 4, 9, 15 |
| Appraiser's Eye | L1 identify 40% cheaper; L2 Rare and lower drop identified | 5, 12 |
| Treasure Sense | +20% loot find | 6, 13, 22 |
| Lantern Wick | +1 unit of light radius (½ a tile). L1 also spots traps 3 tiles ahead instead of 2 | 3, 7, 12 |
| Warden's Vigil | +25% off your sigil's cooldown per kill, capped at a fifth of it | 6, 12, 20 |

The whole tree costs **337 renown**. The design aim was 30 to 40 delves for a competent player, against 8 to 14 before the balance pass; that figure was reasoned, never measured. `npm run playtest:career` now measures the long game: eight fresh Hard characters, 40 delves each, the careful bot aiming one floor past its best, and a scripted townsperson between delves (turn in contracts, identify when it pays, wear the best, sell the rest, repair, temper the flask, buy better gear, train the cheapest upgrade; it never crafts, buys consumables or swears an oath). On 2026-10-17:

| Delves | Died | Deepest | Renown per delve | Income per delve (banked + sold + contracts) | Repairs per delve | Tree bought |
|---|---|---|---|---|---|---|
| 1–5 | 65% | 1.75 | 2.1 | 151g | 25g | 9 |
| 16–20 | 68% | 2.05 | 2.9 | 331g | 59g | 42 |
| 36–40 | 57% | 2.63 | 4.0 | 489g | 334g | 111 |

So this bot, which dies on most delves, earns about 3 renown a delve and would need over a hundred delves for the whole tree; no career killed the King. A person who survives more delves earns more, but the bot is the only measurement there is, and it says the shallow game pays little renown. Two other things it shows: repairs grow with the kit until they take about two-thirds of income late on, and contracts pay 10–30g a delve. On 2026-12-19, with gear contracts paying for colour and quality and the townsperson identifying any piece that would meet one before handing in, contracts paid 7–78g a delve across the 5-delve bands (before: 17–73g, the same within the bench's noise). The bot met only 16 gear contracts in 320 delves, 0.19 colours above the ask on average, because it finds few pieces of the asked slot and colour: so the rework barely moves this bot's income, and what it is worth to a player depends on what they choose to hand in. With deliveries asking for a kind of material at a colour as well (same day): contracts paid 21–96g a delve; the bot handed in 38 deliveries (0.24 colours above the ask) and 4 gear contracts in 320 delves. Gear contracts met swing from 4 to 16 between runs because the board is reseeded at random each day, so read single runs loosely. The day's market and contracts are seeded from `randomSeed()` in `endRun`, so careers do not replay exactly between runs of the bench; read differences under about 15% as noise.

On 2026-12-22, with the weapon's durability pool at 140 instead of 110 (and the Mace quicker), against the same bench run on the build before it:

| Delves | Died | Deepest | Renown per delve | Repairs per delve |
|---|---|---|---|---|
| 1–5 | 57% → 60% | 2.15 → 2.05 | 3.4 → 3.2 | 39g → 34g |
| 16–20 | 53% → 50% | 2.77 → 2.67 | 5.6 → 5.7 | 446g → 324g |
| 36–40 | 48% → 50% | 3.10 → 3.33 | 9.7 → 10.8 | 981g → 822g |

So it eases the repair bill and leaves the pace of the game where it was. Weapon wear is the strongest knob in the whole career: halving the points a blow costs, tried the same day, took deaths at delves 36–40 to 20% and gold held there from about 900g to 4,700g.

What did change is the tree's internal shape, because the dungeon moved under it. `scripts/upgrades.bench.ts` runs the same seeds with each upgrade maxed and alone, against no upgrades at all:

| | before | after | why |
|---|---|---|---|
| Pack Mule | 4, 8, 14 | 3, 6, 11 | Measured at **exactly zero** on depth, survival and haul: with a 16-slot pack and the new loot rates it never filled. Its job came back when the base pack dropped to 12, and the price came down to match an upgrade that is now situational rather than universal. |
| Treasure Sense | +12%, 5/10/16 | +20%, 6/13/22 | +36% find on drop rates that had themselves been halved measured as close to nothing — and what it *did* add was almost entirely Common, because the Common band's flat weight of 100 anchored the roll. Find now divides that weight as well as multiplying the good bands, so it moves quality and not just quantity: at +60 it is +22% gear pieces and **+85% more Uncommons**. Dearer accordingly. |

Five upgrades were **not** repriced, because the harness cannot see them and a number it cannot see is not evidence. Silver Tongue, Market Insider, Master Smith and Appraiser's Eye are entirely town-side, and the scripted bot never visits town. Second Wind measures at zero as well, but only because a slow weapon's stamina regeneration roughly matches its cost per swing — it binds for fast weapons, which the bot does not carry.

---

## 14. Carrying, dying, extracting

*Files: `src/state/inventory.ts`, `src/systems/run.ts`*

- **Backpack:** 16 slots (+2 per Pack Mule). Materials stack 20 per slot, consumables 5–10, gear 1. It was 16, sized against a dungeon that handed you forty items a floor; with loot cut by about sixty percent a deep delve peaks around nineteen slots, so 16 never filled and Pack Mule was worth measurably nothing. It went to 12, then back to 16 once more material families, more monsters and larger floors made 12 tight from the first floor. Pack Mule was +4 a level until 2026-10-17, which gave a depth-6 kit with three levels 28 slots against a peak of about 20, so the pack filled in 8% of those delves; at +2 (22 slots) it fills in 42%, and a depth-4 delve with one level still fills in only 8%. Materials are four slots in five at the peak. A pack packed in town under the old size sends what no longer fits back to the stash.
- **Packing before a delve:** the *Stash & Gear* tab has a **Pack** panel beside the stash. Anything you put in it goes down with you as your backpack. Clicking a stash item moves it into the pack; gear equips instead unless you flip the **Equip / Pack** switch. **Take scrolls** fills the pack with every carryable consumable that fits. When a run is already open (you came home through a town portal) the panel is your actual backpack, so you can stash your haul and restock before going back.
- Anything packed that no longer fits when you descend goes back to the stash rather than vanishing.
- **Stash:** unlimited, in town, and materials merge into single stacks.
- **Extracting** banks the whole backpack and the gold you carried.
- **Dying** loses the backpack and your carried gold. Soul Pouch saves your `3 × level` **most valuable** backpack stacks (value × quantity; ties go to whichever you picked up first) and `20% × level` of the gold. **Equipped gear is always kept.** On **Normal** a death keeps the whole backpack and costs only **10%** of the carried gold, and that tenth is what the Shade holds (see [Difficulty](#14a-difficulty)).
- Coins and keys are picked up automatically; everything else goes through the loot window and needs space.

---

### The corpse run

*Files: `src/systems/grave.ts`, `endRun` in `src/systems/run.ts`, the Shade hooks in `src/world/`*

When you die, what you lost (the backpack beyond any Soul Pouch slots, and the carried coin beyond its share) goes into a **grave** on the depth where you fell (`state.grave`). The next delve that reaches that depth finds **Your Shade** there, at least **10** steps from the arrival stair and never in the throne room. Its stats: 60 health, 12 attack, 6 defense, holy ×1.5, shadow ×0.5, scaled by depth like any monster, then kept to **65%** of that power on floor 1 and **80%** on floor 2 (`SHADE_SHALLOW`; about 39 health on floor 1). A new player's Shade used to be twice as tough as anything else on floor 1 and out-traded the hero who had just died to reach it; from floor 3 down it is the full menace. It strikes with the **damage type of the weapon you fell holding**, is drawn as a pale, cold version of the knight's frame, and glows blue. **Kill it and the whole pack drops where it stood**, coin included. Only one grave exists at a time: **die again before reclaiming it and it is replaced**, and the old pack is gone for good. Coming home without reclaiming it leaves it where it is. The Shade is placed once per delve (`run.shadePlaced`), and never on **Hardcore**, where a death ends the save. The town news and the results screen say where it waits.

**The Ferryman.** While a grave holds items and no delve is open, he waits in Bleakmere and shows what is in it. He asks **50% + 5% per depth** of the pack's worth (at least 25g; `FERRY_*` in `src/systems/grave.ts`). Pay, and the pack goes to your stash and the Shade is gone. The coin that lay with the pack is his. A Normal death leaves only coin, so he does not come, and Hardcore has no graves.

## 14a. Difficulty

*File: `src/data/difficulty.ts`, the only place these numbers live*

A save picks **Normal**, **Hard** or **Hardcore** when it starts. Normal and Hard can be switched between delves; Hardcore is fixed for good. The delve reads the difficulty it started with (`run.difficulty`), so switching can never soften a fight in progress. **Hard is the game as designed, and every knob on it does nothing** except the cap on attackers at once, which both difficulties share. Hardcore is Hard, knob for knob, with one life.

Normal is for someone who wants the dungeon, the loot and the town without the reflex test, so it softens time and punishment as well as numbers:

| Knob | Normal | What it touches |
|---|---|---|
| Monster health / damage / armour | ×0.75 / ×0.65 / ×0.8 | `createEnemy`, every monster blow, `defensePower` |
| Monster count / traps / trap damage | ×0.8 / ×0.6 / ×0.5 | floor generation, sprung traps |
| **Monster tempo** | ×1.3 slower | wind-up, recovery, the gap before the next swing, combo beat, steps, a Gravecaller's chant. The monsters' clock runs slower, so every tell keeps its shape and just lasts longer |
| **Parry window** | ×1.6 (0.22s → 0.35s) | `parries()` |
| **Gentle moves** | on | no feints; a combo stops after its first follow-up |
| **Attackers at once** | 2 (Hard too) | a third monster in reach holds off for a beat instead of winding up. The King never waits. Hard has the same cap: one guard faces one blow, and a third from the flank made a crowd a death sentence. Only **1** of them may be out of your view: see [Blows you cannot see](#blows-you-cannot-see) |
| **Block** | +15 points, stamina ×0.7 | added before the 90% shield cap |
| Your health / healing / stamina regen | ×1.3 / ×1.35 / ×1.25 | |
| **Resting** | mends to 50% | after 5s unhurt with nothing hunting you, 2% of max health a second, never above half. Lands whole points of health. Eulogy Plate halves it; `playerHealing` does not apply, since this rate is Normal's own |
| Flask | +1 charge | every delve |
| Parry grace | ×5/3 (0.75s → 1.25s) | |
| Throne | the fog lets you back out; his later phases keep the first phase's wind-up, recovery and moves, never raise a shield and never fling pitch (the dark, the Shadow Step, the sprites and the lines stay) | you still cannot strike or be struck across the threshold |
| Mimic bite | ×0.5, and never kills | on top of the damage multiplier; at worst it leaves you on 1 health |
| Elites / lieutenants | ×0.5 / ×0.6 chance | Seals still add on top |
| **The Tallyman** | never comes | `tallyman`; on Hard he comes after 8 minutes on a floor from depth 3 to 5 |
| **Gear wear** | none | nothing loses durability; every piece is mended whole as a delve starts and when you switch to Normal; the forge has no Repairs bench; tooltips hide condition; a blow on a chest spills coin instead of denting gear; the Sigil of Temper stops dropping and the Unbroken oath is not offered |
| Gold / find / gear odds | ×1.2 / +25 / ×1.25 | |
| **Death** | keep the pack, lose 10% of carried gold | the Shade holds the tenth |

`npm run playtest:normal` plays the same seeds on both difficulties with a bot that barely parries, for the before-and-after on any change here.

---

## 15. Saving

*Files: `src/state/persistence.ts`, `src/state/migrations.ts`* — one JSON blob in `localStorage` under `looting-simulator-save-v2`, written on every town action, on floor changes, every 15 seconds in a run, when the app goes to the background, and on close. A run in progress is saved too, so you can resume it. Loading strips affixes that no longer exist and blessings that were removed, so old saves survive rule changes.

### Changing the schema without eating someone's save

Two numbers, and they are not interchangeable:

| Number | Where | Meaning |
|---|---|---|
| `SAVE_VERSION` | `game-state.ts` | The format *family*. A save whose version doesn't match is **refused and the player starts over.** Only move it for a change that genuinely cannot be read. |
| `SAVE_REVISION` | `migrations.ts` | Additive schema steps inside a family. Mismatches are migrated forward, never discarded. |

**Adding a field — a new stat on an item, a new array on a floor, a new upgrade — is additive.** Make it optional in the type, add a step to `MIGRATIONS` that backfills it, bump `SAVE_REVISION`, and leave `SAVE_VERSION` alone. `MIGRATIONS[i]` takes a save at revision `i` to `i + 1`; saves written before revisions existed have no `revision` and run through every step. Steps must be idempotent, must tolerate a half-built state, and must not throw — someone is mid-run.

A save written by a *newer* build than the one loading it is left as it is rather than migrated backwards.

`src/__tests__/persistence.test.ts` runs a real save captured from the build of 2026-09-12 through the loader on every test run. If a schema change breaks that fixture, it would have broken a player's save; fix the migration, don't update the fixture.

---

## 16. Presentation

- **Renderer** (`src/render/`): Three.js at 240p with vertex snapping, affine texture warping, per-pixel torch lighting, distance fog and a 15-bit dither pass, upscaled with nearest sampling. You carry a whiter light than the wall torches so colours read true up close: **9.5 units of radius**, +1 per Lantern Wick level, +4 for Bergholt's Bright Error, against fog that runs from 4 to 18 — so even a full lantern leaves the corridor fading to black well before the end. Sprites are billboards; the weapon is drawn in screen space.
- **Art** (`src/art/`): every texture, sprite and icon is a palette-indexed character grid. Characters `1`–`4` are a ramp recoloured per material; colours ending in alpha `fa` glow in the dark. PNGs listed in `public/art/manifest.json` override the built-in art.
- **Audio** (`src/audio/sfx.ts`): all synthesised at runtime — no audio files. Effects are panned by direction and quietened by distance; each biome has its own drone. Everything suspends when the app is in the background.

---

## 17. Where to change things

| Want to change | File |
|---|---|
| Monster stats, drops, depth ranges | `src/data/enemies.ts` |
| How monsters scale with the floor | `src/systems/dungeon.ts` (`depthPower`, `attackPower`, `defensePower`) |
| Relics: names, effects, flavour, depths | `src/data/uniques.ts` |
| Delve-long draught effects | `TONICS` in `src/world/world.ts` |
| Materials, tiers, values, catalysts | `src/data/materials.ts` |
| Weapon/armour bases and swing timings | `src/data/items.ts` |
| Affix pool and roll sizes | `src/data/affixes.ts` |
| Recipes and blueprint prices | `src/data/recipes.ts` |
| Durability pools, wear and repair cost | `src/systems/items.ts` |
| Biomes, depth count | `src/data/biomes.ts` |
| Damage formulas, difficulty multiplier | `src/systems/combat.ts` |
| Parry window, stun and reflect | `src/world/world.ts` (`PARRY_*`) |
| Sigil effects, cast times and cooldowns | `src/data/spells.ts`, `src/world/world.ts` (`resolveSigil`) |
| Cooldown-on-kill refund and its cap | `src/world/world.ts` (`refundSigil`) |
| Conduits, battle spells, burn, chill, hex and weave | `src/data/conduit-spells.ts`, `src/data/items.ts` (`conduit`), `src/data/enemies.ts` (`enemyView` hexed), `src/world/world.ts` (`castSpell`, `castHitscan`, `spellLands`, `hexLands`, `refundConduit`) |
| Two-handed rule, cleave and stagger | `src/systems/equip.ts`, `src/systems/player.ts`, `src/data/items.ts` (`CLEAVE`), `src/world/world.ts` (`cleave`) |
| Thrown stock, flight and retrieval | `src/data/items.ts` (`thrown`), `src/world/world.ts` (`hurl`, `RETRIEVE_*`) |
| How a throw is scored | `src/systems/player.ts` (`thrownView`) |
| Movement, stamina, AI, interaction | `src/world/world.ts` |
| Layout generation, room and prop density | `src/systems/dungeon.ts` |
| Trap damage, salvage, spotting range | `src/world/world.ts` (`TRAPS`) |
| Drop tables and rarity odds | `src/systems/items.ts` |
| Price model and events | `src/systems/market.ts` |
| Contracts | `src/systems/contracts.ts` |
| Upgrades and renown | `src/systems/meta.ts` |
| Shrine flavours, blessings and curses | `src/world/world.ts` (`BLESSINGS`, `CURSES`), `src/systems/dungeon.ts` (`shrineKindFor`) |
| Mimic odds | `src/systems/dungeon.ts` (`chestIsMimic`) |
| Light radius and lantern levels | `src/systems/meta.ts` |

**Keep this file updated** whenever those change: the tables above are meant to be the single reference for balance discussions. The monster stat and drop tables in section 5 are *generated* — run

```sh
npx vitest run --config vitest.playtest.config.ts scripts/mechanics.bench.ts
```

and paste the result in, rather than editing seventeen rows by hand and getting one of them wrong.

**Measuring a change:** `npm run playtest` writes a full report — the ladder (each floor against the gear it is meant to be reached with), floor composition, loot yield, every matchup, and scripted runs for fresh, mid-gear, endgame and prepared characters under several policies. It takes a couple of minutes. `npm run tables` alone runs in seconds and is the one to use between individual knobs. `npm run playtest:battlemage` compares the conduits against a shield on the same seeds (§9b), `npm run playtest:belts` each thrown belt against none, and `npm run playtest:career` chains 40 delves on one save with the town in between (§13).

Work that is designed but not built lives in [NEXT.md](NEXT.md); the account-sync brief is in [SUPABASE_SYNC.md](SUPABASE_SYNC.md).
