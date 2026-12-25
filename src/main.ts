import './style.css';
import { createRng, randomSeed } from './core/rng';
import { DX, DY, turnRight } from './core/dir';
import { GameState, newGame } from './state/game-state';
import { SLOTS, Slot, clearSave, lastSlot, loadGame, renameSave, saveGame, isScratchMode, setLastSlot, setScratchMode } from './state/persistence';
import { displaySaveName, fallenRecord, sanitizeSaveName, serializeSave } from './state/save-format';
import { startRun, endRun, bankCarriedGold } from './systems/run';
import { biomeForFloor } from './data/biomes';
import { itemBase } from './data/items';
import { quirkDef } from './data/quirks';
import { findRite, type RiteDef } from './data/rites';
import { recogniseRite, type RiteGrade, type TracePoint } from './systems/rite-draw';
import { DODGE_STAMINA, World, WorldEvent } from './world/world';
import { DungeonRenderer } from './render/dungeon-renderer';
import { RiteFire } from './render/rite-fire';
import { createTitleDungeon } from './render/title-dungeon';
import { artUrl, loadArtOverrides } from './render/art-cache';
import { registerOfflineCache } from './pwa/register';
import { Hud } from './ui/hud';
import { DungeonOverlays } from './ui/dungeon-ui';
import { Town } from './ui/town';
import { summaryScreen, titleScreen } from './ui/screens';
import { DifficultyId, difficultyOf } from './data/difficulty';
import { AccountPanel } from './ui/account';
import { saveChooser } from './ui/save-chooser';
import { SlotView, slotPicker } from './ui/slots';
import { CloudSync } from './cloud/sync';
import { CloudFetch, CloudSave, deleteCloudSave, fetchCloudSave, fetchCloudSlots, uploadSave } from './cloud/cloud-save';
import { h, setTouchMode } from './ui/dom';
import { TouchControls, TouchMove, isTouchDevice } from './ui/touch';
import { sideMove, touchPrefs } from './ui/touch-prefs';
import { TiltStrafe, requestTilt, tiltNeedsPermission } from './ui/tilt';
import { OrientationGate, landscapeNow } from './ui/orientation-gate';
import { PointerLock } from './ui/pointer-lock';
import { FlickTurn, mousePrefs } from './ui/mouse-turn';
import { GamepadController, type PadContext } from './ui/gamepad';
import { FULLSCREEN_HELP, fullscreenSupported, isFullscreen, isStandalone, lockLandscape, mountFullscreenButton, wasButtonExit } from './ui/fullscreen';
import { APP_VERSION, BUILD_ID, markResumeAfterUpdate, newerBuild, reloadToLatest, shouldAttemptReload, takeResumeAfterUpdate } from './ui/update';
import { btn } from './ui/dom';
import { audio } from './audio/sfx';
import { closeSettings, isSettingsOpen, openSettings } from './ui/settings';
import { ReportSource } from './systems/bug-report';
import { snapshotScreen } from './ui/snapshot';
import { canSendReports, sendBugReport } from './cloud/bug-report';
import { cloudConfigured } from './cloud/supabase';
import { brightness, brightnessToPercent } from './render/brightness';
import { FixedClock, SIM_STEP, advance } from './core/fixed-clock';
import { RenderInterp } from './render/interp';

type Mode = 'title' | 'town' | 'dungeon' | 'summary';

const AMBIENT: Record<string, [number, number]> = { crypt: [55, 0.3], mines: [49, 0.5], caverns: [62, 0.75], sporegrove: [62, 0.75], throne: [41, 0.4] };

// --- State ---------------------------------------------------------------------
// The playthrough in front of the player. Each slot is a separate game with
// its own local key and its own cloud row.
let slot: Slot = lastSlot();
const loaded = loadGame(slot);
// Whether this browser already held progress for this slot decides, later,
// whether a cloud save is a question for the player or simply the only save
// there is.
let hadLocalSave = loaded !== null;
let state: GameState = loaded ?? newGame(createRng(randomSeed()));
let signedIn = false;
let cloudSlots = new Map<Slot, CloudFetch>();
let world: World | null = null;
let mode: Mode = 'title';
let titleDungeon: World | null = null;
let titleDrawAt = -Infinity;
let titleTime = 0;
let titleDirty = true;
let visualCapture = false;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
window.addEventListener('resize', () => { titleDirty = true; });
reducedMotion.addEventListener('change', () => { titleDirty = true; });
let saveTimer = 0;
// Next cave drip in the Sunken Catacombs. Reckoned in real seconds so the
// roof keeps dripping while a panel is open — ambience does not pause.
let dripTimer = 3;
let ending: { outcome: 'dead' | 'extracted'; t: number } | null = null;

// --- DOM -----------------------------------------------------------------------
registerOfflineCache();
const overrideCount = await loadArtOverrides();
if (overrideCount) console.info(`Loaded ${overrideCount} hand-drawn art override(s).`);

const app = document.getElementById('app')!;
document.documentElement.style.setProperty('--frame', `url(${artUrl('ui_frame')})`);
document.documentElement.style.setProperty('--frame-gold', `url(${artUrl('ui_frame_gold')})`);

const canvas = h('canvas', { attrs: { id: 'view' } });
app.append(canvas);
const pointerLock = new PointerLock(canvas);
const renderer = new DungeonRenderer(canvas);
// A watched drop is heard when it lands, not while it is still falling.
// Drops only ever fall in the catacombs (the pool clears on floor changes),
// so a landing always means water below — and it gets the wet impact voice,
// not the glassy distant plink.
renderer.onDripLand = () => {
  if (mode !== 'dungeon' || !world) return;
  if (!biomeForFloor(world.floor).flooded) return;
  audio.play('plop', {
    volume: 0.35 + Math.random() * 0.45,
    pan: Math.random() * 1.2 - 0.6,
    rate: 0.9 + Math.random() * 0.3,
  });
};
renderer.onLavaSound = ({ name, x, z }) => {
  if (mode !== 'dungeon' || !world || !biomeForFloor(world.floor).molten) return;
  const dx = x - renderer.camera.position.x, dz = z - renderer.camera.position.z;
  const distance = Math.hypot(dx, dz);
  const pan = (dx * Math.cos(world.anim.yaw) + dz * Math.sin(world.anim.yaw)) / Math.max(1, distance);
  audio.play(name, { volume: 0.75 / (1 + distance * 0.16), pan: pan * 0.8 });
};
const hud = new Hud(app, { interact: () => world?.interact(), flask: () => world?.sipFlask(), quick: (i) => world?.quickUse(i), reorderQuick: (from, to) => world?.moveQuick(from, to), settings: () => openDungeonSettings(), map: () => world && overlays.toggle('map', world) });

let touchMode = isTouchDevice();
let touchAttack = false;
/**
 * When a finger went down on the action button in front of a chest. A tap
 * opens it; holding past CHEST_HOLD_MS swings at it instead, which is how a
 * touch player tests a chest for a mimic the way a keyboard player just hits it.
 */
let chestPress: number | null = null;
const CHEST_HOLD_MS = 350;
setTouchMode(touchMode);
let stickDir: TouchMove | null = null;
/**
 * Moves held by touch sources, counted: the stick, an edge button and tilt can
 * ask for the same move at once, and letting go of one must not cancel the
 * others.
 */
const touchHeld = new Map<TouchMove, number>();
function touchHold(m: TouchMove, on: boolean): void {
  const n = (touchHeld.get(m) ?? 0) + (on ? 1 : -1);
  if (n > 0) {
    touchHeld.set(m, n);
    if (on && n === 1) world?.press(m);
    return;
  }
  touchHeld.delete(m);
  world?.release(m);
}
function clearTouchHolds(): void {
  touchHeld.clear();
  stickDir = null;
  tiltHeld = null;
}
const tilt = new TiltStrafe();
/** The move tilt is holding right now, so it can be let go when the roll or the pause changes. */
let tiltHeld: TouchMove | null = null;
/** True until play (re)starts: the first live frame after takes the phone's grip as level. */
let tiltIdle = true;
const touch = new TouchControls(app, {
  move: (d) => {
    if (stickDir) touchHold(stickDir, false);
    stickDir = d;
    if (d) touchHold(d, true);
  },
  side: (m, on) => touchHold(m, on),
  dodge: () => world?.dodge(),
  hurl: () => world?.hurl(),
  retrieve: (held) => world?.retrieve(held),
  sigil: () => world?.castSigil(),
  spell: () => world?.castSpell(),
  nextSpell: () => world?.nextSpell(),
  rite: () => {
    if (!world) return;
    if (world.riteDraw) world.endRiteDraw();
    else world.beginRiteDraw();
  },
  tap: () => {
    if (!world) return;
    if (world.contextAction().kind === 'interact') world.interact();
    else world.attack();
  },
  action: (on) => {
    if (!on) {
      touchAttack = false;
      if (chestPress !== null) {
        chestPress = null;
        world?.interact();
      }
      return;
    }
    if (!world) return;
    if (world.interactionHint() === 'Open chest') chestPress = performance.now();
    else if (world.contextAction().kind === 'interact') world.interact();
    else {
      touchAttack = true;
      world.attack();
    }
  },
  block: (on) => world?.setBlock(on),
  guardPending: (on) => world?.guardPending(on),
  open: (m) => world && overlays.toggle(m, world),
});
// Tilt follows its setting. iOS only lets a page read the sensor after asking
// from inside a tap, and forgets the answer on reload, so with tilt on the
// first touch of each visit asks again (no prompt once it has been granted).
tilt.enabled = touchPrefs.get().tilt;
tilt.sensitivity = touchPrefs.get().tiltSensitivity;
touchPrefs.onChange((p) => {
  tilt.enabled = p.tilt;
  tilt.sensitivity = p.tiltSensitivity;
});
if (tiltNeedsPermission()) {
  const ask = () => {
    window.removeEventListener('touchend', ask);
    if (touchPrefs.get().tilt) void requestTilt();
  };
  window.addEventListener('touchend', ask);
}
// Hybrid devices: switch to touch controls the first time a finger lands.
window.addEventListener('touchstart', () => {
  if (touchMode) return;
  touchMode = true;
  setTouchMode(true);
  touch.visible = mode === 'dungeon';
}, { passive: true });
const toastLayer = h('div', { class: 'layer', style: 'pointer-events:none' });
// The drawing surface stays square on every screen; its coordinates also serve the stick.
const riteSvg = h('div', { class: 'layer rite-layer' });
const ritePanel = h('div', { class: 'rite-panel' });
const riteTitle = h('strong', { class: 'rite-title' });
const riteHint = h('div', { class: 'rite-hint' });
const riteStatus = h('div', { class: 'rite-status' });
riteStatus.setAttribute('role', 'status');
const riteSurface = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
riteSurface.setAttribute('viewBox', '0 0 100 100');
riteSurface.setAttribute('class', 'rite-svg');
riteSurface.setAttribute('aria-label', 'Draw the rite mark');
const riteGuide = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
riteGuide.setAttribute('class', 'rite-guide');
// The stick's pen: where a controller trace is, or will start.
const ritePen = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
ritePen.setAttribute('class', 'rite-pen');
ritePen.setAttribute('r', '1.6');
riteSurface.append(riteGuide, ritePen);
// Every rite you know, as its mark: one tablet serves them all, so the drawing is the choice.
const riteLegend = h('div', { class: 'rite-legend' });
let riteLegendKey = '';
let ritePenAt: TracePoint | null = null;
let ritePointer: number | null = null;
let riteGradedPoints: readonly TracePoint[] | null = null;
let riteGradedTail: TracePoint | undefined;
let riteRead: { def: RiteDef; grade: RiteGrade } | undefined;
const retryRite = () => {
  if (world?.riteDraw) world.riteDraw.points = [];
};
ritePanel.append(riteTitle, riteHint, riteLegend, riteSurface, riteStatus,
  h('div', { class: 'rite-actions' },
    btn('Retry', retryRite),
    btn('Cast', () => world?.endRiteDraw()),
    btn('Cancel', () => world?.cancelRiteDraw())));
riteSvg.append(ritePanel);
riteSvg.hidden = true;
app.append(riteSvg);
// Fire survives the tablet closing for the cast ring or ash fizzle, without taking input.
const riteFire = new RiteFire();
const riteFireLayer = h('div', { class: 'layer rite-fire-layer' });
const riteFireCanvas = h('canvas', { class: 'rite-fire-canvas', attrs: { 'aria-hidden': 'true' } });
riteFireCanvas.width = riteFireCanvas.height = riteFire.size;
const riteFireContext = riteFireCanvas.getContext('2d')!;
const riteFireImage = riteFireContext.createImageData(riteFire.size, riteFire.size);
riteFireLayer.append(riteFireCanvas);
riteFireLayer.hidden = true;
app.append(riteFireLayer);
function renderRiteFire(dt: number): void {
  // Real time, clamped: a stalled or backgrounded tab must not fast-forward the fire.
  riteFire.update(Math.min(dt, 0.1), ritePointer !== null);
  riteFireLayer.hidden = !riteFire.visible;
  if (!riteFire.visible) return;
  riteFireImage.data.set(riteFire.pixels);
  riteFireContext.putImageData(riteFireImage, 0, 0);
}
// Keep all ritual gestures away from the dungeon's touch and combat controls.
riteSvg.addEventListener('pointerdown', (e) => e.stopPropagation());
function sampleRitePointer(e: PointerEvent): void {
  const r = riteSurface.getBoundingClientRect();
  if (!r.width || !r.height) return;
  world?.addRitePoint(
    Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
    Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
}
riteSurface.addEventListener('pointerdown', (e) => {
  if (!world?.riteDraw || ritePointer !== null || e.button !== 0) return;
  e.preventDefault();
  retryRite();
  ritePointer = e.pointerId;
  // A pointer already gone (a lightning tap, a touch the browser cancelled)
  // cannot be captured; the stroke still starts, it just is not held.
  try { riteSurface.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
  sampleRitePointer(e);
});
riteSurface.addEventListener('pointermove', (e) => {
  if (e.pointerId !== ritePointer) return;
  for (const point of e.getCoalescedEvents?.() ?? [e]) sampleRitePointer(point);
  sampleRitePointer(e);
});
riteSurface.addEventListener('pointerup', (e) => {
  if (e.pointerId !== ritePointer) return;
  sampleRitePointer(e);
  ritePointer = null;
});
riteSurface.addEventListener('lostpointercapture', () => { ritePointer = null; });
riteSurface.addEventListener('pointercancel', () => {
  ritePointer = null;
  retryRite();
});
/** Let go of the tablet pointer, if it holds one. */
function releaseRitePointer(): void {
  if (ritePointer !== null && riteSurface.hasPointerCapture(ritePointer)) riteSurface.releasePointerCapture(ritePointer);
  ritePointer = null;
}
/** Drop an open trace unpaid and put the tablet and its fire away: menus, pauses, lost focus. */
function closeRiteSurface(): void {
  world?.cancelRiteDraw();
  riteSvg.hidden = true;
  riteFire.reset();
  riteFireLayer.hidden = true;
  releaseRitePointer();
  riteFirePlaced = false;
  ritePenAt = null;
}
/** Whether the fire canvas sits on the open tablet: measured once per opening, not every frame. */
let riteFirePlaced = false;
window.addEventListener('resize', () => { riteFirePlaced = false; });
function markSvg(def: RiteDef): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  line.setAttribute('points', def.template.map(([x, y]) => `${x * 100},${y * 100}`).join(' '));
  line.setAttribute('stroke', def.color);
  svg.append(line);
  return svg;
}
function drawRiteTrace(w: World): void {
  const draw = w.riteDraw;
  riteSvg.hidden = !draw;
  if (!draw) {
    if (!riteFire.finishing) riteFire.reset();
    releaseRitePointer();
    riteFirePlaced = false;
    ritePenAt = null;
    return;
  }
  const defs = w.riteCandidates();
  if (!defs.length) return;
  const key = defs.map((d) => d.id).join();
  if (key !== riteLegendKey) {
    riteLegendKey = key;
    riteLegend.replaceChildren(...defs.map((d) => h('div', { class: 'rite-chip', attrs: { 'data-rite': d.id } }, markSvg(d), h('span', {}, d.short))));
    riteRead = undefined;
  }
  riteLegend.hidden = defs.length < 2;
  const tail = draw.points.at(-1);
  if (draw.points !== riteGradedPoints || tail !== riteGradedTail) {
    riteRead = draw.points.length >= 2 ? recogniseRite(draw.points, defs) : undefined;
    riteGradedPoints = draw.points;
    riteGradedTail = tail;
  }
  // The rite the stroke reads as: named, guided and burning in its colour as you draw.
  const lead = riteRead && riteRead.grade !== 'botch' ? riteRead.def : defs.length === 1 ? defs[0] : undefined;
  riteTitle.textContent = lead ? lead.name : 'Draw a rite you know';
  riteTitle.style.color = lead?.color ?? '';
  riteHint.textContent = defs.length > 1 ? 'Draw any mark below in one stroke. Release X or choose Cast.' : 'Draw the mark in one stroke. Release X or choose Cast.';
  riteGuide.setAttribute('points', lead ? lead.template.map(([x, y]) => `${x * 100},${y * 100}`).join(' ') : '');
  for (const chip of riteLegend.children) chip.classList.toggle('lead', (chip as HTMLElement).dataset.rite === lead?.id);
  if (lead && riteFire.rite !== lead.id) riteFire.setRite(lead);
  ritePen.style.display = ritePenAt ? '' : 'none';
  if (ritePenAt) {
    ritePen.setAttribute('cx', `${ritePenAt.x * 100}`);
    ritePen.setAttribute('cy', `${ritePenAt.y * 100}`);
  }
  riteFire.trace(draw.points);
  if (!riteFirePlaced) {
    const r = riteSurface.getBoundingClientRect(), parent = app.getBoundingClientRect();
    // Place the transparent canvas on the same square; it stays here when the panel closes.
    Object.assign(riteFireCanvas.style, { left: `${r.left - parent.left + 1}px`, top: `${r.top - parent.top + 1}px`, width: `${r.width - 2}px`, height: `${r.height - 2}px` });
    riteFirePlaced = r.width > 0;
  }
  const grade = riteRead?.grade ?? 'botch';
  riteStatus.textContent = draw.points.length < 2 ? (defs.length > 1 ? 'Start anywhere · Cancel costs nothing' : 'Start at either tip of the mark · Cancel costs nothing') :
    grade === 'full' ? 'The mark holds · Full power' : grade === 'weak' ? 'The mark flickers · Half power' : 'The mark is broken · Retry or risk the backlash';
  riteStatus.dataset.grade = draw.points.length < 2 ? '' : grade;
}
const screen = h('div', { class: 'layer' });
app.append(screen);
const overlays = new DungeonOverlays(app, (t, c) => hud.message(t, c), { settings: () => openDungeonSettings() });

// --- Gamepad (PC + mobile Bluetooth/USB controllers via the Gamepad API) ------
// One polling controller covers both: desktop browsers and mobile browsers
// expose paired pads through navigator.getGamepads(). Touch stays as-is.
function activeMenuRoot(): HTMLElement | null {
  const settings = document.querySelector('.settings-wrap .modal') as HTMLElement | null;
  if (settings) return settings;
  if (overlays.isOpen) return overlays.root;
  // Title / town / summary all render into `screen`.
  if (mode !== 'dungeon') return screen;
  return null;
}

function focusablesIn(root: HTMLElement): HTMLElement[] {
  const els = [...root.querySelectorAll<HTMLElement>('button:not(:disabled), .slot:not(.empty)')];
  return els.filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
}

function padMenuNav(dir: 'next' | 'prev'): boolean {
  const root = activeMenuRoot();
  if (!root) return false;
  const items = focusablesIn(root);
  if (!items.length) return false;
  const cur = document.activeElement as HTMLElement | null;
  const i = cur ? items.indexOf(cur) : -1;
  const next = i < 0 ? (dir === 'next' ? 0 : items.length - 1) : (i + (dir === 'next' ? 1 : -1) + items.length) % items.length;
  items[next].focus();
  try {
    items[next].scrollIntoView({ block: 'nearest' });
  } catch {
    // Headless DOM — focus is enough.
  }
  audio.play('ui');
  return true;
}

function padMenuActivate(): boolean {
  const root = activeMenuRoot();
  if (!root) return false;
  const cur = document.activeElement as HTMLElement | null;
  if (cur && root.contains(cur) && (cur.tagName === 'BUTTON' || cur.classList.contains('slot'))) {
    cur.click();
    return true;
  }
  // Nothing focused: focus the first control so the next press activates it.
  // Returns false so the loot panel can fall back to Take-all.
  const items = focusablesIn(root);
  if (items.length) items[0].focus();
  return false;
}

let padQuickIdx = 0;
const padCtx: PadContext = {
  paused: false,
  overlayOpen: false,
  contextKind: () => world?.contextAction().kind ?? 'attack',
  attack: () => world?.attack(),
  interact: () => world?.interact(),
  hurl: () => world?.hurl(),
  dodge: () => world?.dodge(),
  setRetrieve: (held) => world?.retrieve(held),
  setBlock: (on) => world?.setBlock(on),
  castSigil: () => world?.castSigil(),
  castSpell: () => world?.castSpell(),
  nextSpell: () => world?.nextSpell(),
  riteAvailable: () => !!world?.riteAvailable(),
  beginRite: () => !!world?.beginRiteDraw(),
  aimRite: (x, y) => { ritePenAt = { x, y }; },
  traceRite: (x, y) => { ritePenAt = { x, y }; world?.addRitePoint(x, y); },
  endRite: () => world?.endRiteDraw(),
  sipFlask: () => world?.sipFlask(),
  press: (m) => world?.press(m),
  release: (m) => world?.release(m),
  toggleInventory: () => {
    if (mode !== 'dungeon' || !world) return;
    overlays.toggle('inventory', world);
  },
  toggleMap: () => {
    if (mode !== 'dungeon' || !world) return;
    overlays.toggle('map', world);
  },
  toggleHelp: () => {
    if (mode !== 'dungeon' || !world) return;
    overlays.toggle('help', world);
  },
  takeAll: () => {
    overlays.takeAll();
  },
  closeOverlay: () => {
    if (isSettingsOpen()) closeSettings();
    else if (overlays.isOpen) overlays.close();
  },
  quickUseNext: () => {
    if (!world) return;
    const refs = world.quickRefs();
    for (let k = 0; k < 4; k++) {
      const i = (padQuickIdx + k) % 4;
      if (refs[i]) {
        padQuickIdx = (i + 1) % 4;
        world.quickUse(i);
        return;
      }
    }
  },
  menuNav: (dir) => padMenuNav(dir),
  menuActivate: () => padMenuActivate(),
};
const pad = new GamepadController(padCtx);
pad.onFirstSeen = () => {
  toast('Controller connected — left stick moves, A swings, LT blocks, Start pauses.', '#9ac0ff');
  audio.play('ui');
};
window.addEventListener('gamepadconnected', (e) => {
  audio.unlock();
  toast(`Controller connected${e.gamepad.id ? ` — ${e.gamepad.id.slice(0, 32)}` : ''}.`, '#9ac0ff');
});
window.addEventListener('gamepaddisconnected', () => {
  pad.reset();
  toast('Controller disconnected.', '#e8c060');
});
app.append(toastLayer);
// Always-available fullscreen toggle, pinned above every screen and panel.
// An installed app has none, and the gear takes the corner instead (has-fs).
const fsButton = mountFullscreenButton(
  app,
  () => toast(FULLSCREEN_HELP),
  () => toast('That is browser (F11) fullscreen — the button cannot leave it. Press F11.'),
);
document.body.classList.toggle('has-fs', !!fsButton);

// --- Updates (installed apps have no reload button) ----------------------------
// A new build re-downloads everything: hashed JS/CSS change filenames, the
// reload below busts the cached page URL, and unhashed art carries ?v=BUILD_ID.
// Out of a delve (town, title, run summary) the banner counts down and
// reloads by itself. In a delve it never does: it shrinks to a pill under the
// depth readout, and only a tap on it saves the delve, reloads, and opens the
// same slot straight back into the dungeon.
const AUTO_RELOAD_MS = 8000;
let pendingUpdate: string | null = null;
let autoUpdateTimer: number | null = null;
const updateBanner = h('div', { class: 'update-banner frame gold' });
updateBanner.hidden = true;
app.append(updateBanner);

function cancelAutoUpdate(): void {
  if (autoUpdateTimer !== null) {
    window.clearTimeout(autoUpdateTimer);
    autoUpdateTimer = null;
  }
}

/** Save, then load the new build. Guarded so a half-propagated deploy reloads once. */
function applyUpdate(id: string): void {
  if (!shouldAttemptReload(id)) return;
  commit();
  // A scratch game (dev lab) is never saved, so there is nothing to resume.
  if (mode === 'dungeon' && state.run?.outcome === 'active' && !isScratchMode()) markResumeAfterUpdate(slot);
  cancelAutoUpdate();
  void reloadToLatest(id);
}

function scheduleAutoUpdate(): void {
  cancelAutoUpdate();
  if (!pendingUpdate || mode === 'dungeon' || !shouldAttemptReload(pendingUpdate)) return;
  const id = pendingUpdate;
  autoUpdateTimer = window.setTimeout(() => applyUpdate(id), AUTO_RELOAD_MS);
}

function renderUpdateBanner(): void {
  const inDelve = mode === 'dungeon';
  updateBanner.hidden = !pendingUpdate;
  updateBanner.classList.toggle('in-delve', inDelve);
  if (!pendingUpdate) return;
  const id = pendingUpdate;
  if (inDelve) {
    // Never reloads by itself mid-fight: the player picks the moment.
    const b = btn('Update', () => applyUpdate(id), 'small primary');
    b.title = 'Saves your delve, loads the new version and puts you straight back where you stood';
    updateBanner.replaceChildren(h('span', { text: 'New version' }), b);
    return;
  }
  const secs = Math.ceil(AUTO_RELOAD_MS / 1000);
  updateBanner.replaceChildren(
    h('span', { text: `A new version is out — updating in ~${secs}s so you never play stale.` }),
    btn('Update now', () => applyUpdate(id), 'small primary'),
  );
}

async function checkForUpdate(): Promise<void> {
  const id = await newerBuild();
  if (!id) return;
  if (id === pendingUpdate) {
    // Still waiting out a run: keep the banner, (re)arm the timer if safe now.
    if (mode !== 'dungeon') scheduleAutoUpdate();
    return;
  }
  pendingUpdate = id;
  renderUpdateBanner();
  if (mode !== 'dungeon') scheduleAutoUpdate();
}

/** Settings → Report a bug, from wherever settings opens. */
const bugReport = {
  source: (): ReportSource => ({
    mode,
    state,
    world,
    townTab: mode === 'town' ? town.tab : undefined,
    device: {
      version: APP_VERSION,
      build: BUILD_ID,
      userAgent: navigator.userAgent,
      viewport: `${innerWidth}×${innerHeight} @${Math.round(devicePixelRatio * 100) / 100}x`,
      touch: touchMode,
      brightness: brightnessToPercent(brightness.get()),
    },
  }),
  // The 3D frame is copied now, inside the click; the UI over it is drawn
  // after, leaving out the settings modal the report lives in.
  screenshot: () => snapshotScreen(app, mode === 'dungeon' && world ? renderer.captureFrame(world) : null, '.settings-wrap'),
  // Only where cloud saves exist at all; otherwise there is nothing to sign in to.
  direct: cloudConfigured() ? { available: canSendReports, send: sendBugReport } : undefined,
};

const town = new Town(screen, {
  report: bugReport,
  state: () => state,
  save: () => commit(),
  descend: () => enterDungeon(),
  mainMenu: () => leaveToTitle(),
  // Deferred: the panel is created below, after the town it renders into.
  account: () => account.el,
  accountSummary: () => account.summary,
  newGame: () => {
    clearSave(slot);
    state = newGame(createRng(randomSeed()));
    hadLocalSave = true;
    commit();
    // A reset has to reach the server. Otherwise the old snapshot is still up
    // there, with a higher generation, ready to come back on the next reload.
    flushSync();
    town.tab = 'market';
    town.render();
  },
  toast,
});

/**
 * Save locally, then let the cloud catch up in its own time. Every existing
 * save point goes through here, so marking the snapshot dirty can never be
 * forgotten, and a cloud failure can never stop a local save from landing.
 */
/**
 * The current slot was deleted from the title screen. Nothing may be written
 * back to it until a slot is entered again — otherwise the next autosave or
 * unload would resurrect a fresh game in the slot just emptied.
 */
let slotDeleted = false;

function commit(): void {
  // A dev room's throwaway game (see `enterScratch`) must never reach a slot.
  if (isScratchMode() || slotDeleted) return;
  saveGame(state, slot);
  hadLocalSave = true;
  sync.touch();
}

/** Never push a scratch game to the cloud either. */
function flushSync(): void {
  if (!isScratchMode()) sync.flush();
}

/** A passing message at the top. With `href` it is a link: tappable, and it stays up longer. */
function toast(text: string, color = '#e8dcc4', href?: string): void {
  const style = `position:absolute;left:50%;top:${14 + toastLayer.childElementCount * 30}px;transform:translateX(-50%);color:${color};` +
    'font-size:clamp(15px,2.4vw,22px);text-shadow:0 2px 0 #000,0 0 8px #000;background:#0e0c10ee;padding:2px 12px;border:1px solid #2a2430;' +
    'max-width:92vw;width:max-content;text-align:center;z-index:9;transition:opacity .5s';
  // The layer ignores the pointer so toasts never eat a swing; a link toast
  // opts back in for itself alone.
  const el = href
    ? h('a', { text: `${text} ↗`, style: `${style};pointer-events:auto;cursor:pointer;text-decoration:underline`, attrs: { href, target: '_blank', rel: 'noopener' } })
    : h('div', { text, style });
  toastLayer.append(el);
  const life = Math.max(href ? 6000 : 2200, text.length * 55);
  setTimeout(() => (el.style.opacity = '0'), life);
  setTimeout(() => el.remove(), life + 600);
}

/**
 * Settings outside Bleakmere: audio + login only. Difficulty can only be
 * changed from Bleakmere, between delves — never here, never mid-run.
 */
function openDungeonSettings(): void {
  openSettings({
    state: () => state,
    save: () => commit(),
    toast,
    account: () => account.el,
    onClose: () => undefined,
    showDifficulty: false,
    report: bugReport,
    mainMenu: {
      go: () => leaveToTitle(),
      note: 'Your delve is saved as it stands. Resume delve on this slot picks it up where you left it.',
    },
  });
}

/**
 * Settings → Back to main menu, from town or mid-delve. Saves first; a delve
 * in progress stays open in the save, the same as closing the app, and the
 * slot's Resume delve drops you back on the tile you left.
 */
function leaveToTitle(): void {
  commit();
  flushSync();
  world = null;
  ending = null;
  audio.stopAmbient();
  audio.stopRag();
  enterTitle();
}

/** Same restriction on the title screen: sound and saves, no difficulty. */
function openTitleSettings(): void {
  openSettings({
    state: () => state,
    save: () => commit(),
    toast,
    account: () => account.el,
    onClose: () => enterTitle(),
    showDifficulty: false,
    report: bugReport,
  });
}

// --- Modes ---------------------------------------------------------------------
function show(m: Mode): void {
  mode = m;
  hud.visible = m === 'dungeon';
  touch.visible = m === 'dungeon' && touchMode;
  touchAttack = false;
  chestPress = null;
  clearTouchHolds();
  tiltIdle = true;
  pad.reset();
  canvas.style.visibility = m === 'dungeon' || m === 'title' ? 'visible' : 'hidden';
  canvas.classList.toggle('title-view', m === 'title');
  // Menus need the cursor back and cannot carry a ritual surface with them.
  if (m !== 'dungeon') {
    pointerLock.release();
    closeRiteSurface();
  }
  if (m === 'title') {
    titleDirty = true;
    renderer.deathFade = 0;
  }
  town.visible = m === 'town';
  if (m !== 'dungeon') overlays.close();
  renderUpdateBanner();
  // Leaving a run with an update waiting: the save already landed (commit on
  // floor/end/portal), so roll into the new build without asking again.
  if (m === 'dungeon') cancelAutoUpdate();
  else if (pendingUpdate) scheduleAutoUpdate();
}

const sync = new CloudSync({
  state: () => state,
  slot: () => slot,
  hasLocalSave: () => hadLocalSave,
  onStatus: (_status, text) => account.setNote(text),
  onConflict: () => void raiseConflict(),
});

// One panel for the life of the page: it holds the auth subscription and the
// stage of a half-finished sign-in, neither of which should be thrown away
// every time the title screen is rebuilt.
const account = new AccountPanel({
  onSignedIn: () => void afterSignIn(),
  onSignedOut: () => {
    signedIn = false;
    cloudSlots = new Map();
    sync.reset();
    dismissChooser();
    pendingChoice = null;
    if (mode === 'title') enterTitle();
  },
});

/**
 * A session arrived. Learn what is in each slot so the title can show it, then
 * settle the slot actually being played.
 */
async function afterSignIn(): Promise<void> {
  signedIn = true;
  try {
    cloudSlots = await fetchCloudSlots();
  } catch {
    cloudSlots = new Map();
  }
  if (mode === 'title') enterTitle();
  else await reconcile();
}

/** A cloud save waiting for the player to choose, once it is safe to ask. */
let pendingChoice: CloudSave | null = null;

/**
 * A conflict found while playing rather than at sign-in. Uploads are already
 * barred at this point, so the only thing missing is the other candidate.
 */
async function raiseConflict(): Promise<void> {
  if (pendingChoice) return;
  try {
    const found = await fetchCloudSave(slot);
    if (found.kind === 'save') {
      pendingChoice = found.save;
      askAboutSaves();
    }
  } catch {
    // Offline. The conflict is still blocking uploads and will resurface.
  }
}
let chooserEl: HTMLElement | null = null;

async function reconcile(): Promise<void> {
  if (!signedIn) return;
  const result = await sync.begin();
  if (result.kind === 'take-cloud') {
    // The one cloud save that may interrupt a delve: this hero already died
    // elsewhere, so the run in front of the player is on borrowed time.
    if (world && fallenRecord(result.save.state)) {
      world = null;
      ending = null;
      audio.stopAmbient();
      audio.stopRag();
    }
    installCloud(result.save);
  }
  else if (result.kind === 'choose') {
    pendingChoice = result.save;
    askAboutSaves();
  }
}

/**
 * Ask which save to keep — but only from town or the title screen. A `World`
 * holds direct references to the running `GameState`, so replacing it mid-delve
 * would tear the run in half. The question simply waits.
 */
function askAboutSaves(): void {
  if (!pendingChoice || chooserEl || world || mode === 'dungeon') return;
  const cloud = pendingChoice;
  // A fallen Hardcore hero is never a choice: the grave wins, from either side.
  const cloudFallen = !!fallenRecord(cloud.state);
  if (cloud.saveId === state.saveId && cloudFallen !== !!fallenRecord(state)) {
    pendingChoice = null;
    if (cloudFallen) installCloud(cloud);
    else void sync.keepLocal();
    return;
  }
  chooserEl = saveChooser({
    local: state,
    cloud: cloud.state,
    cloudUpdatedAt: cloud.updatedAt,
    onKeepLocal: () => {
      dismissChooser();
      pendingChoice = null;
      void sync.keepLocal();
    },
    onTakeCloud: () => {
      dismissChooser();
      pendingChoice = null;
      installCloud(cloud);
    },
    // Offline for now: nothing is uploaded and nothing is replaced. The
    // question comes back the next time town or the title is reached.
    onDismiss: () => dismissChooser(),
  });
  app.append(chooserEl);
}

function dismissChooser(): void {
  chooserEl?.remove();
  chooserEl = null;
}

/** Adopt the cloud snapshot as the game being played. Never during a run. */
function installCloud(save: CloudSave): void {
  if (world) return;
  slot = save.slot;
  setLastSlot(slot);
  state = save.state;
  hadLocalSave = true;
  slotDeleted = false;
  // Adopting a cloud save also leaves the scratch game behind, if we were in one.
  setScratchMode(false);
  saveGame(state, slot);
  cloudSlots.set(save.slot, { kind: 'save', save });
  sync.adopt(save);
  // A snapshot taken mid-delve resumes in the dungeon, never in town: arriving
  // in Bleakmere with a run open is a free portal trip — stash, market and all.
  if (state.run?.outcome === 'active') {
    enterDungeon();
    toast('Cloud save loaded.', '#9ac0ff');
    return;
  }
  // The other device buried this hero. Nothing here can be played.
  if (settleInterruptedDeath() || state.fallen) {
    enterTitle();
    toast('This hero fell on another device. Hardcore saves have one life.', '#e08080');
    return;
  }
  if (mode === 'town') {
    town.tab = 'stash';
    town.render();
  } else {
    enterTitle();
  }
  toast('Cloud save loaded.', '#9ac0ff');
}

function slotViews(): SlotView[] {
  return SLOTS.map((n) => {
    const found = cloudSlots.get(n);
    return {
      slot: n,
      local: loadGame(n),
      cloud: found?.kind === 'save' ? found.save : null,
      cloudUnreadable: found?.kind === 'incompatible',
    };
  });
}

/**
 * The dev-only door to the throne room. `import.meta.env.DEV` is replaced with
 * `false` at build time, so this collapses to `null` and the button does not
 * exist in a real build — the same trick the animation bench in town uses.
 */
function devTitleTools(): HTMLElement | null {
  if (!import.meta.env.DEV) return null;
  return h(
    'div',
    { class: 'dev-tools' },
    h('span', { class: 'dim small grow', text: 'Dev build only' }),
    btn('Art sheet', () => void openArtSheet(), 'small'),
    btn('Lab', () => void enterLabArena(), 'small primary'),
    btn('Fight the King', () => void enterBossArena(), 'small'),
    btn('Melee', () => void enterMeleeRoom(), 'small'),
    btn('Archers', () => void enterArcherRoom(), 'small'),
  );
}

/**
 * The art sheet, on F2 from anywhere. Dynamically imported behind the same
 * `import.meta.env.DEV` guard as the boss arena, so the tool and its styles
 * are dropped from a real build.
 */
async function openArtSheet(): Promise<void> {
  if (!import.meta.env.DEV) return;
  const { toggleArtSheet } = await import('./dev/art-sheet');
  toggleArtSheet(app);
}

function enterTitle(): void {
  closeSettings();
  show('title');
  titleDungeon ??= createTitleDungeon();
  screen.replaceChildren(titleScreen(slotPicker(slotViews(), enterSlot, {
    onRename: (n, name) => void renameSlot(n, name),
    onDelete: (n) => void deleteSlot(n),
  }), `v${APP_VERSION} (${BUILD_ID})`, account.el, devTitleTools(), () => openTitleSettings(), biomeForFloor(titleDungeon.floor).name));
  askAboutSaves();
}

/**
 * Rename the save in a slot. The name travels with the save like any other
 * field, so the ordinary upload path carries it to the cloud — except a slot
 * that is not being played has no sync coordinator watching it, and its
 * renamed snapshot is pushed directly at the generation already known.
 */
async function renameSlot(n: Slot, name: string): Promise<void> {
  const clean = sanitizeSaveName(name);
  // What the card was showing: the local game first, the cloud one otherwise.
  const found = cloudSlots.get(n);
  const cloudSave = found?.kind === 'save' ? found.save : null;
  let base = renameSave(n, clean);
  if (!base) {
    if (!cloudSave) return;
    // A slot that lives only in the cloud: bring it down, name it, keep it.
    base = cloudSave.state;
    base.name = clean;
    saveGame(base, n);
  }
  if (n === slot) {
    state.name = clean;
    commit();
  } else if (signedIn && cloudSave) {
    try {
      const res = await uploadSave(cloudSave.slot, base, cloudSave.generation);
      if (res.status === 'ok' || res.status === 'unchanged') {
        cloudSlots.set(cloudSave.slot, {
          kind: 'save',
          save: { ...cloudSave, state: base, generation: res.generation, updatedAt: res.updatedAt, raw: serializeSave(base) },
        });
      }
    } catch {
      // Offline. The renamed save is on this device and goes up the next time
      // the slot is played and sync runs.
    }
  }
  enterTitle();
  toast(clean ? `Save named "${clean}".` : `Back to Slot ${n}.`, '#9ac0ff');
}

/**
 * Delete the save in a slot, on this device and in the cloud. Only the
 * playthrough the card was showing goes: a different game shadowed in the
 * same cloud slot is left alone.
 */
async function deleteSlot(n: Slot): Promise<void> {
  const local = loadGame(n);
  const found = cloudSlots.get(n);
  const cloudSave = found?.kind === 'save' ? found.save : null;
  if (!local && !cloudSave) return;
  const saveId = local?.saveId ?? cloudSave?.saveId ?? null;
  clearSave(n);
  // The same playthrough can surface under another slot number when devices
  // file it differently; drop every cached sighting so no ghost card remains.
  if (saveId) {
    for (const [key, entry] of cloudSlots) {
      if (entry.kind === 'save' && entry.save.saveId === saveId) cloudSlots.delete(key);
    }
  } else {
    cloudSlots.delete(n);
  }
  if (signedIn) {
    try {
      await deleteCloudSave(n, saveId);
    } catch {
      toast('Deleted on this device. The cloud copy stays until you are back online.', '#e8c060');
    }
  }
  if (n === slot) {
    // The game in front of the player is gone: forget it, or the next
    // autosave would write it straight back into the emptied slot.
    state = newGame(createRng(randomSeed()));
    hadLocalSave = false;
    slotDeleted = true;
    sync.switchSlot();
    dismissChooser();
    pendingChoice = null;
  } else if (pendingChoice && saveId && pendingChoice.saveId === saveId) {
    dismissChooser();
    pendingChoice = null;
  }
  enterTitle();
  toast(`Slot ${n} deleted.`, '#e08080');
}

/**
 * Open a playthrough. Everything that describes one game — the state, whether
 * this device had it, and the cloud generation the coordinator is replacing —
 * belongs to the slot, so all of it is swapped here and nowhere else.
 */
function enterSlot(n: Slot, difficulty?: DifficultyId): void {
  audio.unlock();
  audio.play('ui');
  // On phones and tablets, starting the game is the gesture that takes us fullscreen.
  if (touchMode && fullscreenSupported() && !isStandalone() && !isFullscreen()) void landscapeNow();

  slot = n;
  setLastSlot(n);
  sync.switchSlot();
  dismissChooser();
  pendingChoice = null;
  slotDeleted = false;

  const existing = loadGame(n);
  hadLocalSave = existing !== null;
  state = existing ?? newGame(createRng(randomSeed()));
  // Only a brand-new game takes the difficulty from the card. An existing save
  // carries its own, and the card offers no choice over it.
  if (!existing && difficulty) state.difficulty = difficulty;
  // A slot that only exists in the cloud is settled by reconcile() below, which
  // is why nothing is written here for an empty one until then.
  if (existing) commit();

  // A dead Hardcore hero is not playable. The card offers no way in, but a
  // death interrupted mid-fade is only discovered here.
  if (settleInterruptedDeath() || state.fallen) {
    enterTitle();
    toast(`${displaySaveName(state.name, n)} has fallen. Hardcore saves have one life.`, '#e08080');
    return;
  }

  // A save taken mid-delve resumes in the dungeon, never in town. Landing in
  // Bleakmere with a run open is a free town portal: the stash, the market and
  // the forge are all reachable with the backpack still on, so anything carried
  // can be made safe before the delve gets dangerous.
  if (state.run?.outcome === 'active') {
    enterDungeon();
  } else {
    enterTown();
  }
  void reconcile();
}

function enterTown(): void {
  closeSettings();
  audio.stopAmbient();
  audio.stopRag();
  screen.replaceChildren(town.root);
  show('town');
  town.render();
  askAboutSaves();
}

function startAmbient(): void {
  if (!world) return;
  // The Silent Picture plays instead of the dungeon, not over it: the drone
  // and the piano together sound like two rooms at once.
  const quirk = quirkDef(world.floor.quirk);
  if (quirk?.rag) {
    audio.stopAmbient();
    audio.startRag(quirk.timeScale);
    return;
  }
  audio.stopRag();
  const [hz, br] = AMBIENT[biomeForFloor(world.floor).id] ?? [50, 0.4];
  audio.startAmbient(hz, br);
}

function enterDungeon(): void {
  closeSettings();
  if (fallenRecord(state)) {
    settleInterruptedDeath();
    enterTitle();
    return;
  }
  audio.unlock();
  if (!state.run || state.run.outcome !== 'active') startRun(state);
  const portal = state.run!.portal;
  if (portal) {
    // Back out the way you came, onto the portal's own tile, and it collapses.
    state.run!.depth = portal.depth;
    state.run!.player.x = portal.x;
    state.run!.player.y = portal.y;
  }
  world = new World(state);
  if (portal) world.closeTownPortal();
  renderer.deathFade = 0;
  ending = null;
  hud.clearLog();
  screen.replaceChildren();
  show('dungeon');
  renderer.resize();
  commit();
  startAmbient();
  hud.message(`Depth ${world.run.depth} — ${biomeForFloor(world.floor).name}. The torch gutters.`, '#d8c8a8');
  if (portal) hud.message('The portal closes behind you.', '#9ac0ff');
  if (state.lifetime.runs <= 1) {
    hud.message(
      touchMode
        ? `Drag up/down to walk, left/right to ${touchPrefs.get().padSwipe === 'strafe' ? 'strafe' : 'turn'}. Tap the right side to swing or loot, the left side to block. Get the loot back up the stairs.`
        : 'Press Esc for controls. Find loot, then get it back up the stairs.',
      '#a0a090',
    );
  }
}

/** Through a town portal: the run stays open and the portal stays put. */
function returnToTown(): void {
  const banked = bankCarriedGold(state);
  commit();
  flushSync();
  world = null;
  audio.stopAmbient();
  audio.stopRag();
  town.tab = 'stash';
  enterTown();
  toast(banked > 0 ? `Home through the portal. ${banked} gold banked.` : 'Home through the portal.', '#9ac0ff');
}

function finishRun(outcome: 'dead' | 'extracted'): void {
  closeSettings();
  const summary = endRun(state, outcome);
  commit();
  flushSync();
  world = null;
  audio.stopAmbient();
  audio.stopRag();
  show('summary');
  // A fallen Hardcore hero has no town to go back to: the save is a headstone.
  screen.replaceChildren(summaryScreen(summary, () => (state.fallen ? enterTitle() : enterTown())));
}

/**
 * A Hardcore death that the page closed on before the results screen: the
 * World had already marked the run dead and saved, but `endRun` never ran.
 * Settle it now, so reloading during the death fade cannot bring the hero back.
 */
function settleInterruptedDeath(): boolean {
  const run = state.run;
  if (!run || run.outcome !== 'dead' || state.fallen) return false;
  if (!difficultyOf(run.difficulty ?? state.difficulty).oneLife) return false;
  endRun(state, 'dead');
  commit();
  return true;
}

// --- World events --------------------------------------------------------------
function handle(ev: WorldEvent): void {
  const w = world!;
  switch (ev.type) {
    case 'msg':
      hud.message(ev.text, ev.color);
      break;
    case 'sfx': {
      if (ev.x === undefined || ev.y === undefined) {
        audio.play(ev.name);
        break;
      }
      const dx = ev.x - w.player.x, dy = ev.y - w.player.y;
      const dist = Math.hypot(dx, dy);
      const r = turnRight(w.player.facing);
      const pan = dist > 0 ? (dx * DX[r] + dy * DY[r]) / dist : 0;
      audio.play(ev.name, { pan: pan * 0.8, volume: 1 / (1 + dist * 0.3) });
      break;
    }
    case 'hurt':
      renderer.onHurt(ev.amount, ev.blocked);
      pad.rumble(ev.blocked ? 0.35 : 0.7, ev.blocked ? 80 : 160);
      break;
    case 'float':
      hud.float(ev.x, ev.y, ev.text, ev.color);
      break;
    case 'shake':
      renderer.onShake(ev.amount);
      break;
    case 'rite':
      if (mode === 'dungeon' && !overlays.isOpen && !isSettingsOpen() && !gate.blocked) riteFire.finish(ev.points, ev.grade, findRite(ev.rite));
      break;
    case 'sigil':
      renderer.onSigil(ev.r, ev.g, ev.b, ev.strength);
      break;
    case 'loot':
      overlays.open('loot', w, ev.pickupId);
      break;
    case 'floor':
      commit();
      flushSync();
      startAmbient();
      break;
    case 'end':
      ending = { outcome: ev.outcome, t: 0 };
      commit();
      break;
    case 'secret':
      break;
    case 'fork':
      overlays.open('fork', w);
      break;
    case 'town':
      returnToTown();
      break;
    case 'trap':
      renderer?.onTrap(ev.id);
      break;
  }
}

// --- Loop ------------------------------------------------------------------------
let last = performance.now();
/** The dungeon's fixed-step clock, the world it is stepping, and the blend the renderer draws through. */
const simClock = new FixedClock();
let simWorld: World | null = null;
const interp = new RenderInterp();
function frame(now: number): void {
  if (import.meta.env.DEV && visualCapture) {
    const captureWorld = mode === 'title' ? titleDungeon : world;
    if (captureWorld) renderer.render(captureWorld, 0, mode !== 'title');
    requestAnimationFrame(frame);
    return;
  }
  const elapsed = Math.max(0, (now - last) / 1000);
  const dt = Math.min(0.1, elapsed);
  last = now;
  // Gamepad polls every frame, in every mode: dungeon holds live, while town,
  // title, summary and open overlays navigate focus instead.
  padCtx.paused = mode !== 'dungeon' || overlays.isOpen || isSettingsOpen() || !!ending;
  padCtx.overlayOpen = overlays.isOpen;
  pad.update(dt);
  if (mode === 'title' && !document.hidden && !gate.blocked) {
    // Reuse the game's low-resolution renderer, capped at 30fps. No AI, input,
    // audio or persistence belongs to this separate, unsimulated world.
    if (titleDirty || (!reducedMotion.matches && now - titleDrawAt >= 1000 / 30)) {
      titleDungeon ??= createTitleDungeon();
      const elapsed = titleDirty ? 0 : Math.min(0.1, (now - titleDrawAt) / 1000);
      titleTime += elapsed;
      titleDungeon.anim.yaw = Math.PI / 5 + (reducedMotion.matches ? 0 : Math.sin(titleTime * 0.09) * 0.16);
      renderer.render(titleDungeon, reducedMotion.matches ? 0 : elapsed, false);
      titleDrawAt = now;
      titleDirty = false;
    }
  }
  if (mode === 'dungeon' && world) {
    // Settings pauses like any other overlay: the dungeon keeps rendering
    // behind it, but nothing moves and nothing can hurt you while it is open.
    const paused = overlays.isOpen || isSettingsOpen() || gate.blocked;
    if (paused) world.retrieve(false);
    // An open overlay needs the cursor back; a touch device never took it.
    // It comes back by itself when the overlay closes.
    if (paused || touchMode || world.riteDraw) pointerLock.lend();
    else if (!ending) pointerLock.resume();
    // A trace open into a menu is dropped unpaid, never cast.
    if (paused) closeRiteSurface();
    drawRiteTrace(world);
    touch.visible = touchMode && !paused && !ending;
    if (touchMode) {
      touch.setAction(world.contextAction());
      const belt = world.state.equipment.thrown?.ref;
      // The Call button covers the whole return trip: shafts on the floor, a
      // call in progress (release stops it), and shafts already flying home.
      const counts = world.thrownCounts();
      touch.setTools({
        thrown: !!world.derived.thrown,
        landed: !!belt && ((counts?.floor ?? 0) + (counts?.flying ?? 0) > 0
          || world.projectiles.some(pr => pr.thrownBase === belt && !pr.returning)
          || (world.anim.attackThrow && world.anim.attack === 'windup')),
        calling: !!world.anim.retrieving,
        sigil: !!world.run.sigil && world.run.sigil.cd <= 0,
        spell: world.selectedSpell()?.icon ?? null,
        spellReady: world.spellReady(),
        spells: world.conduitSpells().length,
        dodge: world.anim.dodgeCd <= 0 && world.player.stamina >= DODGE_STAMINA,
        parryOnly: world.derived.conduitHand === 'offhand',
        guardIcon: world.derived.conduitHand === 'offhand' && world.state.equipment.offhand
          ? itemBase(world.state.equipment.offhand.ref).icon
          : null,
        rite: !!world.riteDraw || world.riteAvailable(),
      });
    }
    // Tilt is polled rather than pushed: a roll held through a pause must not
    // walk you off the moment the menu closes, so it only counts while live.
    const tiltLive = touchMode && !paused && !ending;
    if (tiltIdle && tiltLive) tilt.recenter();
    tiltIdle = !tiltLive;
    const tiltWant = tiltLive && tilt.dir ? sideMove(tilt.dir, 'extra', touchPrefs.get().padSwipe) : null;
    if (tiltWant !== tiltHeld) {
      if (tiltHeld) touchHold(tiltHeld, false);
      tiltHeld = tiltWant;
      if (tiltWant) touchHold(tiltWant, true);
    }
    if (chestPress !== null && (paused || world.interactionHint() !== 'Open chest')) chestPress = null;
    if (chestPress !== null && now - chestPress >= CHEST_HOLD_MS) {
      chestPress = null;
      world.attack();
    }
    // Holding the touch attack button keeps swinging.
    if (touchAttack && !paused) world.attack();
    // The world advances in fixed steps, however fast this display draws:
    // the same seed and the same inputs play out the same at 30 fps and at
    // 144 (src/core/fixed-clock.ts). Events are handled after every step, and
    // one that opens a menu stops the stepping there, as a frame used to.
    if (simWorld !== world) {
      simWorld = world;
      simClock.reset();
      interp.reset();
    }
    const stepping = world;
    if (paused) simClock.reset();
    else advance(simClock, elapsed, () => {
      interp.capture(stepping);
      stepping.update(SIM_STEP);
      for (const ev of stepping.drainEvents()) handle(ev);
      return world === stepping && !overlays.isOpen && !isSettingsOpen() && !gate.blocked;
    });
    for (const ev of world?.drainEvents() ?? []) handle(ev);
    renderRiteFire(elapsed);
    if (ending) {
      ending.t += dt;
      if (ending.outcome === 'dead') renderer.deathFade = Math.min(1, ending.t / 1.8);
      if (ending.t > (ending.outcome === 'dead' ? 2.4 : 0.6)) {
        const o = ending.outcome;
        ending = null;
        finishRun(o);
        requestAnimationFrame(frame);
        return;
      }
    }
    if (world) {
      const drawn = world;
      // Drawn between the last two steps, so a fast display still moves smoothly.
      interp.draw(drawn, paused ? 1 : simClock.alpha, () => renderer.render(drawn, paused ? 0 : dt));
      hud.update(world, renderer, dt);
      saveTimer += dt;
      if (saveTimer > 15) {
        saveTimer = 0;
        commit();
      }
      // The Sunken Catacombs drip: an irregular plink from somewhere in the
      // dark every few seconds. Sometimes it is a drop falling through the
      // lamplight ahead — heard when it lands — and sometimes just a distant
      // plink out of sight. Volume and pan vary so each one reads as a
      // different distance, not a louder or quieter same drop.
      dripTimer -= dt;
      if (dripTimer <= 0) {
        dripTimer = 2.5 + Math.random() * 6;
        if (biomeForFloor(world.floor).flooded) {
          if (Math.random() < 0.45) renderer.spawnDrip();
          else {
            audio.play('drip', {
              volume: 0.2 + Math.random() * 0.4,
              pan: Math.random() * 1.6 - 0.8,
              rate: 0.85 + Math.random() * 0.35,
            });
          }
        }
      }
    }
  }
  requestAnimationFrame(frame);
}

// --- Input -----------------------------------------------------------------------
const MOVES: Record<string, Parameters<World['press']>[0]> = {
  w: 'forward', arrowup: 'forward', s: 'back', arrowdown: 'back',
  a: 'turnLeft', arrowleft: 'turnLeft', d: 'turnRight', arrowright: 'turnRight',
  q: 'left', e: 'right',
};

window.addEventListener('keydown', (e) => {
  audio.unlock();
  if (import.meta.env.DEV && e.key === 'F2') {
    e.preventDefault();
    void openArtSheet();
    return;
  }
  if (import.meta.env.DEV && e.key === 'F3') {
    e.preventDefault();
    void toggleLabConsole();
    return;
  }
  if (mode !== 'dungeon' || !world) return;
  // Settings sits above the dungeon and pauses it: movement and swings go
  // nowhere while it is open. Escape still reaches the modal itself — it
  // listens in the capture phase, before this handler.
  if (isSettingsOpen()) return;
  if (overlays.handleKey(e)) {
    e.preventDefault();
    return;
  }
  const k = e.key.toLowerCase();
  if (ending) return;
  // Playing from the keyboard takes the mouse too, so a flick works without a
  // click first. A repeat retries: browsers refuse for a moment after Esc.
  if ((MOVES[k] || k === ' ' || k === 'shift' || k === 'v') && mousePrefs().flick && !touchMode && !world.riteDraw) pointerLock.request();
  if (MOVES[k]) {
    e.preventDefault();
    if (!e.repeat) world.press(MOVES[k]);
    return;
  }
  switch (k) {
    case ' ':
      e.preventDefault();
      if (!e.repeat) world.attack();
      break;
    case 'shift':
      world.setBlock(true);
      break;
    case 'f':
    case 'enter':
      world.interact();
      break;
    case 'i':
    case 'tab':
      e.preventDefault();
      overlays.toggle('inventory', world);
      break;
    case 'm':
      overlays.toggle('map', world);
      break;
    case 'b':
      if (!e.repeat) world.travelTo('up');
      break;
    case 'n':
      if (!e.repeat) world.travelTo('down');
      break;
    // Start once per press; keyup releases the retrieval channel.
    case 't':
      if (!e.repeat) world.hurl();
      break;
    case 'r':
      if (!e.repeat) world.retrieve();
      break;
    case 'v':
      if (!e.repeat) world.dodge();
      break;
    case 'g':
      if (!e.repeat) world.castSigil();
      break;
    case 'c':
      if (!e.repeat) world.castSpell();
      break;
    case 'x':
      // Hold to trace a rite: the world slows and the pointer draws.
      if (!e.repeat && !overlays.isOpen && world.beginRiteDraw()) pointerLock.lend();
      break;
    case 'z':
      if (!e.repeat) world.nextSpell();
      break;
    case 'escape':
      if (world.riteDraw) { world.cancelRiteDraw(); break; }
    case 'h':
      overlays.toggle('help', world);
      break;
    case '1':
      world.sipFlask();
      break;
    case '2':
    case '3':
    case '4':
      if (!e.repeat) world.quickUse(Number(k) - 2);
      break;
  }
});

window.addEventListener('keyup', (e) => {
  if (!world) return;
  const k = e.key.toLowerCase();
  if (MOVES[k]) world.release(MOVES[k]);
  if (k === 'x') world.endRiteDraw();
  if (k === 'shift') world.setBlock(false);
  if (k === 'r') world.retrieve(false);
});

// Mouse: LMB attack, RMB block. (Touch goes through the drag zone in TouchControls.)
// The same click pins the cursor to the view while the delve is live.
canvas.addEventListener('pointerdown', (e) => {
  audio.unlock();
  if (!world || world.riteDraw || overlays.isOpen || isSettingsOpen() || e.pointerType !== 'mouse') return;
  if (mode === 'dungeon' && !touchMode) pointerLock.request();
  if (e.button === 0) world.attack();
  if (e.button === 1) {
    e.preventDefault();
    world.dodge();
  }
  if (e.button === 2) world.setBlock(true);
});
// A sideways flick of the captured mouse is one turn. A free cursor never turns you.
const flick = new FlickTurn();
// Capturing the mouse makes a jump that can arrive before `pointerlockchange`
// does, so whichever comes first starts the settling time.
let mouseCaptured = false;
function noteCapture(e: Event): void {
  if (pointerLock.locked === mouseCaptured) return;
  mouseCaptured = pointerLock.locked;
  flick.reset(e.timeStamp);
}
document.addEventListener('pointerlockchange', noteCapture);
document.addEventListener('mousemove', (e) => {
  noteCapture(e);
  if (!mousePrefs().flick || !pointerLock.locked || !world || mode !== 'dungeon' || ending || world.riteDraw || overlays.isOpen || isSettingsOpen()) return;
  const turn = flick.move(e.movementX, e.movementY, e.timeStamp, mousePrefs().sensitivity);
  if (!turn) return;
  // A tap, not a hold: it queues one turn and lets go.
  world.press(turn);
  world.release(turn);
});
window.addEventListener('pointerdown', () => audio.unlock());
window.addEventListener('mouseup', (e) => {
  if (world && e.button === 2) world.setBlock(false);
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
// The wheel picks the next spell. A trackpad fires a stream of small deltas
// per flick, so one notch per WHEEL_GAP_MS at most.
const WHEEL_GAP_MS = 150;
let lastWheel = 0;
canvas.addEventListener('wheel', (e) => {
  if (mode !== 'dungeon' || !world || ending || world.riteDraw || overlays.isOpen || isSettingsOpen()) return;
  e.preventDefault();
  if (e.timeStamp - lastWheel < WHEEL_GAP_MS) return;
  lastWheel = e.timeStamp;
  world.nextSpell();
}, { passive: false });
window.addEventListener('blur', () => {
  closeRiteSurface();
  clearTouchHolds();
  pointerLock.release();
  world?.held.clear();
  world?.retrieve(false);
  world?.setBlock(false);
  pad.reset();
});
window.addEventListener('resize', () => renderer.resize());
window.addEventListener('beforeunload', () => commit());

// Backgrounded (app switcher, lock screen, other tab): silence audio, save,
// and pause a run so you don't come back mid-fight. Resume sound on return.
function goBackground(): void {
  commit();
  audio.suspend();
  pointerLock.release();
  world?.held.clear();
  world?.setBlock(false);
  world?.retrieve(false);
  touchAttack = false;
  chestPress = null;
  // Hide first: that lifts every finger the pad and buttons were tracking.
  touch.visible = false;
  clearTouchHolds();
  pad.reset();
  if (mode === 'dungeon' && world && !overlays.isOpen && !isSettingsOpen() && !ending) overlays.open('help', world);
}
// Landscape only. An installed app can hold the lock without a gesture; in
// the browser it takes fullscreen, which takes a tap, so the first touch asks.
// Where neither works (iPhone Safari) the gate covers portrait, and turning
// the phone upright mid-delve pauses it like leaving the app does.
const gate = new OrientationGate(document.body, (blocked) => {
  if (!blocked) return;
  world?.held.clear();
  world?.setBlock(false);
  world?.retrieve(false);
  touchAttack = false;
  chestPress = null;
  touch.visible = false;
  clearTouchHolds();
  pad.reset();
  if (mode === 'dungeon' && world && !overlays.isOpen && !isSettingsOpen() && !ending) overlays.open('help', world);
});
if (isStandalone()) void lockLandscape();
const firstTouch = (e: PointerEvent) => {
  if (e.pointerType !== 'touch') return;
  window.removeEventListener('pointerup', firstTouch);
  if (!isFullscreen()) void landscapeNow();
};
window.addEventListener('pointerup', firstTouch);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) goBackground();
  else {
    audio.resume();
    void checkForUpdate();
  }
});
window.addEventListener('pagehide', goBackground);
/**
 * Leaving element fullscreen mid-delve pauses, for the same reason
 * backgrounding does — but only for Esc-driven exits. A deliberate click on
 * the fullscreen button leaves cleanly. Browsers reserve Esc as "leave
 * fullscreen" and eat the keypress, so without this the Esc you meant as
 * "pause" would drop you to windowed mode with the fight still running. Where
 * keyboard lock holds Esc this never fires; elsewhere one Esc press still ends
 * paused.
 */
function pauseOnFullscreenExit(): void {
  if (wasButtonExit()) return;
  if (mode === 'dungeon' && world && !ending && !overlays.isOpen && !isSettingsOpen()) overlays.open('help', world);
}
document.addEventListener('fullscreenchange', () => { if (!isFullscreen()) pauseOnFullscreenExit(); });
document.addEventListener('webkitfullscreenchange', () => { if (!isFullscreen()) pauseOnFullscreenExit(); });
setInterval(() => {
  if (!document.hidden) void checkForUpdate();
}, 2 * 60 * 1000);
void checkForUpdate();

/**
 * Dev only: swap `state` for a fresh throwaway game, prepared by a dev module,
 * and drop the player into its room.
 *
 * It latches scratch mode, the lock on the storage door itself, so the gear
 * and renown a dev room hands out can never be written over the playthrough
 * in the slot — the only way out is to reload the page, which is the honest
 * contract for a debug button. Each dev module is dynamically imported behind
 * a DEV guard, so neither it nor this path survives into a production bundle.
 */
async function enterScratch<M extends { prepare(state: GameState): void }>(
  load: () => Promise<M>,
  drop: (dev: M, world: World) => string,
  lines: (at: string) => string[],
): Promise<boolean> {
  const dev = await load();
  setScratchMode(true);
  state = newGame(createRng(randomSeed()));
  dev.prepare(state);
  enterTown();
  enterDungeon();
  if (!world) return false;
  const at = drop(dev, world);
  for (const line of lines(at)) hud.message(line, '#c080ff');
  hud.message('Scratch game: nothing here is saved. Reload to get your slot back.', '#c8a060');
  return true;
}

async function enterArcherRoom(): Promise<void> {
  await enterScratch(() => import('./dev/archer-room'), (dev, w) => dev.dropIntoArcherRoom(w),
    (at) => [`Dev archers — ${at}. Hold block and time the raise to parry the volley.`]);
}

async function enterMeleeRoom(): Promise<void> {
  await enterScratch(() => import('./dev/melee-room'), (dev, w) => dev.dropIntoMeleeRoom(w),
    (at) => [`Dev melee — ${at}. Hold block as they swing: one parry staggers the pack.`]);
}

/**
 * Dev only: the combat lab. Throwaway game with every recipe mastered, 999 of
 * every material in the stash, and a weapon rack in the pack — standing in a
 * cleared room with the spawn console ready.
 */
async function enterLabArena(): Promise<void> {
  const entered = await enterScratch(() => import('./dev/lab-room'), (dev, w) => dev.dropIntoLab(w), (at) => [
    `Dev lab — ${at}. F3: spawn console. I: pack & gear (weapon rack inside).`,
    'All recipes Rank 5 · 999 mats in stash (forge is town-side, recall scrolls in pack).',
  ]);
  if (entered) toggleLabConsole();
}

/** Dev only: the floating spawn/weapon console for the lab. F3 toggles. */
async function toggleLabConsole(): Promise<void> {
  if (!import.meta.env.DEV) return;
  const { toggleLabPanel } = await import('./dev/lab-panel');
  pointerLock.release();
  toggleLabPanel(app, () => world, (t, c) => hud.message(t, c));
}

/** Dev only: a throwaway game, kitted for depth six, standing in the throne room. */
async function enterBossArena(): Promise<void> {
  await enterScratch(() => import('./dev/boss-arena'), (dev, w) => dev.dropIntoThroneRoom(w),
    (at) => [`Dev arena — ${at}. He turns at 65% and 30%.`]);
}

/**
 * Dev only: the floor and tile an in-game bug report was filed from, rebuilt
 * from the `?repro=` code in the issue. Layout only — see `./dev/repro-room`.
 */
async function enterRepro(code: string): Promise<void> {
  const { decodeRepro } = await import('./systems/bug-report');
  const r = decodeRepro(code);
  if (!r) {
    enterTitle();
    toast(`Bad repro code: ${code || '(empty)'}`, '#d8a060');
    return;
  }
  await enterScratch(async () => (await import('./dev/repro-room')).reproRoom(r), (dev, w) => dev.drop(w), (at) => [
    `Repro — ${at}. Same walls, doors and props as the report; not the same monsters or loot.`,
  ]);
}

// --- Boot ------------------------------------------------------------------------
audio.loadPrefs();
const params = new URLSearchParams(location.search);
if (import.meta.env.DEV && params.has('art')) void openArtSheet();
if (import.meta.env.DEV && params.has('repro')) {
  void enterRepro(params.get('repro') ?? '');
} else if (params.has('autostart')) {
  const where = params.get('autostart');
  const devRoom = import.meta.env.DEV && where
    ? ({ boss: enterBossArena, lab: enterLabArena, archers: enterArcherRoom, melee: enterMeleeRoom } as Record<string, () => Promise<void>>)[where]
    : undefined;
  if (devRoom) void devRoom();
  else {
    enterTown();
    if (where === 'dungeon') enterDungeon();
  }
} else {
  // Updated mid-delve: straight back into the same slot, and so the dungeon.
  const resume = takeResumeAfterUpdate();
  if (resume === 1 || resume === 2 || resume === 3) enterSlot(resume);
  else enterTitle();
}
requestAnimationFrame(frame);

// Handy for debugging and headless playtests.
if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__game = {
    /** Static scratch scenes for screenshots; never update or save this world. */
    async captureVisual(scene: 'title' | 'dark' | 'bright', legacy = false) {
      visualCapture = true;
      setScratchMode(true);
      closeSettings();
      const { visualWorld } = await import('./dev/visual-scene');
      const captureWorld = visualWorld(scene);
      brightness.set(1);
      renderer.prepareVisualCapture(legacy);
      if (scene === 'title') {
        titleDungeon = captureWorld;
        enterTitle();
      } else {
        world = captureWorld;
        state = captureWorld.state;
        show('dungeon');
        screen.replaceChildren();
        hud.clearLog();
        hud.update(captureWorld, renderer, 0);
      }
      renderer.render(captureWorld, 0, scene !== 'title');
      if (scene !== 'title') hud.update(captureWorld, renderer, 0);
      return { biome: biomeForFloor(captureWorld.floor).id, seed: captureWorld.run.seed };
    },
    get state() { return state; },
    get world() { return world; },
    get mode() { return mode; },
    get audioState() { return audio.state; },
    get slot() { return slot; },
    enterDungeon,
    enterTown,
    enterLabArena,
    toggleLabConsole,
    /**
     * Point this session at a different save slot, for dev scripts that hand
     * out gear.
     *
     * Slot 1 holds the save from before slots existed, which is where anyone
     * who has actually been playing finds their character — so a console script
     * that maxes the Warden board must never be one autosave away from landing
     * on it. Switching first, rather than writing to slot 3 and racing the next
     * `commit()`, means every write after this call goes to the new slot and
     * the old one is simply not in play any more.
     *
     * Refuses slot 1 for the same reason: this exists to stay off it.
     */
    useSlot(n: Slot) {
      if (n === 1) throw new Error('Slot 1 is the real save. Use 2 or 3.');
      if (!SLOTS.includes(n)) throw new Error(`No slot ${n}. Slots are ${SLOTS.join(', ')}.`);
      slot = n;
      setLastSlot(n);
      slotDeleted = false;
      setScratchMode(false);
      saveGame(state, slot);
      hadLocalSave = true;
      return n;
    },
  };
}
