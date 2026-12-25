import { GameState } from '../state/game-state';
import { SEALS, SEAL_FIND, SEAL_IDS, SEAL_RENOWN, validSeals } from '../data/seals';
import { sealsUnlocked, toggleSeal } from '../systems/seals';
import { ROADS, roadsForDay } from '../data/routes';
import { OATHS, OATH_PICKS, STACK_BONUS, STACK_BONUS_AT, findOath } from '../data/oaths';
import { claimOathRewards, oathRewardPicks, pendingOaths, rewardChoice, todaysOaths, toggleOath } from '../systems/oaths';
import { INSCRIBE_COST, PropertyDef, findProperty } from '../data/properties';
import { inscribe, inscribeTargets } from '../systems/properties';
import { EQUIP_SLOTS, Item, MaterialCategory, Rarity, RARITY_COLORS, RARITY_ORDER, STAT_KEYS, STAT_LABELS, Stats } from '../types';
import { MATERIALS, catalystAffixBonus, material, secondaryMaterialMods } from '../data/materials';
import { consumable, itemBase } from '../data/items';
import { affix } from '../data/affixes';
import { MAX_RECIPE_RANK, RECIPE_LADDER, blueprintCostForNextRank, masteryBonus, recipe, recipeRank } from '../data/recipes';
import { META_UPGRADES, backpackCapacity, haggleLevel, metaLevel, nextCost } from '../systems/meta';
import {
  buyCommodity,
  commodityBuyPrice,
  commoditySellPrice,
  eventMultiplier,
  itemBuyPrice,
  itemSellPrice,
  marketEvent,
  quoteSell,
  sellCommodity,
  SHOP_CONSUMABLES,
  commodityTrend,
} from '../systems/market';
import { Contract, MAX_ACCEPTED, RARITY_STEP_PAY, contractTitle, deliverCandidates, deliverPay, gearCandidates, gearPay, isComplete, isKeepsake, reservedFor, turnIn } from '../systems/contracts';
import { BESTIARY_ORDER, bestiaryEntry, bestiaryProgress, isKnown, isSeen } from '../systems/bestiary';
import { RELIC_ORDER, findRelic, forgetRelic, forgetRelicName, isFound, isNamed, nameRelic, relicProgress } from '../systems/relics';
import { UniqueDef } from '../data/uniques';
import { ELEMENTS } from '../types';
import { buildCrafted, craft, materialsForSlot, selectionError, salvageForNextRank, salvageStudy, studySalvagedWeapon, studyBlueprint } from '../systems/crafting';
import { durability, identify, identifyCost, itemIcon, itemName, itemStats, itemValue, makeConsumable, makeUnique, repairCost, repairItem, salvage, uniqueOf } from '../systems/items';
import { Container, addItem, canFit, countOf, findItem, freeSlots, removeItem, removeOf, roomFor, sortContainer, takeQty } from '../state/inventory';
import { syncLoadout } from '../systems/run';
import { ferryPrice, payFerryman } from '../systems/grave';
import { attuneSigil, inscribeSigil } from '../systems/spells';
import { learnTome, loadoutLocked, toggleLoaded } from '../systems/conduits';
import { conduitSpell, findConduitSpell } from '../data/conduit-spells';
import { findSigil, sigil } from '../data/spells';
import { derivePlayer } from '../systems/player';
import { defaultSlot, equipFrom, unequipTo, wornFor } from '../systems/equip';
import { createRng, hashString, randomSeed } from '../core/rng';
import { artImg, bothRegisters, btn, gold, h, helpBlock, helpButton, hideTooltip, showCondition, isTouchMode, itemSlot, itemTooltip, rarityColor, sparkline, statLines, toggleDetailed } from './dom';
import { esc } from '../core/escape';
import { artUrl } from '../render/art-cache';
import { paperDoll, statSheet } from './dungeon-ui';
import { audio } from '../audio/sfx';
import { difficultyOf } from '../data/difficulty';
import { PLAIN_FLASK_RAMP, draught, infusionName } from '../systems/infusion';
import { AccountSummary } from './account';
import { SettingsCtx, openSettings, settingsGearButton } from './settings';
import { FLASK_POTENCY, FLASK_UPGRADE_COSTS } from '../systems/healing';
import { clamp } from '../core/math';

export type TownTab = 'market' | 'forge' | 'guild' | 'stash' | 'bestiary' | 'warden';

export interface TownCtx {
  state: () => GameState;
  save: () => void;
  descend: () => void;
  /** Settings → Back to main menu. */
  mainMenu: () => void;
  newGame: () => void;
  toast: (text: string, color?: string, href?: string) => void;
  /**
   * The account and sync block. It lives on the title screen too, and an
   * element is only ever in one place, so opening settings moves it there —
   * which is what we want: whoever is signed in and whether the save has
   * reached the cloud should be legible while playing, not only before
   * starting. The town header itself keeps only the compact status below.
   */
  account?: () => HTMLElement | null;
  /** Settings → Report a bug. */
  report?: SettingsCtx['report'];
  /** Compact sync status for the header: "Synced", or a Connect invitation. */
  accountSummary?: () => AccountSummary;
}

const CATS: { id: MaterialCategory; name: string }[] = [
  { id: 'valuable', name: 'Valuables' },
  { id: 'metal', name: 'Metals · Defense' },
  { id: 'gem', name: 'Gems' },
  { id: 'hide', name: 'Hides · Health' },
  { id: 'cloth', name: 'Cloth · Stamina' },
  { id: 'wood', name: 'Wood · Speed' },
  { id: 'bone', name: 'Bone · Attack' },
];

type ForgeMaterialRole = 'primary' | 'secondary' | 'catalyst';

function forgeMaterialNote(id: string | null, role: ForgeMaterialRole, baseId: string, smith: number, rank: number, primaryId?: string | null): string {
  if (!id) return role === 'catalyst' ? 'None · no guaranteed affix · rarity unchanged' : `No ${role} material selected`;
  const def = material(id);
  if (role === 'catalyst') {
    const affixDef = def.catalystAffix ? affix(def.catalystAffix) : null;
    const primaryTier = primaryId ? material(primaryId).tier : 1;
    const ilvl = primaryTier * 2 + def.tier;
    const value = affixDef ? Math.max(1, Math.round((affixDef.min + affixDef.max + 1) / 2 + affixDef.perLevel * ilvl)) + catalystAffixBonus(def) : 0;
    const effect = affixDef ? `${affixDef.name}: +${value}\u00a0${STAT_LABELS[affixDef.stat]} · +1 rarity` : '+1 rarity';
    return `${def.name} · Tier ${def.tier} · ${effect}`;
  }
  if (role === 'primary') {
    const base = itemBase(baseId);
    const quality = 1.02 + smith * 0.06;
    const core: Partial<Stats> = {};
    for (const key of STAT_KEYS) {
      let value = ((base.base[key] ?? 0) + (base.perTier[key] ?? 0) * (def.tier - 1)) * quality;
      if (value > 0) value *= 1 + masteryBonus(rank);
      value += def.mods[key] ?? 0;
      if (value) core[key] = Math.round(value);
    }
    return `${def.name} · Tier ${def.tier} · ${formatForgeStats(core) || 'no stat contribution'}`;
  }
  const combined = secondaryMaterialMods(def);
  return `${def.name} · Tier ${def.tier} · ${formatForgeStats(combined) || 'no stat contribution'}`;
}

function formatForgeStats(stats: Partial<Stats>): string {
  return STAT_KEYS.flatMap((key) => {
    const value = stats[key] ?? 0;
    return value ? [`${value > 0 ? '+' : ''}${value}\u00a0${STAT_LABELS[key].replaceAll(' ', '\u00a0')}`] : [];
  }).join(', ');
}

export class Town {
  readonly root = h('div', { class: 'town' });
  tab: TownTab = 'market';
  /** Codex: which half is showing, which creature is open, and the bench. */
  private codex: 'creatures' | 'relics' = 'creatures';
  private relic: string | null = null;
  private beast: string | null = null;
  private beastFrame: 'idle' | 'atk' | 'block' | 'play' = 'play';
  private beastTint: 'none' | 'hurt' | 'windup' | 'dead' = 'none';
  private beastBob = true;
  private beastTimer: number | null = null;
  /**
   * Which bench the forge's right-hand column is showing.
   *
   * Repairs, sigils, recipes and blueprints used to be four panes stacked in
   * one column, so the recipe list — the thing you came to the forge to use —
   * started a screen and a half down. They are tabs now, and the badges carry
   * the one thing stacking them was good for: you can still see at a glance
   * that something is broken or that a stone is waiting, without the pane
   * itself taking the room.
   */
  private forgeSide: 'recipes' | 'repairs' | 'sigils' | 'spells' | 'inscribe' | 'infusions' = 'recipes';
  /** Whether the Descend panel (oath and Seals) is open. */
  private descendOpen = false;
  /** Inscriptions picked in the oath reward pane, learned together on confirm. */
  private oathPicks: string[] = [];
  /** The keepsake a gear contract is one tap away from taking, if any. Session only. */
  private handInArmed: string | null = null;
  /** The item picked for each property on the Inscribe bench, by property id. */
  private inscribeTarget: Record<string, string> = {};
  private forgeRecipe = 'r_short_sword';
  private forgeMats: (string | null)[] = [];
  /** Secondary (grip / extra) pickers live behind a modal so the forge pane stays compact. */
  private forgeSecondaryOpen = false;
  private stashFilter: 'all' | 'gear' | 'materials' | 'other' = 'all';
  /** What a click on a stash item does: wear it, or pack it for the delve. */
  private stashAction: 'equip' | 'pack' = 'equip';
  private confirmReset = false;
  private scrollMemo = 0;
  private recipeScrollMemo = 0;

  constructor(parent: HTMLElement, private ctx: TownCtx) {
    parent.append(this.root);
  }

  set visible(v: boolean) {
    this.root.hidden = !v;
  }

  private get s(): GameState {
    return this.ctx.state();
  }

  private get hag(): number {
    return haggleLevel(this.s.meta);
  }

  private commit(sfx: Parameters<typeof audio.play>[0] = 'ui'): void {
    audio.play(sfx);
    this.ctx.save();
    this.render();
  }

  render(): void {
    hideTooltip();
    showCondition(difficultyOf(this.difficultyId).gearWears);
    if (this.beastTimer !== null) {
      clearInterval(this.beastTimer);
      this.beastTimer = null;
    }
    this.scrollMemo = this.root.scrollTop;
    const currentRecipes = this.root.querySelector<HTMLElement>('.recipes');
    if (currentRecipes) this.recipeScrollMemo = currentRecipes.scrollTop;
    const s = this.s;
    const running = !!s.run && s.run.outcome === 'active';
    const readyContracts = s.contracts.filter((c) => c.accepted && isComplete(c, s.stash)).length;
    const blueprintCounts = new Map<string, number>();
    for (const item of s.stash.items) {
      if (item.kind === 'blueprint') blueprintCounts.set(item.ref, (blueprintCounts.get(item.ref) ?? 0) + item.qty);
    }
    const readyBlueprints = [...blueprintCounts].filter(([id, owned]) => {
      const rank = recipeRank(s.recipeRanks, id);
      return rank < MAX_RECIPE_RANK && owned >= blueprintCostForNextRank(rank);
    }).length;
    const tabs: [TownTab, string, number][] = [
      ['market', 'Market', 0],
      ['forge', 'Forge', readyBlueprints],
      ['guild', 'Guild', readyContracts],
      ['stash', 'Stash & Gear', 0],
      ['bestiary', 'Bestiary', 0],
      ['warden', 'Warden', META_UPGRADES.some((u) => (nextCost(u, s.meta) ?? Infinity) <= s.renown) ? 1 : 0],
    ];
    const head = h(
      'div',
      { class: 'town-head' },
      h('div', {}, h('h1', { text: 'Bleakmere' }), h('div', { class: 'dim', text: `Day ${s.market.day} · the market town above the old crypt` })),
      h(
        'div',
        { class: 'purse grow' },
        h('span', { class: 'gold-t', text: `◆ ${gold(s.gold)}` }),
        h('span', { class: 'violet-t', text: `✦ ${s.renown} renown` }),
        h('span', { class: 'dim', text: `pack ${backpackCapacity(s.meta)} slots` }),
      ),
      btn(
        s.run?.portal ? 'Step back through the portal' : running ? 'Return to the Depths' : 'Descend',
        // A new delve asks first: oath and Seals are chosen on the way down,
        // not in a pane that sits in town all day.
        () => { if (running) this.ctx.descend(); else { this.descendOpen = true; audio.play('ui'); this.render(); } },
        'primary big',
      ),
      this.syncCompact(),
      h('div', { class: 'corner-gear' }, settingsGearButton(() => this.openSettings(), 'Settings — difficulty, sound, cloud saves')),
    );
    const tabBar = h(
      'div',
      { class: 'tabs' },
      ...tabs.map(([id, label, badge]) =>
        h('button', { class: `tab${this.tab === id ? ' on' : ''}`, onclick: () => { this.tab = id; if (id !== 'forge') this.forgeSecondaryOpen = false; audio.play('ui'); this.render(); } }, label, badge ? h('span', { class: 'badge', text: String(badge) }) : null),
      ),
    );
    let body: HTMLElement;
    // Mid-delve with no portal open means this screen was reached without
    // earning the trip — a reload used to land here. Town services stay shut:
    // moving the live backpack into the stash would make everything carried
    // safe before the delve gets dangerous. A proper portal trip keeps full
    // access; this lock is only for the trip that never happened.
    if (running && !s.run!.portal) {
      body = h(
        'div',
        { class: 'pane frame' },
        h('h3', { text: 'The delve is still open' }),
        h('p', { class: 'dim', text: 'You left in the middle of a delve. Bleakmere keeps its doors shut until you go back and finish what you started — or find a Scroll of Recall to earn the trip home.' }),
        h('div', { class: 'row' }, btn('Return to the Depths', () => this.ctx.descend(), 'primary big')),
      );
    } else switch (this.tab) {
      case 'market':
        body = this.market();
        break;
      case 'forge':
        body = this.forge();
        break;
      case 'guild':
        body = this.guild();
        break;
      case 'stash':
        body = this.stash();
        break;
      case 'bestiary':
        body = this.bestiary();
        break;
      case 'warden':
        body = this.warden();
        break;
    }
    this.root.replaceChildren(head, this.news(), ...this.ferry(), ...this.rewardPane(), tabBar, body, ...(this.descendOpen && !running ? [this.descendModal()] : []));
    this.root.scrollTop = this.scrollMemo;
    const nextRecipes = this.root.querySelector<HTMLElement>('.recipes');
    if (nextRecipes) nextRecipes.scrollTop = this.recipeScrollMemo;
  }

  /**
   * The header keeps only the sync status: the coordinator's note while
   * signed in ("Synced"), a Connect button otherwise. Everything with room
   * to breathe — the sign-in flow, the difficulty switch — lives behind the
   * gear. Refreshed on every town render, and on settings close.
   */
  private syncCompact(): HTMLElement | null {
    const sum = this.ctx.accountSummary?.();
    if (!sum || !sum.available) return null;
    if (sum.connected) {
      return h('span', {
        class: 'dim small',
        text: sum.note || 'Synced',
        title: 'Cloud saves are up to date. Details behind the gear.',
      });
    }
    const el = btn('Connect', () => this.openSettings(), 'small');
    el.title = 'Sync saves across devices';
    return el;
  }

  /**
   * The difficulty the stat sheet should read at: the run snapshot while a
   * delve is open, the town setting otherwise. Same rule the world uses, so
   * the health the town shows is the health you actually walk in with.
   */
  private get difficultyId() {
    const s = this.s;
    return difficultyOf(s.run?.outcome === 'active' ? s.run.difficulty ?? s.difficulty : s.difficulty).id;
  }

  private openSettings(): void {
    openSettings({
      state: () => this.s,
      save: () => this.ctx.save(),
      toast: (t, c, href) => this.ctx.toast(t, c, href),
      account: () => this.ctx.account?.() ?? null,
      onClose: () => this.render(),
      showDifficulty: true,
      report: this.ctx.report,
      mainMenu: { go: () => this.ctx.mainMenu(), note: 'Saved first. Pick any slot from there.' },
    });
  }

  /** The Ferryman: here only while a grave holds something worth the trip. */
  private ferry(): HTMLElement[] {
    const s = this.s, grave = s.grave, price = ferryPrice(s);
    if (!grave || price === null) return [];
    const short = price - s.gold;
    return [h(
      'div',
      { class: 'pane frame ferry' },
      h('h3', { text: 'The Ferryman' }),
      h('p', { class: 'dim', text: `He has been down to depth ${grave.depth} and seen your Shade. For a price he will bring your pack home and see the Shade off.${grave.gold ? ` The ${gold(grave.gold)} lying with it he keeps, for his trouble.` : ''} Or go down and take it all back yourself, for nothing.` }),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin:6px 0' }, ...grave.items.map((it) => itemSlot(it, { size: 34, tip: () => itemTooltip(it) }))),
      h('div', { class: 'row' }, btn(short > 0 ? `Pay ${gold(price)} (${gold(short)} short)` : `Pay ${gold(price)}`, () => {
        if (!payFerryman(s)) return;
        audio.play('gold');
        this.ctx.toast('The Ferryman sets your pack down on the quay. He does not count the coin.', '#9ab8ff');
        this.commit();
      }, 'primary', short > 0)),
    )];
  }

  private news(): HTMLElement {
    const m = this.s.market;
    const lines: HTMLElement[] = [];
    for (const ev of m.events) {
      const def = marketEvent(ev.id);
      lines.push(h('div', { class: 'event', text: `◆ ${def.name} (${ev.daysLeft} day${ev.daysLeft === 1 ? '' : 's'} left) — ${def.description}` }));
    }
    for (const n of m.news) if (!m.events.some((ev) => n.startsWith(marketEvent(ev.id).name))) lines.push(h('div', { class: 'dim', text: n }));
    const grave = this.s.grave;
    if (grave) {
      lines.push(h('div', { style: 'color:#9ab8ff', text: `Your Shade holds what you lost at depth ${grave.depth}: ${grave.items.length} stack${grave.items.length === 1 ? '' : 's'}${grave.gold ? ` and ${gold(grave.gold)}` : ''}. Die again first and it is gone.` }));
    }
    // The roads open below depth 2 today, named so a delve can be prepared for.
    const roads = roadsForDay(this.s.saveId ?? '', m.day, m.events).map((b) => ROADS[b]);
    lines.push(h('div', { class: 'rumour', text: `Below the second floor today the stair splits: ${roads.map((r) => r.name).join(' or ')}.` }));
    if (m.upcoming && metaLevel(this.s.meta, 'insider') >= 2) {
      const def = marketEvent(m.upcoming);
      lines.push(h('div', { class: 'rumour', text: `Rumour: ${def.name} tomorrow. ${def.description}` }));
    }
    const last = this.s.lastRun;
    if (last) {
      lines.push(
        h('div', {
          class: last.outcome === 'extracted' ? 'green-t' : 'red-t',
          text: last.outcome === 'extracted'
            ? `Last delve: made it home from depth ${last.depth} with ${last.items.length} stacks and ${gold(last.gold)}.`
            : `Last delve: slain at depth ${last.depth}${last.killedBy ? ` by ${last.killedBy}` : ''}. Lost ${last.lost.length} stacks.`,
        }),
      );
    }
    return h('div', { class: 'news frame' }, ...lines);
  }

  // ---------------------------------------------------------------------------
  // Market
  // ---------------------------------------------------------------------------

  private market(): HTMLElement {
    const s = this.s;
    const m = s.market;
    const insider = metaLevel(s.meta, 'insider');
    const rows: HTMLElement[] = [];
    for (const cat of CATS) {
      rows.push(h('tr', { class: 'cat-row' }, h('td', { attrs: { colspan: '8' }, text: cat.name })));
      const materials = MATERIALS.filter((x) => x.category === cat.id).sort(
        (a, b) => RARITY_ORDER[a.rarity] - RARITY_ORDER[b.rarity] || a.tier - b.tier || a.value - b.value,
      );
      for (const mat of materials) {
        const c = m.commodities[mat.id];
        const owned = countOf(s.stash, 'material', mat.id);
        const sell = commoditySellPrice(m, mat.id, this.hag);
        const buy = commodityBuyPrice(m, mat.id, this.hag);
        const trend = commodityTrend(m, mat.id);
        const ev = eventMultiplier(m, { materialId: mat.id });
        const trendEl = h('span', { class: trend > 2 ? 'up' : trend < -2 ? 'down' : 'dim', text: trend > 2 ? '▲' : trend < -2 ? '▼' : '–' });
        const trendCell = h('td', { class: 'col-trend' }, h('div', { class: 'row', style: 'gap:4px' }, trendEl, insider ? h('span', { class: 'small', text: `${trend > 0 ? '+' : ''}${trend}%` }) : null, insider ? sparkline(c.history, 70, 18, ev > 1 ? '#e8b84a' : ev < 1 ? '#d0443a' : '#8a7f6e') : null));
        const questRequired = reservedFor(s.contracts, s.stash, mat.id);
        const questShortfall = Math.max(0, questRequired - owned);
        const questLabel = questRequired ? `Quest: ${owned}/${questRequired}${questShortfall ? ` · need ${questShortfall} more` : ' · ready to deliver'}` : '';
        const icon = itemSlot({ uid: mat.id, kind: 'material', ref: mat.id, qty: 1 }, { size: 32, tip: () => itemTooltip({ uid: '', kind: 'material', ref: mat.id, qty: Math.max(1, owned) }, { price: { label: 'Sells for', value: sell } }) + (questRequired ? `<div class="tt-warn">${questLabel}</div>` : '') });
        if (questRequired) icon.classList.add('quest');
        rows.push(
          h(
            'tr',
            {},
            h('td', {}, icon),
            h('td', {}, h('span', { style: `color:${RARITY_COLORS[mat.rarity]}`, text: mat.name }), questRequired ? h('span', { class: 'gold-t small', attrs: { title: questLabel }, text: ` ⚑ ${owned}/${questRequired}` }) : null, ev !== 1 ? h('span', { class: ev > 1 ? 'gold-t small' : 'red-t small', text: ev > 1 ? ' ★' : ' ▾' }) : null),
            h('td', { class: 'num gold-t', text: `${sell}` }),
            h('td', { class: 'num dim', text: `${buy}` }),
            trendCell,
            h('td', { class: 'num market-owned', text: String(owned) }),
            h('td', { class: 'num dim col-stock', text: String(c.stock) }),
            h(
              'td',
              {},
              h(
                'div',
                { class: 'row', style: 'gap:3px' },
                btn('Sell', () => this.sellMat(mat.id, 1), 'small', owned < 1),
                btn('All', () => this.sellMat(mat.id, owned), 'small', owned < 2),
                btn('Buy', () => this.buyMat(mat.id, 1), 'small', c.stock < 1 || s.gold < buy),
              ),
            ),
          ),
        );
        const allBtn = rows[rows.length - 1].querySelectorAll('button')[1] as HTMLButtonElement;
        if (owned > 1) allBtn.title = `Sell ${owned} for ${gold(quoteSell(m, mat.id, owned, this.hag))} (price slips as you dump)`;
      }
    }
    const table = h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        { class: 'market' },
        h('thead', {}, h('tr', {}, h('th', {}), h('th', { text: 'Commodity' }), h('th', { class: 'num', text: 'Sell' }), h('th', { class: 'num', text: 'Buy' }), h('th', { class: 'col-trend', text: insider ? 'Trend (30d)' : 'Trend' }), h('th', { class: 'num', text: 'Yours' }), h('th', { class: 'num col-stock', text: 'Merchant' }), h('th', {}))),
        h('tbody', {}, ...rows),
      ),
    );

    // Right side: sell gear, merchant wares, supplies.
    const sellables = s.stash.items.filter((i) => i.kind !== 'material');
    const sellList = h('div', { class: 'grid-slots' });
    for (const it of sellables) {
      const price = itemSellPrice(m, it, this.hag) * it.qty;
      const unid = it.kind === 'equipment' && it.identified === false;
      const idCost = unid ? identifyCost(it, metaLevel(s.meta, 'appraiser')) : 0;
      const el = itemSlot(it, {
        size: 44,
        tip: () => itemTooltip(it, { price: { label: 'Sells for', value: price }, hint: unid ? `Click: sell · Right-click: identify for ${gold(idCost)}` : 'Click: sell' }),
        onclick: () => {
          removeItem(s.stash, it.uid);
          s.gold += price;
          s.lifetime.goldEarned += price;
          this.ctx.toast(`Sold ${itemName(it)} for ${gold(price)}.`, '#e8b84a');
          this.commit('sell');
        },
      });
      if (unid) {
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          if (s.gold < idCost) return this.ctx.toast('Not enough gold to identify that.', '#ff9070');
          s.gold -= idCost;
          identify(it);
          const relic = uniqueOf(it);
          if (relic && nameRelic((s.lifetime.uniquesKnown ??= []), relic.id)) {
            this.ctx.toast(`${relic.name}. The codex has a page for it now.`, '#e8b84a');
          }
          this.ctx.toast(`The appraiser squints: ${itemName(it)}.`, '#c8b8ff');
          this.commit('study');
        });
      }
      sellList.append(el);
    }
    const unids = sellables.filter((i) => i.kind === 'equipment' && i.identified === false);
    const idAllCost = unids.reduce((sum, i) => sum + identifyCost(i, metaLevel(s.meta, 'appraiser')), 0);

    const wares = h('div', { class: 'wares' });
    for (const it of m.wares) {
      const price = itemBuyPrice(m, it, this.hag);
      const slot = defaultSlot(it, s.equipment);
      wares.append(
        h(
          'div',
          { class: 'ware' },
          itemSlot(it, { size: 48, tip: () => itemTooltip(it, { compare: slot ? s.equipment[slot] : null, price: { label: 'Costs', value: price } }) }),
          h('span', { class: 'gold-t', text: gold(price) }),
          btn('Buy', () => {
            s.gold -= price;
            m.wares = m.wares.filter((w) => w !== it);
            addItem(s.stash, it);
            this.ctx.toast(`Bought ${itemName(it)}.`, '#e8b84a');
            this.commit('gold');
          }, 'small', s.gold < price),
        ),
      );
    }
    const supplies = h('div', { class: 'wares' });
    // SHOP_CONSUMABLES, not every consumable in the game: it is the one place
    // that decides what a merchant stocks, and it already leaves out the
    // found-only tonics.
    for (const c of SHOP_CONSUMABLES.map(consumable)) {
      const price = Math.ceil(c.value * (1.2 - 0.04 * this.hag));
      const it = makeConsumable(c.id);
      supplies.append(
        h(
          'div',
          { class: 'ware' },
          itemSlot(it, { size: 48, tip: () => itemTooltip(it, { price: { label: 'Costs', value: price } }) }),
          h('span', { class: 'gold-t', text: gold(price) }),
          btn('Buy', () => {
            s.gold -= price;
            addItem(s.stash, makeConsumable(c.id));
            this.commit('gold');
          }, 'small', s.gold < price),
        ),
      );
    }

    // Sell only valuables beyond the quantity promised to accepted contracts.
    const valuablesOwned = this.valuablesOwned();
    const valuablesQuote = valuablesOwned.reduce((sum, v) => sum + quoteSell(m, v.id, v.qty, this.hag), 0);
    const potency = clamp(s.flask?.potency ?? 0, 0, 4);
    const flaskCost = potency < 4 ? FLASK_UPGRADE_COSTS[potency] : null;
    const flaskPane = h('div', { class: 'pane frame' },
      h('h3', { text: 'Flask potency' }),
      h('p', { text: `Level ${potency} · each sip restores ${Math.round(FLASK_POTENCY[potency] * 100)}% maximum health.` }),
      flaskCost === null ? h('p', { class: 'dim', text: 'The flask is fully tempered.' }) :
        btn(`Temper flask (${gold(flaskCost)})`, () => {
          if (s.gold < flaskCost) return;
          s.gold -= flaskCost;
          s.flask.potency = potency + 1;
          this.ctx.toast(`Flask potency is now level ${potency + 1}.`, '#9fe0cf');
          this.commit('gold');
        }, 'small', s.gold < flaskCost),
    );
    return h(
      'div',
      { class: 'panes' },
      h('div', { class: 'pane frame' }, h('div', { class: 'row' }, h('h3', { text: 'Commodities' }), valuablesOwned.length ? btn(`Sell spare valuables (${gold(valuablesQuote)})`, () => this.sellAllValuables(), 'small right') : null), h('p', { class: 'dim small', text: '⚑ marks materials needed for accepted quests; the count shows yours / required. Yours means your stash; Merchant means available to buy.' }), h('p', { class: 'dim small', text: 'Deep crafting supplies need both delve progress and time: tier 4 ships one every 3 days from day 6, tier 5 one every 6 days from day 18. Shelves cap at one, rising to two on days 12 / 30. A delve beyond depth 1 advances the day.' }), table),
      h(
        'div',
        { class: 'col' },
        h(
          'div',
          { class: 'pane frame' },
          h('div', { class: 'row' }, h('h3', { text: 'Sell your gear' }), unids.length ? btn(`Identify all (${gold(idAllCost)})`, () => {
            if (s.gold < idAllCost) return this.ctx.toast('Not enough gold.', '#ff9070');
            s.gold -= idAllCost;
            unids.forEach(identify);
            this.commit('study');
          }, 'small right', s.gold < idAllCost) : null),
          sellables.length ? sellList : h('p', { class: 'dim', text: 'Nothing but raw materials in the stash.' }),
          h('p', { class: 'dim small', style: 'margin-top:4px', text: `Unidentified gear sells for less than half. Weapons ×${m.sentiment.weapon.toFixed(2)} · armour ×${m.sentiment.armor.toFixed(2)} · jewellery ×${m.sentiment.jewelry.toFixed(2)} today.` }),
        ),
        h('div', { class: 'pane frame' }, h('h3', { text: 'Merchant\'s wares' }), m.wares.length ? wares : h('p', { class: 'dim', text: 'Sold out until tomorrow.' })),
        h('div', { class: 'pane frame' }, h('h3', { text: 'Supplies' }), supplies),
        flaskPane,
      ),
    );
  }

  private sellMat(id: string, qty: number): void {
    const s = this.s;
    if (qty <= 0 || !removeOf(s.stash, 'material', id, qty)) return;
    const g = sellCommodity(s.market, id, qty, this.hag);
    s.gold += g;
    s.lifetime.goldEarned += g;
    this.ctx.toast(`Sold ${qty} × ${material(id).name} for ${gold(g)}.`, '#e8b84a');
    this.commit('sell');
  }

  /** Valuables available to sell after reserving accepted delivery contracts. */
  private valuablesOwned(): { id: string; qty: number }[] {
    return MATERIALS.filter((x) => x.category === 'valuable')
      .map((mat) => ({ id: mat.id, qty: Math.max(0, countOf(this.s.stash, 'material', mat.id) - reservedFor(this.s.contracts, this.s.stash, mat.id)) }))
      .filter((v) => v.qty > 0);
  }

  /** Sell spare valuables through the same per-commodity pricing as the row buttons. */
  private sellAllValuables(): void {
    const s = this.s;
    const owned = this.valuablesOwned();
    if (!owned.length) return;
    let total = 0;
    const names: string[] = [];
    for (const v of owned) {
      if (!removeOf(s.stash, 'material', v.id, v.qty)) continue;
      total += sellCommodity(s.market, v.id, v.qty, this.hag);
      names.push(`${v.qty} × ${material(v.id).name}`);
    }
    if (!total) return;
    s.gold += total;
    s.lifetime.goldEarned += total;
    this.ctx.toast(`Sold ${names.join(', ')} for ${gold(total)}.`, '#e8b84a');
    this.commit('sell');
  }

  private buyMat(id: string, qty: number): void {
    const s = this.s;
    const res = buyCommodity(s.market, id, qty, this.hag, s.gold);
    if (!res) return;
    s.gold -= res.cost;
    addItem(s.stash, { uid: `m${Date.now()}`, kind: 'material', ref: id, qty: res.qty });
    this.commit('gold');
  }

  // ---------------------------------------------------------------------------
  // Forge
  // ---------------------------------------------------------------------------

  private defaultMats(recipeId: string): (string | null)[] {
    const r = recipe(recipeId);
    const s = this.s;
    const used = new Map<string, number>();
    return r.slots.map((slot) => {
      if (slot.optional) return null;
      const opts = materialsForSlot(slot, s.stash)
        .filter((o) => o.owned - (used.get(o.def.id) ?? 0) >= slot.qty)
        .sort((a, b) => a.def.tier - b.def.tier);
      const pick = opts[0]?.def.id ?? null;
      if (pick) used.set(pick, (used.get(pick) ?? 0) + slot.qty);
      return pick;
    });
  }

  private forge(): HTMLElement {
    const s = this.s;
    const smith = metaLevel(s.meta, 'master_smith');
    if (this.forgeMats.length !== recipe(this.forgeRecipe).slots.length) this.forgeMats = this.defaultMats(this.forgeRecipe);

    const list = h('div', { class: 'recipes' });
    for (const r of RECIPE_LADDER) {
      const rank = recipeRank(s.recipeRanks, r.id);
      const known = rank > 0;
      const base = itemBase(r.baseId);
      const studies = rank < MAX_RECIPE_RANK && ['weapon', 'thrown'].includes(base.slot);
      const status = known ? `Rank ${rank} · +${Math.round(masteryBonus(rank) * 100)}% core` : studies ? 'blueprint or salvage' : 'blueprint needed';
      // One pip per salvage the next rank needs, lit as they are banked, so
      // breaking weapons down reads as progress at a glance instead of a
      // fraction buried in the status text.
      let pips: HTMLElement | null = null;
      if (studies) {
        const done = s.recipeSalvage[r.id] ?? 0;
        const needed = salvageForNextRank(rank);
        pips = h('span', { class: 'study-pips', title: `${done}/${needed} unidentified ${base.name} salvages toward ${known ? `Rank ${rank + 1}` : 'learning the recipe'}` },
          ...Array.from({ length: needed }, (_, n) => h('i', { class: n < done ? 'on' : '' })));
      }
      list.append(
        h(
          'div',
          {
            class: `recipe${this.forgeRecipe === r.id ? ' on' : ''}${known ? '' : ' locked'}`,
            onclick: () => {
              if (!known) return this.ctx.toast(['weapon', 'thrown'].includes(base.slot) ? 'Unlock with a blueprint or salvage matching unidentified weapons.' : 'Find or buy this blueprint first.', '#9ab0d8');
              this.forgeRecipe = r.id;
              this.forgeMats = this.defaultMats(r.id);
              this.forgeSecondaryOpen = false;
              this.commit();
            },
          },
          artImg(base.icon, undefined, 22),
          h('span', { class: 'grow', text: base.name }),
          pips,
          h('span', { class: 'dim small', text: status }),
        ),
      );
    }

    // Blueprints waiting to be learned.
    const grouped = new Map<string, { sample: Item; owned: number }>();
    for (const bp of s.stash.items.filter((i) => i.kind === 'blueprint')) {
      const group = grouped.get(bp.ref);
      if (group) group.owned += bp.qty;
      else grouped.set(bp.ref, { sample: bp, owned: bp.qty });
    }
    // Only actionable blueprints: enough copies to learn/upgrade right now.
    // Partial stacks (e.g. 2/4) and capped spares stay hidden to keep the forge compact.
    const bps = [...grouped.values()].filter(({ sample, owned }) => {
      const rank = recipeRank(s.recipeRanks, sample.ref);
      return rank < MAX_RECIPE_RANK && owned >= blueprintCostForNextRank(rank);
    }).sort((a, b) => itemName(a.sample).localeCompare(itemName(b.sample)));
    const learn = bps.length
      ? h(
          'div',
          { class: 'pane frame' },
          h('h3', { text: 'Blueprints' }),
          h(
            'div',
            { class: 'wares blueprint-wares' },
            ...bps.map(({ sample: bp, owned }) => {
              const rank = recipeRank(s.recipeRanks, bp.ref);
              const cost = blueprintCostForNextRank(rank);
              const status = rank === 0 ? `Locked · ${owned}/${cost} ready` : `Rank ${rank} · ${owned}/${cost} ready`;
              const action = rank === 0 ? `Learn · ${cost} BP` : `Upgrade · ${cost} BP`;
              return h(
                'div',
                { class: 'ware blueprint-ware' },
                itemSlot({ ...bp, qty: owned }, { size: 36 }),
                h(
                  'div',
                  { class: 'blueprint-details grow' },
                  h('b', { text: itemBase(recipe(bp.ref).baseId).name }),
                  h('span', { class: 'dim small', text: status }),
                ),
                btn(action, () => {
                  const next = studyBlueprint(bp, s.stash, s.recipeRanks);
                  if (!next) return;
                  this.forgeRecipe = bp.ref;
                  this.forgeMats = this.defaultMats(bp.ref);
                  this.forgeSecondaryOpen = false;
                  const name = itemBase(recipe(bp.ref).baseId).name;
                  this.ctx.toast(next === 1 ? `Learned to forge the ${name}.` : `${name} mastery reached Rank ${next} for ${cost} blueprints.`, '#9ab0d8');
                  this.commit('study');
                }, 'small'),
              );
            }),
          ),
        )
      : null;

    // Selected recipe.
    const r = recipe(this.forgeRecipe);
    const rank = recipeRank(s.recipeRanks, r.id);
    const sel = { recipeId: r.id, materials: this.forgeMats };
    const selectedPreview = this.forgeMats[0] ? buildCrafted(sel, smith, undefined, rank) : null;
    const roleOf = (slot: (typeof r.slots)[number], i: number): ForgeMaterialRole =>
      i === 0 ? 'primary' : slot.categories.length === 1 && slot.categories[0] === 'gem' ? 'catalyst' : 'secondary';
    const buildPicker = (i: number): HTMLElement => {
      const slot = r.slots[i];
      const role = roleOf(slot, i);
      const picker = h('div', { class: 'mat-pick' });
      const noneSlot = slot.optional
        ? itemSlot(null, { size: 38, placeholder: 'none', onclick: () => { this.forgeMats[i] = null; this.commit(); }, selected: this.forgeMats[i] === null })
        : null;
      // Single-family slots (catalyst): keep "none" in the family row so it
      // doesn't sit on a line of its own above the gems.
      if (noneSlot && slot.categories.length !== 1) picker.append(noneSlot);
      const choices = materialsForSlot(slot, s.stash);
      for (const category of slot.categories) {
        const family = h('div', { class: 'mat-family', attrs: { 'data-material-family': category } });
        family.append(h('div', { class: 'mat-family-name', text: CATS.find(c => c.id === category)?.name ?? category }));
        const familyItems = h('div', { class: 'mat-family-items' });
        if (noneSlot && slot.categories.length === 1) familyItems.append(noneSlot);
        for (const { def, owned } of choices.filter(o => o.def.category === category)) {
          const reserved = r.slots.reduce((sum, other, j) => sum + (j !== i && this.forgeMats[j] === def.id ? other.qty : 0), 0);
          const available = Math.max(0, owned - reserved);
          const el = itemSlot({ uid: def.id, kind: 'material', ref: def.id, qty: owned }, {
            size: 38,
            instant: true,
            selected: this.forgeMats[i] === def.id,
            tip: () => itemTooltip(
              { uid: '', kind: 'material', ref: def.id, qty: Math.max(1, owned) },
              {
                forgeEffect: forgeMaterialNote(def.id, role, r.baseId, smith, rank, this.forgeMats[0]),
                hint: owned === 0 ? `You have no ${def.name}` : available >= slot.qty ? `Use ${slot.qty} ${def.name}` : `Need ${slot.qty}; ${available} available (${owned} owned, ${reserved} in other slots)`,
              },
            ),
            // The ladder stays on show so you can see what a material would
            // do, but one you hold none of cannot be picked: it only ever led
            // to a craft the forge then refused.
            onclick: owned === 0 ? undefined : () => {
              this.forgeMats[i] = def.id;
              this.commit();
            },
          });
          if (available < slot.qty) el.classList.add('cant');
          if (owned === 0) el.classList.add('none');
          familyItems.append(el);
        }
        family.append(familyItems);
        picker.append(family);
      }
      return picker;
    };
    const buildFullRow = (i: number): HTMLElement => {
      const slot = r.slots[i];
      const role = roleOf(slot, i);
      const roleName = role === 'secondary' ? `Secondary ${i}` : role[0].toUpperCase() + role.slice(1);
      return h(
        'div',
        { class: 'forge-slot' },
        h('div', { class: 'lbl' }, h('span', { text: slot.label }), h('b', { class: `forge-role ${role}`, text: roleName }), h('small', { text: `×${slot.qty}${slot.optional ? ' optional' : ''}` })),
        h('div', { class: 'forge-choice' }, buildPicker(i), h('div', { class: 'role-note', text: forgeMaterialNote(this.forgeMats[i], role, r.baseId, smith, rank, this.forgeMats[0]) })),
      );
    };
    // Primary + catalyst stay inline; grip / extra collapse to one-line summaries
    // behind a modal so the Forge button and preview stay on screen.
    const inlineRows: HTMLElement[] = [];
    const secondaryIndices: number[] = [];
    r.slots.forEach((slot, i) => {
      if (roleOf(slot, i) === 'secondary') secondaryIndices.push(i);
      else inlineRows.push(buildFullRow(i));
    });
    const secondarySummaries = secondaryIndices.map((i) => {
      const slot = r.slots[i];
      const id = this.forgeMats[i];
      const owned = id ? countOf(s.stash, 'material', id) : 0;
      const icon = id
        ? itemSlot({ uid: id, kind: 'material', ref: id, qty: Math.max(1, owned) }, { size: 32, tip: () => itemTooltip({ uid: '', kind: 'material', ref: id, qty: Math.max(1, owned) }, { forgeEffect: forgeMaterialNote(id, 'secondary', r.baseId, smith, rank, this.forgeMats[0]) }) })
        : itemSlot(null, { size: 32, placeholder: 'none' });
      return h(
        'div',
        { class: 'forge-slot forge-summary' },
        h('div', { class: 'lbl' }, h('span', { text: slot.label }), h('b', { class: 'forge-role secondary', text: `Secondary ${i}` }), h('small', { text: `×${slot.qty}${slot.optional ? ' optional' : ''}` })),
        h(
          'div',
          { class: 'forge-choice forge-summary-choice' },
          icon,
          h('div', { class: 'forge-summary-text' }, h('div', { text: id ? material(id).name : 'None' }), h('div', { class: 'role-note', text: forgeMaterialNote(id, 'secondary', r.baseId, smith, rank, this.forgeMats[0]) })),
          btn('Change', () => { this.forgeSecondaryOpen = true; audio.play('ui'); this.render(); }, 'small'),
        ),
      );
    });
    const secondaryModal = !this.forgeSecondaryOpen ? null : h(
      'div',
      {
        class: 'forge-modal-wrap',
        onclick: () => { this.forgeSecondaryOpen = false; audio.play('ui'); this.render(); },
      },
      h(
        'div',
        {
          class: 'modal frame forge-modal',
          onclick: (e: MouseEvent) => { e.stopPropagation(); },
        },
        h('div', { class: 'row' }, h('h3', { class: 'grow', text: `Secondary materials · ${itemBase(r.baseId).name}` }), btn('Done', () => { this.forgeSecondaryOpen = false; this.commit(); }, 'small primary')),
        h('p', { class: 'dim small', text: 'Mix any material families in the two secondary slots; the second is optional. Hover a material to see its contribution.' }),
        ...secondaryIndices.map((i) => buildFullRow(i)),
        h('div', { class: 'row' }, btn('Done', () => { this.forgeSecondaryOpen = false; this.commit(); }, 'primary')),
      ),
    );

    const err = selectionError(sel, s.stash);
    let preview: HTMLElement | null = null;
    if (selectedPreview) {
      const item = selectedPreview;
      const cmp = wornFor(item, s.equipment);
      preview = h(
        'div',
        { class: 'preview' },
        itemSlot(item, { size: 56, tip: () => itemTooltip(item, { compare: cmp }) }),
        // itemName/item.rarity ultimately derive from save data (a hand-edited
        // or console-injected save can carry anything), so both are escaped
        // before going into innerHTML. rarityColor/statLines only emit
        // constants and numbers.
        h('div', { html: `<div style="color:${rarityColor(item)};font-size:22px">${esc(itemName(item))}</div><div class="dim">${esc(String(item.rarity))} · Rank ${rank} · quality ~${Math.round((item.quality ?? 1) * 100)}%</div>${statLines(itemStats(item), cmp ? itemStats(cmp) : undefined).join('')}` }),
      );
    }

    // Salvage.
    const gear = s.stash.items.filter((i) => i.kind === 'equipment');
    const salvageGrid = h('div', { class: 'grid-slots' });
    for (const it of gear) {
      const study = salvageStudy(it, s.recipeRanks, s.recipeSalvage);
      const studyHint = study
        ? `Salvage to study the ${study.baseName}: ${study.count}/${study.needed} → ${study.count + 1}/${study.needed} toward ${study.nextRank === 1 ? 'learning its recipe' : `Rank ${study.nextRank}`}${study.count + 1 >= study.needed ? ' — this one completes it' : ''}`
        : 'Click to salvage into materials';
      const el = itemSlot(it, {
          size: 44,
          tip: () => itemTooltip(it, { hint: studyHint }),
          onclick: () => {
            removeItem(s.stash, it.uid);
            const mastery = studySalvagedWeapon(it, s.recipeRanks, s.recipeSalvage);
            const mats = salvage(it, createRng(randomSeed()));
            for (const mt of mats) addItem(s.stash, mt);
            this.ctx.toast(`Salvaged into ${mats.map((mt) => `${mt.qty} ${material(mt.ref).name}`).join(', ') || 'dust'}.${mastery ? ` ${mastery}` : ''}`, '#c8c0b0');
            this.commit('break');
          },
        });
      // Weapons that teach when broken down carry a mark, so you can pick them
      // out of the stash without hovering each one.
      if (study) el.append(h('span', { class: `study${study.count + 1 >= study.needed ? ' completes' : ''}`, text: '+' }));
      salvageGrid.append(el);
    }

    const forgePane = h(
      'div',
      { class: 'pane frame forge-main' },
      h('h3', { text: `Forge: ${itemBase(r.baseId).name} · Rank ${rank}` }),
      h('p', { class: 'dim small', text: `Rank ${rank} mastery: +${Math.round(masteryBonus(rank) * 100)}% core stats and durability. The main material defines the item. Secondaries mix in the modal.` }),
      ...inlineRows,
      ...secondarySummaries,
      preview,
      h('div', { class: 'row forge-actions' }, btn('Forge it', () => {
        const item = craft(sel, s.stash, createRng(randomSeed()), smith, rank);
        if (!item) return;
        addItem(s.stash, item);
        this.forgeMats = this.defaultMats(r.id);
        this.ctx.toast(`Forged: ${itemName(item)}.`, rarityColor(item));
        this.commit('craft');
      }, 'primary', !!err), err ? h('span', { class: 'dim small', text: err }) : null),
      gear.length ? h('div', {}, h('h3', { style: 'margin-top:10px', text: 'Salvage' }), salvageGrid) : null,
    );
    return h(
      'div',
      { class: 'panes forge-panes' },
      forgePane,
      this.forgeBenches(list, learn),
      secondaryModal,
    );
  }

  /**
   * The forge's right-hand column: one bench at a time, with a badge on any
   * other that wants attention.
   */
  private forgeBenches(list: HTMLElement, learn: HTMLElement | null): HTMLElement {
    const s = this.s;
    const wornCount = EQUIP_SLOTS.filter((slot) => {
      const it = s.equipment[slot];
      return it && repairCost(it) > 0;
    }).length + s.stash.items.filter((it) => it.kind === 'equipment' && repairCost(it) > 0).length;
    const stones = s.stash.items.filter((it) => it.kind === 'sigil' && findSigil(it.ref) && !(s.spells ?? []).includes(it.ref)).length;
    const tomes = s.stash.items.filter((it) => it.kind === 'tome' && findConduitSpell(it.ref) && !(s.spellbook ?? []).includes(it.ref)).length;
    const blueprints = new Map<string, number>();
    for (const item of s.stash.items) {
      if (item.kind === 'blueprint') blueprints.set(item.ref, (blueprints.get(item.ref) ?? 0) + item.qty);
    }
    const readyBlueprints = [...blueprints].filter(([id, owned]) => {
      const rank = recipeRank(s.recipeRanks, id);
      return rank < MAX_RECIPE_RANK && owned >= blueprintCostForNextRank(rank);
    }).length;

    // No repair bench where nothing wears.
    const wears = difficultyOf(this.difficultyId).gearWears;
    if (!wears && this.forgeSide === 'repairs') this.forgeSide = 'recipes';
    const benches: [typeof this.forgeSide, string, number][] = [
      ['recipes', 'Recipes', readyBlueprints],
      ...(wears ? [['repairs', 'Repairs', wornCount] as [typeof this.forgeSide, string, number]] : []),
      ['sigils', 'Sigils', stones],
      ['spells', 'Spells', tomes],
      ['inscribe', 'Inscribe', 0],
      ['infusions', 'Flask', 0],
    ];
    const bar = h(
      'div',
      { class: 'tabs subtabs' },
      ...benches.map(([id, label, badge]) =>
        h('button', {
          class: `tab${this.forgeSide === id ? ' on' : ''}`,
          onclick: () => { this.forgeSide = id; audio.play('ui'); this.render(); },
        }, label, badge ? h('span', { class: 'badge', text: String(badge) }) : null),
      ),
    );
    const body = this.forgeSide === 'repairs'
      ? this.repairs()
      : this.forgeSide === 'sigils'
        ? this.sigils()
        : this.forgeSide === 'spells'
        ? this.spellBench()
        : this.forgeSide === 'inscribe'
        ? this.inscribeBench()
        : this.forgeSide === 'infusions'
          ? this.infusions()
          : h('div', { class: 'col' }, learn, h('div', { class: 'pane frame' }, h('h3', { text: 'Recipes' }), list));
    return h('div', { class: 'col' }, bar, body);
  }

  /**
   * The flask bench. Every candidate says what a sip would do with it in, in
   * this material's numbers, because the draught is the whole decision.
   */
  private infusions(): HTMLElement {
    const s = this.s;
    const current = draught(s.flask?.infusion);
    const currentName = s.flask?.infusion ? infusionName(s.flask.infusion) : null;
    const card = h('div', { class: 'row infusion-now' },
      artImg('ic_potion', current?.ramp ?? PLAIN_FLASK_RAMP, 40),
      h('div', { class: 'grow' },
        h('div', { style: `color:${current?.color ?? '#9fe0cf'}`, text: current ? `${current.name} · ${currentName}` : 'Plain flask' }),
        h('div', { class: 'dim small', text: current ? current.effect : 'No infusion. Every sip heals at full potency.' }),
      ),
      current ? btn('Make plain', () => { s.flask.infusion = null; this.commit('craft'); }, 'small') : null,
    );
    const seen = new Set<string>();
    const choices = s.stash.items.filter((it) => {
      if (it.kind !== 'material' && it.kind !== 'consumable') return false;
      if (!draught(it.ref) || it.ref === s.flask?.infusion || seen.has(it.ref)) return false;
      seen.add(it.ref);
      return true;
    });
    const rows = choices.map((it) => {
      const d = draught(it.ref)!;
      const name = infusionName(it.ref);
      return h('div', { class: 'row repair-row' },
        itemSlot(it, { size: 34, tip: () => itemTooltip(it) }),
        h('div', { class: 'grow' },
          h('div', { style: `color:${d.color}`, text: `${d.name} · ${name}` }),
          h('div', { class: 'dim small', text: d.effect }),
        ),
        btn('Infuse', () => {
          if (it.kind === 'material') removeOf(s.stash, 'material', it.ref, 1);
          else removeOf(s.stash, 'consumable', it.ref, 1);
          s.flask.infusion = it.ref;
          this.ctx.toast(`The flask holds a ${d.name}.`, d.color);
          this.commit('craft');
        }, 'small'),
      );
    });
    return h('div', { class: 'pane frame' },
      h('h3', { text: 'Flask infusion' }),
      card,
      h('p', { class: 'dim small', text: 'One material goes into the flask and changes what a sip does: hide heals more, cloth restores breath, wood sips faster, metal wards the next blow, bone readies a strike, and fire, frost, holy and shadow gems kindle your weapon. The material is consumed; replacing it destroys the old one.' }),
      rows.length ? h('div', { class: 'col' }, ...rows) : h('p', { class: 'dim', text: 'Nothing in the stash will take to the flask.' }),
    );
  }

  /**
   * The repair bench. Everything you are wearing and everything in the stash
   * that has taken a beating, with what the smith wants for it. Broken gear is
   * listed first because that is the gear costing you something right now.
   */
  private repairs(): HTMLElement {
    const s = this.s;
    const worn: { item: Item; where: string }[] = [];
    for (const slot of EQUIP_SLOTS) {
      const it = s.equipment[slot];
      if (it && repairCost(it) > 0) worn.push({ item: it, where: 'worn' });
    }
    for (const it of s.stash.items) if (it.kind === 'equipment' && repairCost(it) > 0) worn.push({ item: it, where: 'stash' });
    worn.sort((a, b) => Number(durability(b.item).broken) - Number(durability(a.item).broken) || repairCost(b.item) - repairCost(a.item));

    const total = worn.reduce((sum, w) => sum + repairCost(w.item), 0);
    const rows = worn.map(({ item, where }) => {
      const d = durability(item);
      const cost = repairCost(item);
      return h(
        'div',
        { class: 'row repair-row' },
        itemSlot(item, { size: 34, tip: () => itemTooltip(item) }),
        h('div', { class: 'grow' },
          h('div', { style: `color:${rarityColor(item)}`, text: itemName(item) }),
          h('div', { class: 'dim small', text: `${where} · ${d.broken ? 'broken' : `${Math.round(d.frac * 100)}%`}` }),
        ),
        btn(`Mend · ${gold(cost)}`, () => {
          if (s.gold < cost) return;
          s.gold -= cost;
          repairItem(item);
          this.commit('craft');
        }, 'small', s.gold < cost),
      );
    });

    return h(
      'div',
      { class: 'pane frame' },
      h('div', { class: 'row' },
        h('h3', { text: `Repairs${worn.length ? ` (${worn.length})` : ''}` }),
        worn.length
          ? h('div', { class: 'row right' }, btn(`Mend all · ${gold(total)}`, () => {
              if (s.gold < total) return;
              s.gold -= total;
              for (const w of worn) repairItem(w.item);
              this.ctx.toast(`Mended ${worn.length} piece${worn.length === 1 ? '' : 's'}.`, '#c8c0b0');
              this.commit('craft');
            }, 'small primary', s.gold < total))
          : null,
      ),
      worn.length
        ? h('div', { class: 'col' }, ...rows)
        : h('p', { class: 'dim', text: 'Nothing needs the hammer. Weapons wear 2 on every blow that lands (3 on a cleave), shields 2 on every blow taken, armour 2 when one gets through — and every third swing at air dulls the edge.' }),
    );
  }


  /**
   * The spell bench: reading a tome into the spellbook, which is permanent,
   * and loading spells into the conduit, which is the decision. Load order is
   * cast order — the cast input cycles through them as listed — and a conduit
   * reads as many from the top as it has slots, so a Rod's third spell simply
   * waits while a Wand is worn.
   */
  private spellBench(): HTMLElement {
    const s = this.s;
    const known = s.spellbook ?? [];
    const loaded = (s.loadedSpells ?? []).filter((id) => known.includes(id) && findConduitSpell(id));
    const tomes = s.stash.items.filter((it) => it.kind === 'tome' && findConduitSpell(it.ref));
    const locked = loadoutLocked(s);
    // A Wand or Rod in the offhand, or a Stave in both hands.
    const weapon = s.equipment.weapon ? itemBase(s.equipment.weapon.ref) : null;
    const holder = weapon?.conduit ? s.equipment.weapon
      : !weapon?.twoHanded && s.equipment.offhand && itemBase(s.equipment.offhand.ref).conduit ? s.equipment.offhand : null;
    const worn = holder ? itemBase(holder.ref).conduit : undefined;
    const slots = worn?.slots ?? 0;

    const tomeRows = tomes.map((it) => {
      const def = conduitSpell(it.ref);
      const already = known.includes(it.ref);
      return h(
        'div',
        { class: 'row repair-row' },
        itemSlot(it, { size: 34, tip: () => itemTooltip(it) }),
        h('div', { class: 'grow' },
          h('div', { style: `color:${def.color}`, text: `Tome of ${def.name}` }),
          h('div', { class: 'dim small', text: already ? 'already learned — worth selling' : def.description }),
        ),
        btn('Read', () => {
          if (!learnTome(s, s.stash, it.uid)) return;
          this.ctx.toast(`${def.name} learned. It is yours for good.`, def.color);
          this.commit('study');
        }, 'small', already),
      );
    });

    const rows = known.filter((id) => findConduitSpell(id)).map((id) => {
      const def = conduitSpell(id);
      const at = loaded.indexOf(id);
      const live = at >= 0 && at < slots;
      return h(
        'div',
        { class: `row repair-row${live ? ' gold' : ''}` },
        artImg(def.icon, undefined, 34),
        h('div', { class: 'grow' },
          h('div', { style: `color:${def.color}`, text: `${at >= 0 ? `${at + 1}. ` : ''}${def.name}${at >= slots && at >= 0 ? ' (no slot)' : ''}` }),
          h('div', { class: 'dim small', text: `${def.description} · ${def.stamina} stamina · ${def.charges} charge${def.charges === 1 ? '' : 's'} · ${def.hitscan ? 'lands at once, ' : ''}range ${def.range}` }),
        ),
        btn(at >= 0 ? 'Unload' : 'Load', () => {
          if (!toggleLoaded(s, id)) return this.ctx.toast('Not while you are down there. Step back through a portal first.', '#9ab0d8');
          this.commit('study');
        }, `small${at >= 0 ? ' primary' : ''}`, locked),
      );
    });

    return h(
      'div',
      { class: 'pane frame' },
      h('h3', { text: 'Spells' }),
      tomeRows.length ? h('div', { class: 'col' }, ...tomeRows) : null,
      h('div', { class: 'col' }, ...rows),
      h('p', { class: 'dim small', text: worn
        ? `Your ${itemBase(holder!.ref).name.toLowerCase()} holds ${slots} spell${slots === 1 ? '' : 's'} and ${worn.charges} charges, one back every ${worn.regrow}s. Load order is the order Z and the wheel cycle through. ${locked ? 'The loadout is fixed until you are back in town or a portal is open.' : ''}`
        : 'Wear a conduit to cast these, with C: a Wand or a Rod in your offhand, or a Stave in both hands. The Wand is on the Recipes bench. Tomes turn up in chests, more often in vaults and secret rooms.' }),
    );
  }

  /**
   * The sigil bench. Two separate things that both belong here: cutting a
   * recovered stone into the book, which is permanent and one-way, and
   * choosing which one you carry down, which is the actual decision.
   *
   * You carry exactly one. That is the whole design — you cannot hold both the
   * escape and the control, so a fight is played with the tool you guessed at
   * up here. Swapping mid-delve is refused by `attuneSigil` unless a portal is
   * open, and the note under the list says so rather than the button silently
   * doing nothing.
   */
  private sigils(): HTMLElement {
    const s = this.s;
    const known = s.spells ?? [];
    const stones = s.stash.items.filter((it) => it.kind === 'sigil' && findSigil(it.ref));
    const locked = !!s.run && !s.run.portal;
    const vigil = metaLevel(s.meta, 'attunement');

    const stoneRows = stones.map((it) => {
      const def = sigil(it.ref);
      const already = known.includes(it.ref);
      return h(
        'div',
        { class: 'row repair-row' },
        itemSlot(it, { size: 34, tip: () => itemTooltip(it) }),
        h('div', { class: 'grow' },
          h('div', { style: 'color:#b89ad8', text: def.name }),
          h('div', { class: 'dim small', text: already ? 'already inscribed — worth selling' : def.description }),
        ),
        btn('Inscribe', () => {
          if (!inscribeSigil(s, s.stash, it.uid)) return;
          this.ctx.toast(`${def.name} inscribed. It is yours for good.`, '#b89ad8');
          this.commit('craft');
        }, 'small', already),
      );
    });

    const rows = known.map((id) => {
      const def = sigil(id);
      const on = s.attuned === id;
      return h(
        'div',
        { class: `row repair-row${on ? ' gold' : ''}` },
        artImg(def.icon, undefined, 34),
        h('div', { class: 'grow' },
          h('div', { style: `color:${on ? '#e0c060' : '#b89ad8'}`, text: def.name }),
          h('div', { class: 'dim small', text: `${def.description}${id === 'temper' && !difficultyOf(this.difficultyId).gearWears ? ' Nothing wears on Normal, so it has nothing to do.' : ''} · ${def.cast.toFixed(2)}s cast · ${def.stamina} stamina · ${def.cooldown}s` }),
        ),
        btn(on ? 'Attuned' : 'Attune', () => {
          if (!attuneSigil(s, id)) return this.ctx.toast('Not while you are down there. Step back through a portal first.', '#9ab0d8');
          this.ctx.toast(`Attuned to the ${def.name}.`, '#b89ad8');
          this.commit('study');
        }, `small${on ? ' primary' : ''}`, on || locked),
      );
    });

    return h(
      'div',
      { class: 'pane frame' },
      h('h3', { text: 'Sigils' }),
      stoneRows.length ? h('div', { class: 'col' }, ...stoneRows) : null,
      rows.length
        ? h('div', { class: 'col' }, ...rows)
        : h('p', { class: 'dim', text: 'None inscribed. The stones are cut deep and rarely — the King keeps one, and the old wardens left the rest where they fell.' }),
      known.length
        ? h('p', { class: 'dim small', text: `You carry one at a time, cast with G or C. ${locked ? 'Attunement is fixed until you are back in town or a portal is open. ' : ''}${vigil ? `Warden's Vigil takes ${25 * vigil}% more off the cooldown on every kill, up to a fifth of it.` : "Warden's Vigil, on the Warden's board, shortens the cooldown with every kill."}` })
        : null,
    );
  }

  /**
   * The oath stone, above the tabs: a reward waiting to be chosen comes first,
   * and between delves, the oaths you can swear for the next one. One or none;
   * swearing again changes it, and it can be taken back until you descend.
   */
  private rewardPane(): HTMLElement[] {
    const s = this.s;
    const out: HTMLElement[] = [];
    const reward = s.oathReward;
    if (reward) {
      const picks = oathRewardPicks(s);
      this.oathPicks = this.oathPicks.filter((id) => reward.choices.includes(id));
      const learn = (ids: string[]) => {
        const chosen = ids.map(rewardChoice).filter((c) => !!c);
        if (!claimOathRewards(s, ids)) return;
        this.oathPicks = [];
        const spells = chosen.filter((c) => c.where === 'spell').length;
        const where = spells === chosen.length
          ? `Load ${chosen.length > 1 ? 'them' : 'it'} at the forge's Spells bench.`
          : spells ? 'Inscribe and load them at the forge.' : `Cut ${chosen.length > 1 ? 'them' : 'it'} into your gear at the forge.`;
        this.ctx.toast(`${chosen.map((c) => c.name).join(' and ')} learned. ${where}`, chosen[0]?.color);
        this.commit('study');
      };
      const kept = (reward.oaths ?? (reward.oath ? [reward.oath] : [])).map((id) => findOath(id)?.name).filter(Boolean);
      out.push(h(
        'div',
        { class: 'pane frame gold' },
        h('h3', { text: `Oath${kept.length === 1 ? '' : 's'} kept: ${kept.join(', ')}` }),
        h('p', { class: 'dim', text: `The old wardens paid a kept oath in knowledge. Choose ${picks > 1 ? `${picks} lessons` : 'one lesson'} to learn: an inscription is cut into your gear at the forge, a spell goes into your spellbook.` }),
        h('div', { class: 'col' }, ...reward.choices.map((id) => {
          const def = rewardChoice(id);
          if (!def) return null;
          const chosen = this.oathPicks.includes(id);
          return h(
            'div',
            { class: 'row repair-row' },
            h('div', { class: 'grow' },
              h('div', { style: `color:${def.color}`, text: `${chosen ? '✓ ' : ''}${def.name} · ${def.where}` }),
              bothRegisters(def.rule, def.detail, 'dim small'),
            ),
            picks === 1
              ? btn('Learn', () => learn([id]), 'small primary')
              : btn(chosen ? 'Chosen' : 'Choose', () => {
                if (chosen) this.oathPicks = this.oathPicks.filter((c) => c !== id);
                else if (this.oathPicks.length < picks) this.oathPicks = [...this.oathPicks, id];
                else return;
                audio.play('ui');
                this.render();
              }, chosen ? 'small primary' : 'small', !chosen && this.oathPicks.length >= picks),
          );
        })),
        picks > 1
          ? h('div', { class: 'row' },
            h('span', { class: 'dim small grow', text: `${this.oathPicks.length} of ${picks} chosen` }),
            btn(`Learn ${picks}`, () => learn(this.oathPicks), 'primary', this.oathPicks.length !== picks))
          : null,
      ));
    }
    return out;
  }

  /**
   * The panel that opens on Descend for a new delve: the Oath Stone and, once
   * the King has fallen, the Ashen Seals, with the way down at the bottom.
   * Swearing or setting re-renders the town with the panel still open; Not yet
   * (or a click outside, or Esc) closes it without descending.
   */
  private descendModal(): HTMLElement {
    const close = () => { this.descendOpen = false; audio.play('ui'); this.render(); };
    const wrap = h(
      'div',
      { class: 'forge-modal-wrap', onclick: close },
      h(
        'div',
        { class: 'modal frame forge-modal', onclick: (e: MouseEvent) => { e.stopPropagation(); } },
        h('h3', { text: 'Before you go down' }),
        this.oathStone(),
        sealsUnlocked(this.s) ? this.sealPane() : null,
        h('div', { class: 'row', style: 'justify-content:flex-end;gap:8px;margin-top:8px' },
          btn('Not yet', close, 'small'),
          btn('Descend', () => { this.descendOpen = false; this.ctx.descend(); }, 'primary big'),
        ),
      ),
    );
    wrap.tabIndex = -1;
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    queueMicrotask(() => wrap.querySelector<HTMLElement>('button.primary')?.focus());
    return wrap;
  }

  /** The Oath Stone: swear oaths for the next delve, or none. */
  private oathStone(): HTMLElement {
    const s = this.s;
    const sworn = pendingOaths(s);
    const today = todaysOaths(s);
    const picks = sworn.reduce((n, id) => n + OATH_PICKS[OATHS[id].tier], 0) + (sworn.length >= STACK_BONUS_AT ? STACK_BONUS : 0);
    return h(
      'div',
      { class: 'pane frame' },
      h('div', { class: 'pane-head' },
        h('h3', { text: 'The Oath Stone' }),
        helpButton('oaths', () => { audio.play('ui'); this.render(); }),
      ),
      helpBlock('oaths'),
      h('div', { class: 'col' }, ...today.map((id) => {
        const def = OATHS[id];
        const on = sworn.includes(id);
        return h(
          'div',
          { class: `row repair-row${on ? ' gold' : ''}` },
          h('div', { class: 'grow' },
            h('div', { style: `color:${def.color}`, text: `${def.name} · ${def.tier === 'hard' ? 'hard oath, learn two' : 'learn one'}${on ? ' · sworn' : ''}` }),
            h('div', { class: 'dim small', text: def.rule }),
            h('div', { class: 'small', text: def.objective }),
          ),
          btn(on ? 'Unswear' : 'Swear', () => {
            if (!toggleOath(s, id)) return this.ctx.toast('Choose what to learn from the last oaths first.', '#e8c060');
            this.ctx.toast(on ? `${def.name} unsworn.` : `You swear ${def.name}. It takes hold when you descend.`, def.color);
            this.commit('ui');
          }, `small${on ? '' : ' primary'}`),
        );
      })),
      sworn.length ? h('p', { class: 'small', style: 'color:#e0c060', text: `${sworn.length} sworn: keep them all and learn ${picks} lesson${picks === 1 ? '' : 's'}.` }) : null,
    );
  }

  /**
   * The Ashen Seals, once the King has fallen: stackable, stated complications
   * for the next delve, each paying more. Kept set between delves until you
   * change them, since the point is to climb.
   */
  private sealPane(): HTMLElement {
    const s = this.s;
    const on = validSeals(s.pendingSeals);
    const best = s.lifetime.bestSeals ?? 0;
    return h(
      'div',
      { class: 'pane frame' },
      h('h3', { text: 'The Ashen Seals' }),
      h('p', { class: 'dim small', text: `The King is dead, and the throne remembers. Set any number of Seals on your delves: each one is harder, and pays a quarter more renown and +${SEAL_FIND} loot find. ${best ? `Your record: the King slain under ${best} Seal${best === 1 ? '' : 's'}.` : 'Kill the King under Seals to set a record.'}` }),
      h('div', { class: 'col' }, ...SEAL_IDS.map((id) => {
        const def = SEALS[id];
        const set = on.includes(id);
        return h(
          'div',
          { class: `row repair-row${set ? ' gold' : ''}` },
          h('div', { class: 'grow' },
            h('div', { style: `color:${set ? '#e0c060' : '#c080ff'}`, text: def.name + (set ? ' · set' : '') }),
            h('div', { class: 'dim small', text: def.rule }),
          ),
          btn(set ? 'Break' : 'Set', () => {
            if (!toggleSeal(s, id)) return;
            this.commit('ui');
          }, `small${set ? '' : ' primary'}`),
        );
      })),
      on.length ? h('p', { class: 'small', style: 'color:#e0c060', text: `${on.length} Seal${on.length === 1 ? '' : 's'} set: +${Math.round(on.length * SEAL_RENOWN * 100)}% renown, +${on.length * SEAL_FIND} loot find.` }) : null,
    );
  }

  /**
   * The Inscribe bench: put a learned build property onto a piece of gear.
   * Each property lists only the gear that can take it, worn or stashed; the
   * choice is remembered per property while the screen is open.
   */
  private inscribeBench(): HTMLElement {
    const s = this.s;
    const known = (s.properties ?? []).map((id) => findProperty(id)).filter((d): d is PropertyDef => !!d);
    const rows = known.map((def) => {
      const targets = inscribeTargets(s, def.id);
      const chosen = targets.find((it) => it.uid === this.inscribeTarget[def.id]) ?? targets[0];
      const select = h('select', { attrs: { 'aria-label': `Item for ${def.name}` }, style: 'max-width:100%' }) as HTMLSelectElement;
      select.addEventListener('change', () => { this.inscribeTarget[def.id] = select.value; this.render(); });
      for (const it of targets) {
        const worn = EQUIP_SLOTS.some((slot) => s.equipment[slot]?.uid === it.uid);
        const current = findProperty(it.property);
        const o = document.createElement('option');
        o.value = it.uid;
        o.textContent = `${itemName(it)}${worn ? ' (worn)' : ''}${current ? ` · ${current.name}` : ''}`;
        o.selected = it.uid === chosen?.uid;
        select.append(o);
      }
      const already = chosen?.property === def.id;
      return h(
        'div',
        { class: 'row repair-row' },
        h('div', { class: 'grow' },
          h('div', { style: `color:${def.color}`, text: def.name }),
          bothRegisters(def.rule, def.detail, 'dim small'),
          targets.length ? select : h('div', { class: 'dim small', text: `Nothing you own can take it: ${def.slots.join(', ')} only.` }),
        ),
        btn(already ? 'Inscribed' : `Inscribe · ${gold(INSCRIBE_COST)}`, () => {
          if (!chosen) return;
          const r = inscribe(s, chosen.uid, def.id);
          if (r === 'gold') return this.ctx.toast(`It costs ${INSCRIBE_COST} gold.`, '#ff9070');
          if (r !== 'ok') return;
          this.ctx.toast(`${def.name} is cut into the ${itemName(chosen)}.`, def.color);
          this.commit('craft');
        }, 'small', !chosen || already || s.gold < INSCRIBE_COST),
      );
    });
    return h(
      'div',
      { class: 'pane frame' },
      h('h3', { text: 'Inscribe' }),
      rows.length
        ? h('div', { class: 'col' }, ...rows)
        : h('p', { class: 'dim', text: 'You know no inscriptions yet. They are learned, not found: an oath kept below is how the old wardens earned theirs.' }),
      rows.length ? h('p', { class: 'dim small', text: 'One inscription per item; inscribing again replaces it. Relics already carry their own.' }) : null,
    );
  }

  // ---------------------------------------------------------------------------
  // Guild
  // ---------------------------------------------------------------------------

  private guild(): HTMLElement {
    const s = this.s;
    const accepted = s.contracts.filter((c) => c.accepted).length;
    const cards = s.contracts.map((c) => {
      const done = c.accepted && isComplete(c, s.stash);
      let progress = '';
      if (c.kind === 'deliver') progress = c.category
        ? (done ? `${deliverCandidates(c, s.stash).length} suitable in stash` : `Most you hold of one: ${this.mostHeld(c)}/${c.qty}`)
        : `You have ${countOf(s.stash, 'material', c.materialId!)}/${c.qty}`;
      if (c.kind === 'gear') progress = `${gearCandidates(c, s.stash).length} suitable in stash`;
      if (c.kind === 'slay') progress = `${c.progress}/${c.count} slain`;
      if (c.kind === 'delve') progress = `Deepest this contract: ${c.progress}`;
      return h(
        'div',
        { class: `contract frame${done ? ' gold done' : ''}` },
        h('div', { class: 'who', text: `${c.giver} · ${done ? 'waiting for you' : `${c.daysLeft} day${c.daysLeft === 1 ? '' : 's'} left`}` }),
        h('div', { class: 'what', text: contractTitle(c) }),
        h('div', { class: 'reward', text: c.kind === 'gear' ? `From ${gold(c.reward.gold)} · ✦ ${c.reward.renown}, more for a better colour or quality` : c.kind === 'deliver' && c.category ? `From ${gold(c.reward.gold)} · ✦ ${c.reward.renown}, more for a better colour` : `${gold(c.reward.gold)} · ✦ ${c.reward.renown}` }),
        c.accepted ? h('div', { class: done ? 'green-t' : 'dim', text: progress }) : null,
        c.accepted && done && c.kind === 'gear' ? this.gearOffers(c) : null,
        c.accepted && done && c.kind === 'deliver' && c.category ? this.deliverOffers(c) : null,
        h(
          'div',
          { class: 'row' },
          !c.accepted ? btn('Accept', () => { c.accepted = true; this.commit(); }, 'small', accepted >= MAX_ACCEPTED) : null,
          c.accepted && c.kind !== 'gear' && !(c.kind === 'deliver' && c.category && done) ? btn('Turn in', () => this.turnIn(c.id), 'small primary', !done) : null,
          c.accepted ? btn('Abandon', () => { c.accepted = false; c.progress = 0; this.commit(); }, 'small') : null,
        ),
      );
    });
    return h(
      'div',
      {},
      h('p', { class: 'dim', style: 'margin-bottom:8px', text: `Up to ${MAX_ACCEPTED} contracts at a time. Slay and delve contracts only count once accepted. Gear and delivery contracts pay more for a better colour, and gear for a finer piece: you choose what to hand in. New work is posted each morning.` }),
      h('div', { class: 'contracts' }, ...cards),
    );
  }

  /**
   * The pieces a met gear contract would take, best pay first, each with what
   * it pays. Inscribed, crafted and relic pieces ask for a second tap, since
   * those are what a player is most likely to have meant to keep.
   */
  private gearOffers(c: Contract): HTMLElement {
    const offers = gearCandidates(c, this.s.stash)
      .map((it) => ({ it, pay: gearPay(c, it) }))
      .sort((a, b) => b.pay.gold - a.pay.gold);
    return h(
      'div',
      { class: 'offers' },
      ...offers.map(({ it, pay }) => {
        const keep = isKeepsake(it);
        const armed = this.handInArmed === it.uid;
        const why = it.uniqueId ? 'relic' : it.property ? 'inscribed' : 'crafted';
        return h(
          'div',
          { class: 'offer row' },
          itemSlot(it, { size: 32 }),
          h('div', { class: 'grow' },
            h('div', { style: `color:${rarityColor(it)}`, text: itemName(it) }),
            h('div', { class: 'small gold-t', text: `${gold(pay.gold)} · ✦ ${pay.renown}` }),
            h('div', { class: 'small dim', text: payWhy(pay.steps, it.quality ?? 1) }),
            keep ? h('div', { class: 'small red-t', text: armed ? `Hand in your ${why} piece?` : `Your ${why} piece` }) : null,
            btn(armed ? 'Yes, hand in' : 'Hand in', () => {
              if (keep && !armed) {
                this.handInArmed = it.uid;
                this.render();
                return;
              }
              this.handInArmed = null;
              this.turnIn(c.id, it.uid);
            }, `small${keep && !armed ? '' : ' primary'}`),
          ),
        );
      }),
    );
  }

  /** The materials a met category delivery could take, best pay first. */
  private deliverOffers(c: Contract): HTMLElement {
    const offers = deliverCandidates(c, this.s.stash)
      .map((x) => ({ ...x, pay: deliverPay(c, x.materialId) }))
      .sort((a, b) => b.pay.gold - a.pay.gold);
    return h(
      'div',
      { class: 'offers' },
      ...offers.map(({ materialId, owned, pay }) => {
        const mat = material(materialId);
        return h(
          'div',
          { class: 'offer row' },
          itemSlot({ uid: materialId, kind: 'material', ref: materialId, qty: owned }, { size: 32 }),
          h('div', { class: 'grow' },
            h('div', { style: `color:${RARITY_COLORS[mat.rarity]}`, text: `${c.qty} × ${mat.name}` }),
            h('div', { class: 'small gold-t', text: `${gold(pay.gold)} · ✦ ${pay.renown}` }),
            pay.steps ? h('div', { class: 'small dim', text: payWhy(pay.steps) }) : null,
            btn('Hand in', () => this.turnIn(c.id, materialId), 'small primary'),
          ),
        );
      }),
    );
  }

  /** The most of any one qualifying material held, for a delivery not yet met. */
  private mostHeld(c: Contract): number {
    return MATERIALS.filter((m) => m.category === c.category && RARITY_ORDER[m.rarity] >= RARITY_ORDER[c.minRarity ?? Rarity.Common])
      .reduce((n, m) => Math.max(n, countOf(this.s.stash, 'material', m.id)), 0);
  }

  private turnIn(id: string, pick?: string): void {
    const s = this.s;
    const c = s.contracts.find((x) => x.id === id);
    const paid = turnIn(s, id, pick);
    if (!c || !paid) return;
    this.ctx.toast(`${c.giver} pays ${gold(paid.gold)} and speaks well of you (+${paid.renown} renown).`, '#e8b84a');
    this.commit('gold');
  }

  // ---------------------------------------------------------------------------
  // Stash
  // ---------------------------------------------------------------------------

  /**
   * The pack you are filling: the live backpack if a run is open (you came
   * home through a portal), otherwise the loadout that becomes it on descent.
   */
  private get pack(): { c: Container; live: boolean } {
    const s = this.s;
    const live = !!s.run && s.run.outcome === 'active';
    return { c: live ? s.run!.backpack : syncLoadout(s), live };
  }

  /** Stash → pack, as much of the stack as there is room for. */
  private toPack(uid: string): void {
    const s = this.s;
    const { c } = this.pack;
    const it = findItem(s.stash, uid);
    if (!it) return;
    const room = roomFor(c, it);
    if (room <= 0) {
      this.ctx.toast('Your pack is full.', '#ff9070');
      return;
    }
    const moved = takeQty(s.stash, uid, Math.min(it.qty, room));
    if (!moved) return;
    const left = addItem(c, moved);
    if (left > 0) addItem(s.stash, { ...moved, qty: left });
    this.commit('pickup');
  }

  /** Pack → stash. The stash is unlimited, so this always works. */
  private toStash(uid: string): void {
    const { c } = this.pack;
    const it = removeItem(c, uid);
    if (!it) return;
    addItem(this.s.stash, it);
    this.commit('ui');
  }

  private packPane(): HTMLElement {
    const s = this.s;
    const { c, live } = this.pack;
    const grid = h('div', { class: 'grid-slots' });
    for (const it of c.items) {
      grid.append(
        itemSlot(it, {
          size: 44,
          tip: () => itemTooltip(it, { hint: 'Click to put it back in the stash' }),
          onclick: () => this.toStash(it.uid),
        }),
      );
    }
    const scrolls = () => {
      for (const it of [...s.stash.items]) {
        if (it.kind !== 'consumable' || !it.ref.startsWith('scroll_')) continue;
        if (freeSlots(this.pack.c) <= 0 && !canFit(this.pack.c, it)) continue;
        this.toPack(it.uid);
      }
    };
    return h(
      'div',
      { class: 'pane frame' },
      h(
        'div',
        { class: 'row' },
        h('h3', { text: `Pack (${c.items.length}/${c.capacity})` }),
        h(
          'div',
          { class: 'row right' },
          btn('Take scrolls', scrolls, 'small', !s.stash.items.some((i) => i.kind === 'consumable' && i.ref.startsWith('scroll_'))),
          btn('Stow all', () => {
            for (const it of [...c.items]) this.toStash(it.uid);
          }, 'small', !c.items.length),
        ),
      ),
      c.items.length ? grid : h('p', { class: 'dim', text: 'Empty. Pack identify and recall scrolls before you go down.' }),
      h('p', {
        class: 'dim small',
        text: live
          ? 'This is the pack on your back right now. Everything in it is lost if you die.'
          : 'This goes down with you. Everything in it is lost if you die — equipped gear always comes back.',
      }),
    );
  }

  private stash(): HTMLElement {
    const s = this.s;
    const eq = s.equipment;
    const doll = paperDoll(eq, (slot) => {
      unequipTo(eq, slot, s.stash);
      this.commit();
    });
    const filters: [typeof this.stashFilter, string][] = [['all', 'All'], ['gear', 'Gear'], ['materials', 'Materials'], ['other', 'Other']];
    const shown = s.stash.items.filter((i) =>
      this.stashFilter === 'all' ? true : this.stashFilter === 'gear' ? i.kind === 'equipment' : this.stashFilter === 'materials' ? i.kind === 'material' : i.kind === 'consumable' || i.kind === 'blueprint',
    );
    const packing = this.stashAction === 'pack';
    const grid = h('div', { class: 'grid-slots' });
    for (const it of shown) {
      const slot = defaultSlot(it, eq);
      // Only gear can be worn, so a click on anything else always packs it.
      const wears = !packing && it.kind === 'equipment';
      const unidGear = wears && it.identified === false;
      grid.append(
        itemSlot(it, {
          size: 44,
          tip: () => itemTooltip(it, { compare: slot ? eq[slot] : null, hint: unidGear ? 'Unidentified — see the appraiser under Sell' : wears ? 'Click to equip' : 'Click to move it into your pack' }),
          onclick: () => {
            if (wears) {
              const err = equipFrom(eq, s.stash, it.uid);
              if (err) this.ctx.toast(err, '#ff9070');
              this.commit();
            } else {
              this.toPack(it.uid);
            }
          },
        }),
      );
    }
    const modes: [typeof this.stashAction, string][] = [['equip', 'Equip'], ['pack', 'Pack']];
    return h(
      'div',
      { class: 'panes' },
      h(
        'div',
        { class: 'pane frame' },
        h(
          'div',
          { class: 'row' },
          h('h3', { text: `Stash (${s.stash.items.length})` }),
          h(
            'div',
            { class: 'row right' },
            ...filters.map(([f, l]) => btn(l, () => { this.stashFilter = f; this.commit(); }, `small${this.stashFilter === f ? ' primary' : ''}`)),
            btn('Sort', () => { sortContainer(s.stash); this.commit(); }, 'small'),
          ),
        ),
        h(
          'div',
          { class: 'row' },
          h('span', { class: 'dim small', text: 'Clicking gear:' }),
          ...modes.map(([m, l]) => btn(l, () => { this.stashAction = m; this.commit(); }, `small${this.stashAction === m ? ' primary' : ''}`)),
          h('span', { class: 'dim small', text: 'everything else always packs' }),
        ),
        shown.length ? grid : h('p', { class: 'dim', text: 'Empty.' }),
      ),
      h(
        'div',
        { class: 'pane-col' },
        this.packPane(),
        h('div', { class: 'pane frame' }, h('h3', { text: 'Equipped' }), doll, statSheet({ derived: derivePlayer(eq, s.meta, this.difficultyId) }), h('p', { class: 'dim small', text: 'Your equipped gear comes back even if you die. Your backpack does not.' })),
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // Warden (meta progression)
  // ---------------------------------------------------------------------------

  /**
   * The codex. Locked creatures show as silhouettes; field notes open the full
   * entry — resistances included, which is what tells you what to bring.
   *
   * The open entry doubles as an animation bench: every frame, tint and motion
   * the dungeon renderer can put a creature in is reproducible here, so new
   * sprites can be checked without hunting one down on a floor.
   */
  private bestiary(): HTMLElement {
    const toggle = h('div', { class: 'row', style: 'margin-bottom:8px' },
      ...([['creatures', 'Creatures'], ['relics', 'Relics']] as const).map(([id, label]) =>
        btn(label, () => { this.codex = id; this.commit(); }, `small${this.codex === id ? ' primary' : ''}`)));
    return h('div', {}, toggle, this.codex === 'relics' ? this.relics() : this.creatures());
  }

  /**
   * The relic half of the codex: the bespoke legendaries, what each one does,
   * and which of them this playthrough has actually turned up. An unfound relic
   * is a shape and a depth — enough to know something is missing, not enough to
   * know what. The dev bench below reveals one so a new icon and a new effect
   * can be read without going and finding it first.
   */
  private relics(): HTMLElement {
    const s = this.s;
    const seen = s.lifetime.uniquesSeen;
    const known = s.lifetime.uniquesKnown;
    const p = relicProgress(seen, known);
    const grid = h('div', { class: 'beast-grid' });
    for (const def of RELIC_ORDER) {
      const named = isNamed(known, def.id);
      const held = isFound(seen, def.id);
      const art = itemIcon(this.relicItem(def));
      grid.append(
        h(
          'div',
          {
            class: `beast${named ? '' : ' locked'}${this.relic === def.id ? ' on' : ''}`,
            onclick: () => {
              this.relic = this.relic === def.id ? null : def.id;
              this.commit();
            },
          },
          h('div', { class: 'beast-art' }, artImg(art.icon, art.ramp, 48)),
          h('span', { class: 'beast-name', text: named ? def.name : '???' }),
          h('span', { class: 'dim small', text: named
            ? (def.kind === 'tonic' ? 'Draught' : itemBase(def.baseId).name)
            : held ? 'unappraised' : `depth ${def.minDepth}+` }),
        ),
      );
    }
    const open = this.relic ? RELIC_ORDER.find((d) => d.id === this.relic) ?? null : null;
    return h(
      'div',
      { class: 'panes beast-panes' },
      h(
        'div',
        { class: 'col' },
        h('div', { class: 'row' },
          h('h3', { class: 'grow', text: 'Relics' }),
          h('span', { class: 'dim small', text: `${p.named} of ${p.total} named${p.found > p.named ? ` · ${p.found - p.named} carried, unappraised` : ''}` })),
        h('p', { class: 'dim small', style: 'margin-bottom:6px', text: 'There are no Legendaries but these. A page opens when the appraiser names one — carrying it is not the same as knowing it. The Ashen King always gives up one you have never held, until there are none left to give.' }),
        grid,
      ),
      open ? this.relicDetail(open) : h('div', { class: 'pane frame beast-detail' },
        h('p', { class: 'dim', text: 'Choose a relic to study it.' })),
    );
  }

  /**
   * A representative roll of one relic, for display only. Seeded off the id so
   * the codex shows the same numbers every time it is opened, and never spends
   * a draw from the run's own stream.
   */
  private relicItem(def: UniqueDef): Item {
    if (def.kind === 'tonic') return makeConsumable(def.baseId);
    return makeUnique(def, createRng(hashString(`codex:${def.id}`)), def.minDepth, true);
  }

  /**
   * How to see the numbers. A keyboard holds Shift; a touchscreen has no Shift,
   * so it gets a button that latches the same global flag.
   */
  private detailSwitch(): HTMLElement {
    if (!isTouchMode()) {
      return h('div', { class: 'tt-detail-hint' },
        h('span', { class: 'detail-hide', text: 'Hold Shift for exact numbers' }),
        h('span', { class: 'detail-only', text: 'Release Shift for plain words' }));
    }
    return h('div', { class: 'row', style: 'margin-top:6px' },
      btn('Numbers', () => { toggleDetailed(); audio.play('ui'); }, 'small'));
  }

  private relicDetail(def: UniqueDef): HTMLElement {
    const s = this.s;
    const seen = (s.lifetime.uniquesSeen ??= []);
    const known = (s.lifetime.uniquesKnown ??= []);
    const found = isNamed(known, def.id);
    const held = isFound(seen, def.id);
    const item = this.relicItem(def);
    const art = itemIcon(item);
    const stage = h('div', { class: found ? 'beast-stage' : 'beast-stage locked' }, artImg(art.icon, art.ramp, 128));

    // The same dev-only door the animation bench uses, for the same reason:
    // checking a new relic's art and its effect should not need a lucky drop.
    const bench = !import.meta.env.DEV ? null : h(
      'div',
      { class: 'beast-bench' },
      h('div', { class: 'row beast-row' },
        h('span', { class: 'dim small grow', text: 'Relic bench · dev build only' }),
        btn(found ? 'Relock' : 'Unlock', () => {
          if (found) {
            forgetRelic(seen, def.id);
            forgetRelicName(known, def.id);
          } else {
            findRelic(seen, def.id);
            nameRelic(known, def.id);
          }
          this.commit();
        }, 'small')),
      h('div', { class: 'dim small', text: `id ${def.id} · icon ${art.icon} · effect ${def.effect} · power ${def.power}` }),
    );

    return h(
      'div',
      { class: 'pane frame beast-detail' },
      h('h3', { style: `color:${RARITY_COLORS[Rarity.Legendary]}`, text: found ? def.name : '???' }),
      stage,
      found
        ? h('div', {},
            h('p', { class: 'small dim', text: def.kind === 'tonic'
              ? `Legendary draught · drunk in the dark · found from depth ${def.minDepth}`
              : `${material(def.materialId!).name} ${itemBase(def.baseId).name} · ${itemBase(def.baseId).slot} · found from depth ${def.minDepth}` }),
            // Plain words by default here too. The codex is a reference, but
            // it is read far more often than it is consulted, and an item that
            // leads with its arithmetic stops reading like an object.
            bothRegisters(def.rule, def.detail, 'tt-unique'),
            h('div', { class: 'tt-flavour', text: def.flavour }),
            this.detailSwitch(),
            h('div', { style: 'margin-top:6px', html: statLines(itemStats(item)).join('') }),
            h('p', { class: 'small dim', style: 'margin-top:6px', text: def.kind === 'tonic'
              ? `Worth about ${gold(itemValue(item))}. No merchant stocks it and no forge makes it.`
              : `A fair example rolls at about ${gold(itemValue(item))}. Every one of them differs — two ordinary affixes ride on top of the effect.` }),
          )
        : h('p', { class: 'dim', text: held
            ? 'You are carrying one. What it is, the appraiser will tell you.'
            : 'Something of this shape is down there. You have not held it.' }),
      bench,
    );
  }

  private creatures(): HTMLElement {
    const s = this.s;
    const p = bestiaryProgress(s.bestiary);
    const grid = h('div', { class: 'beast-grid' });
    for (const def of BESTIARY_ORDER) {
      const known = isKnown(s.bestiary, def.id);
      const seen = isSeen(s.bestiary, def.id);
      grid.append(
        h(
          'div',
          {
            class: `beast${known ? '' : ' locked'}${this.beast === def.id ? ' on' : ''}`,
            onclick: () => {
              this.beast = this.beast === def.id ? null : def.id;
              this.commit();
            },
          },
          h('div', { class: 'beast-art' }, artImg(`${def.sprite}_0`, undefined, 48)),
          h('span', { class: 'beast-name', text: known || seen ? def.name : '???' }),
          h('span', {
            class: 'dim small',
            text: known ? (def.minDepth === def.maxDepth ? `depth ${def.minDepth}` : `depth ${def.minDepth}–${def.maxDepth}`) : seen ? 'notes needed' : 'unrecorded',
          }),
        ),
      );
    }

    const open = this.beast ? BESTIARY_ORDER.find((d) => d.id === this.beast) ?? null : null;
    return h(
      'div',
      { class: 'panes beast-panes' },
      h(
        'div',
        { class: 'col' },
        h('div', { class: 'row' },
          h('h3', { class: 'grow', text: 'Codex' }),
          h('span', { class: 'dim small', text: `${p.known} of ${p.total} recorded · ${p.seen} met` })),
        h('p', { class: 'dim small', style: 'margin-bottom:6px', text: 'Field notes fall from the creature they describe and are read where they lie. A page you already have will not drop again.' }),
        grid,
      ),
      open ? this.beastDetail(open) : h('div', { class: 'pane frame beast-detail' },
        h('p', { class: 'dim', text: 'Choose a creature to study it.' })),
    );
  }

  private beastDetail(def: (typeof BESTIARY_ORDER)[number]): HTMLElement {
    const s = this.s;
    const known = isKnown(s.bestiary, def.id);
    const entry = bestiaryEntry(s.bestiary, def.id);
    const img = artImg(`${def.sprite}_0`, undefined, 128);
    // Undiscovered creatures are a shape and nothing else: no tint (which would
    // paint the model back in), no second frame (whose silhouette gives away
    // the attack), no motion. The bench comes with the notes.
    const stage = h('div', {
      class: known
        ? `beast-stage${this.beastBob && def.floats ? ' beast-floats' : ''} tint-${this.beastTint}`
        : 'beast-stage locked',
    }, img);

    // Drive the bench. 'play' alternates the two frames the renderer uses;
    // the fixed settings hold one so a single frame can be inspected.
    // 'block' holds the guard pose, which only shieldbearers have.
    if (known && this.beastFrame === 'play') {
      let on = false;
      this.beastTimer = window.setInterval(() => {
        on = !on;
        img.src = artUrl(`${def.sprite}_${on ? 'atk' : '0'}`);
      }, 620);
    } else if (known) {
      img.src = artUrl(`${def.sprite}_${this.beastFrame === 'atk' ? 'atk' : this.beastFrame === 'block' ? 'block' : '0'}`);
    }

    const pick = <T extends string>(label: string, value: T, options: [T, string][], set: (v: T) => void) =>
      h('div', { class: 'row beast-row' },
        h('span', { class: 'dim small beast-label', text: label }),
        ...options.map(([v, text]) =>
          btn(text, () => { set(v); this.commit(); }, `small${known && value === v ? ' primary' : ''}`, !known)));

    // The animation bench is a development tool, not part of the game: it is
    // built only under `vite dev` and the whole block is dropped from a
    // production bundle, since import.meta.env.DEV is replaced at build time.
    // Shieldbearers get a third frame for the guard; everyone else plays idle
    // and attack, which are the two frames the renderer uses.
    const frames: [typeof this.beastFrame, string][] = [['play', 'Play'], ['idle', 'Idle'], ['atk', 'Attack']];
    if (def.shield) frames.push(['block', 'Block']);
    const bench = !import.meta.env.DEV ? null : h(
      'div',
      { class: 'beast-bench' },
      h('div', { class: 'row beast-row' },
        h('span', { class: 'dim small grow', text: 'Animation bench · dev build only' }),
        btn(known ? 'Relock' : 'Unlock', () => {
          const e = (s.bestiary[def.id] ??= { kills: 0, deaths: 0, bestHit: 0, worstHit: 0, known: false });
          e.known = !known;
          this.commit();
        }, 'small')),
      pick('Frame', this.beastFrame, frames, (v) => { this.beastFrame = v; }),
      pick('Tint', this.beastTint, [['none', 'None'], ['hurt', 'Hurt'], ['windup', 'Wind-up'], ['dead', 'Death']], (v) => { this.beastTint = v; }),
      h('div', { class: 'row beast-row' },
        h('span', { class: 'dim small beast-label', text: 'Motion' }),
        btn(this.beastBob ? 'Hover on' : 'Hover off', () => { this.beastBob = !this.beastBob; this.commit(); }, 'small', !known),
        h('span', { class: 'dim small', text: def.floats ? 'this one floats' : 'walker — hover is cosmetic' })),
      h('div', { class: 'dim small', text: `sprite ${def.sprite} · scale ${def.scale} · windup ${def.windup}s · recovery ${def.recovery}s` }),
    );

    const resists = [...['blunt', 'slash', 'pierce'], ...ELEMENTS]
      .map((t) => [t, def.resist[t as keyof typeof def.resist] ?? 1] as const)
      .filter(([, v]) => v !== 1);

    const tally = h('div', { class: 'beast-tally' },
      h('span', {}, h('b', { text: String(entry.kills) }), h('span', { class: 'dim small', text: entry.kills === 1 ? ' slain' : ' slain' })),
      h('span', {}, h('b', { class: entry.deaths ? 'red-t' : '', text: String(entry.deaths) }), h('span', { class: 'dim small', text: entry.deaths === 1 ? ' death to it' : ' deaths to it' })),
      h('span', {}, h('b', { text: String(entry.bestHit) }), h('span', { class: 'dim small', text: ' best hit' })),
      h('span', {}, h('b', { class: entry.worstHit ? 'red-t' : '', text: String(entry.worstHit) }), h('span', { class: 'dim small', text: ' worst taken' })));

    return h(
      'div',
      { class: 'pane frame beast-detail' },
      h('h3', { text: known ? def.name : '???' }),
      stage,
      known
        ? h('div', {},
            h('p', { class: 'tt-desc', text: def.description }),
            tally,
            h('p', { class: 'small', text: `${def.hp} HP · ${def.attack} attack · ${def.defense} defense · deals ${def.damageType} · ${def.behavior}` }),
            h('p', { class: 'small dim', text: def.minDepth === def.maxDepth ? `Found on depth ${def.minDepth}.` : `Found on depths ${def.minDepth}–${def.maxDepth}.` }),
            resists.length
              ? h('div', { class: 'beast-resists' }, ...resists.map(([t, v]) =>
                  h('span', { class: `beast-resist ${v > 1 ? 'weak' : 'strong'}`, text: `${t} ×${v}` })))
              : h('p', { class: 'small dim', text: 'Nothing it fears, nothing it shrugs off.' }),
          )
        : h('p', { class: 'dim', text: 'Its field notes would tell you what it is and what it fears.' }),
      bench,
    );
  }

  private warden(): HTMLElement {
    const s = this.s;
    const cards = META_UPGRADES.map((u) => {
      const lvl = metaLevel(s.meta, u.id);
      const cost = nextCost(u, s.meta);
      return h(
        'div',
        { class: 'upgrade frame' },
        h('div', { class: 'row' }, h('span', { style: 'font-size:22px', text: u.name }), h('div', { class: 'pips right' }, ...u.costs.map((_, i) => h('i', { class: i < lvl ? 'on' : '' })))),
        h('div', { class: 'dim', text: u.description }),
        h(
          'div',
          { class: 'row' },
          cost === null
            ? h('span', { class: 'gold-t', text: 'Mastered' })
            : btn(`Train · ✦ ${cost}`, () => {
                s.renown -= cost;
                s.meta[u.id] = lvl + 1;
                this.ctx.toast(`${u.name} ${lvl + 1}.`, '#c080ff');
                this.commit('study');
              }, 'small primary', s.renown < cost),
        ),
      );
    });
    const L = s.lifetime;
    return h(
      'div',
      {},
      h('p', { class: 'dim', style: 'margin-bottom:8px', text: 'Renown is earned by coming home alive (deeper is better), by slaying the Ashen King, and by guild contracts.' }),
      h('div', { class: 'upgrades' }, ...cards),
      h(
        'div',
        { class: 'pane frame', style: 'margin-top:14px' },
        h('h3', { text: 'Chronicle' }),
        h('p', { text: `${L.runs} delves · ${L.extractions} returns · ${L.deaths} deaths · deepest ${L.bestDepth} · ${L.kills} slain · ${gold(L.goldEarned)} earned` }),
        h('p', { class: 'dim', text: `Hardest blow landed ${L.bestHit ?? 0} · hardest taken ${L.worstHit ?? 0}` }),
        h('div', { class: 'row', style: 'margin-top:8px' }, btn(this.confirmReset ? 'Really erase everything? Click again' : 'Start a new life', () => {
          if (!this.confirmReset) {
            this.confirmReset = true;
            this.render();
            return;
          }
          this.confirmReset = false;
          this.ctx.newGame();
        }, 'small danger')),
      ),
    );
  }
}

/** Why a contract offer pays what it does: colours above the ask, and a gear piece's quality. */
function payWhy(steps: number, quality?: number): string {
  const parts: string[] = [];
  if (steps) parts.push(`+${steps} colour${steps === 1 ? '' : 's'} ×${Math.pow(RARITY_STEP_PAY, steps).toFixed(2).replace(/0$/, '')}`);
  if (quality !== undefined) parts.push(`quality ${Math.round(quality * 100)}%`);
  return parts.join(' · ');
}
