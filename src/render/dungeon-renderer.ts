import * as THREE from 'three';
import { LavaEffects, LavaSound } from './lava-effects';
import { DX, DY, turnRight } from '../core/dir';
import { biomeForFloor, ceilingForFloor } from '../data/biomes';
import { enemyDef, enemyView } from '../data/enemies';
import { findRite, rite } from '../data/rites';
import { ELITES } from '../data/elites';
import { DROP_SECONDS } from '../data/ambush';
import { RAISE_CHANNEL } from '../data/necromancy';
import { OSSUARY_STIR } from '../data/laws';

/** The sickly green of a Gravecaller's chant, on the corpse it is calling. */
const RAISE_GLOW = '#8ce07a';
import { findMaterial } from '../data/materials';
import { findSigil } from '../data/spells';
import { itemBase, viewmodelFor } from '../data/items';
import { EnemyState, Floor, ShrineKind, VesselKind, shrineKind } from '../systems/dungeon';
import { SHADE_ID } from '../systems/grave';
import type { EnemyDef } from '../types';
import { itemIcon } from '../systems/items';
import { lightIntensity } from '../systems/meta';
import { METEOR_FALL_SECONDS, SPELL_FX_SECONDS, World } from '../world/world';
import { artRaster, artSize, artTexture, rasterTexture } from './art-cache';
import { HeldIcon, composeShade, shadeFrame, shadeKey } from './shade';
import { EnemyFrame, enemyPose } from './enemy-pose';
import { moveById } from '../data/attacks';
import { quirkDef } from '../data/quirks';
import { LevelView, TILE, WALL_H, buildLevel, tileX, tileZ } from './level-mesh';
import { VENT_FLAMES, VENT_TELL } from '../data/surfaces';
import { MAX_LIGHTS, PS1Material, PostPass, Shared, createLowResTarget, createShared, ps1Material } from './ps1';
import { brightness } from './brightness';
import { MORSEL_ART, MORSEL_ROT_SECONDS } from '../systems/healing';
import { clamp, manhattan } from '../core/math';

const EYE = 1.32;

/**
 * Seconds a strange floor's grade or roll takes to come on, and to let go —
 * a duration, and the code below has to keep it one.
 */
const QUIRK_EASE = 0.9;

/**
 * The top hat, as a fraction of the wearer's height, and how far of it sits
 * down over the skull. Sized off the creature, so a rat's is a rat's.
 */
const HAT_SCALE = 0.34;
const HAT_SINK = 0.42;

/**
 * The monocle: how big against the wearer, how far below its crown the lens
 * sits, and how far to one side. Offset along the billboard's own right, so it
 * stays over the same eye whichever way you walk around the thing.
 */
const MONOCLE_SCALE = 0.17;
const MONOCLE_DROP = 0.2;
const MONOCLE_SIDE = 0.1;
/**
 * A mimic breathes: once every BREATH_PERIOD seconds its lid lifts a pixel
 * for BREATH_HOLD seconds (`chest_mimic_in`). Slow and brief on purpose, so
 * only someone watching the chest sees it. Each mimic keeps its own phase.
 */
const BREATH_PERIOD = 6.5;
const BREATH_HOLD = 1.1;

/**
 * Where a sprite's drawn content actually starts, as a fraction of its canvas
 * height down from the top.
 *
 * Enemy art is authored on a 32×32 canvas and almost nothing fills it — a bat
 * is drawn in the middle, a champion nearly to the edge. Hanging the hat off
 * the canvas top would float it a head's height above a bat and bury it in a
 * champion. Measured from the shipped PNG (the pixels the renderer samples, so
 * a repainted enemy is measured as painted) and cached for ever, because the
 * art does not change while the game runs.
 */
const SPRITE_TOPS = new Map<string, number>();

function spriteTop(artId: string): number {
  let top = SPRITE_TOPS.get(artId);
  if (top === undefined) {
    const r = artRaster(artId);
    let first = 0;
    if (r) {
      first = r.h;
      for (let i = 3; i < r.data.length; i += 4) if (r.data[i]) { first = Math.floor((i >> 2) / r.w); break; }
      if (first === r.h) first = 0;
    }
    top = r && r.h ? first / r.h : 0;
    SPRITE_TOPS.set(artId, top);
  }
  return top;
}

/** Shrine glow by flavour — the same hues as their flames. */
const SHRINE_LIGHT: Record<ShrineKind, string> = {
  font: '#58c8ff',
  idol: '#b070ff',
  coffer: '#ffc45a',
  blood: '#ff4a5a',
  combat: '#ff7a30',
};

/** Sprite height of each breakable container, whole or broken. */
const VESSEL_SCALE: Record<VesselKind, number> = { urn: 1.4, barrel: 1.5, root_cache: 1.2 };
const LOW_H = 240;

interface SpriteObj {
  mesh: THREE.Mesh;
  mat: PS1Material;
  seen: boolean;
}

interface LightCand {
  x: number;
  y: number;
  z: number;
  r: number;
  color: THREE.Color;
  intensity: number;
}

const TMP = new THREE.Vector3();

/**
 * Colours drawn every frame — tells, tints and lights — parsed once. A wind-up
 * is drawn every frame for every visible creature, and `new THREE.Color(hex)`
 * in that loop is a string parse per monster per frame for a handful of fixed
 * values. Shared instances: callers read them and never write to them.
 */
const COLORS = new Map<string, THREE.Color>();

function cachedColor(hex: string): THREE.Color {
  let c = COLORS.get(hex);
  if (!c) {
    c = new THREE.Color(hex);
    COLORS.set(hex, c);
  }
  return c;
}

const WHITE = new THREE.Color('#ffffff');
/** The viewmodel's torch tint, rebuilt in place each frame. */
const VM_TINT = new THREE.Color();

/**
 * Renders the World into a low-res target with PS1 shading, then upscales
 * through the dither/quantise post pass.
 */
export class DungeonRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(64, 4 / 3, 0.05, 60);
  private scene = new THREE.Scene();
  private shared: Shared = createShared();
  private lava = new LavaEffects(this.shared);
  private target: THREE.WebGLRenderTarget;
  private post = new PostPass();
  private level: LevelView | null = null;
  private levelFloor: Floor | null = null;
  private sprites = new Map<string, SpriteObj>();
  /**
   * Sprites nothing drew last frame, hidden and kept for reuse. Walking moves
   * the draw radius a row at a time, so without this the torches, props and
   * pickups on its edge had a material built and disposed on every step.
   */
  private spare: SpriteObj[] = [];
  private quad = new THREE.PlaneGeometry(1, 1);

  // Viewmodel (drawn in low-res pixel space).
  private vmScene = new THREE.Scene();
  private vmCamera = new THREE.OrthographicCamera(0, 320, 240, 0, -10, 10);
  private vmShared: Shared = createShared();
  private vmWeapon: SpriteObj;
  private vmShield: SpriteObj;
  private vmKey = '';

  private shake = 0;
  private flash = new THREE.Vector4();
  private time = 0;
  /** Dev screenshot harness: hold torch animation at a repeatable frame. */
  prepareVisualCapture(legacy: boolean): void {
    if (!import.meta.env.DEV) return;
    this.time = 0;
    this.deathFade = 0;
    this.flash.set(0, 0, 0, 0);
    const uniforms = this.post.material.uniforms;
    // Reproduce the original shader as well as its uniform values.
    if (legacy) {
      uniforms.uDither.value = 0.9;
      uniforms.uVignette.value = 1.1;
      this.post.material.fragmentShader = this.post.material.fragmentShader.replace('bayer4(px) - 0.46875', 'bayer4(px) - 0.5');
      this.post.material.needsUpdate = true;
    }
  }
  /** Corpses being chanted over this frame, with how far along the chant is (0..1). */
  private called = new Map<string, number>();
  private trapTriggeredAt = new Map<string, number>();
  private lowW = 320;
  /** Canvas size in CSS pixels as of the last resize, so `project` never forces a layout. */
  private viewW = 1;
  private viewH = 1;
  /**
   * The Forbidden Pasture's roll, eased rather than snapped. The world turns
   * over across {@link QUIRK_EASE} seconds when you arrive and turns back when
   * you leave, because a hard cut to upside down reads as a broken renderer.
   */
  private roll = 0;
  /** Where the turn started and where it is going, and how far along it is. */
  private rollFrom = 0;
  private rollTo = 0;
  private monoFrom = 0;
  private monoTo = 0;
  private quirkT = 1;
  /** The Silent Picture's grade, eased the same way. */
  private mono = 0;
  deathFade = 0;

  // Falling water drops for the Sunken Catacombs: a small pool of billboarded
  // streaks. main.ts spawns them next to the drip plinks; anything spawned
  // inside wall geometry stays hidden behind it, so no layout check is needed.
  // The plink sounds on landing through this callback, so a watched drop is
  // heard when it hits — not while it is still falling.
  onLavaSound: ((event: LavaSound) => void) | null = null;
  onDripLand: (() => void) | null = null;
  private drips: { mesh: THREE.Mesh; vel: number; active: boolean }[] = [];
  private dripGeo = new THREE.PlaneGeometry(0.035, 1);
  private dripMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#9fd8e8'),
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
  });

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.autoClear = false;
    this.target = createLowResTarget(320, LOW_H);
    this.vmShared.uFogFar.value = 1e6;
    this.vmShared.uFogNear.value = 1e6;
    this.vmShared.uAffine.value = 0;
    this.vmWeapon = this.makeSprite(this.vmShared, this.vmScene);
    this.vmShield = this.makeSprite(this.vmShared, this.vmScene);
    this.scene.add(this.lava.root);
    this.lava.onSound = event => this.onLavaSound?.(event);
    this.resize();
  }

  resize(): void {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    this.viewW = this.canvas.clientWidth;
    this.viewH = this.canvas.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.lowW = Math.max(160, Math.round((LOW_H * w) / h));
    this.target.setSize(this.lowW, LOW_H);
    this.shared.uSnap.value.set(this.lowW, LOW_H);
    this.vmShared.uSnap.value.set(this.lowW, LOW_H);
    this.vmCamera.right = this.lowW;
    this.vmCamera.top = LOW_H;
    this.vmCamera.updateProjectionMatrix();
  }

  private makeSprite(shared: Shared, scene: THREE.Scene): SpriteObj {
    const mat = ps1Material(shared, artTexture('pickup_bag'), { unlit: true, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(this.quad, mat);
    scene.add(mesh);
    return { mesh, mat, seen: true };
  }

  /**
   * What you appear to be holding.
   *
   * On the Silent Picture every melee weapon is a cane, in black lacquer,
   * whatever is actually strapped to your arm. Nothing about the weapon
   * changes — the damage, the reach and the timing are the greatsword's, and
   * the pack still says greatsword. Only the picture is a cane, because on
   * that floor everyone is dressed for the evening.
   *
   * A sigil cast and an empty hand are left alone: the cast frame is the only
   * tell that a cast is happening, and a fist is already the right gag.
   */
  private dressWeapon(art: { id: string; materialId?: string }, world: World): { id: string; materialId?: string } {
    const dress = quirkDef(world.floor.quirk)?.dress;
    if (!dress) return art;
    if (art.id === 'vm_fist' || art.id.startsWith('vm_sigil')) return art;
    return { id: dress.weapon, materialId: dress.materialId };
  }

  private sprite(key: string): SpriteObj {
    let s = this.sprites.get(key);
    if (!s) {
      s = this.spare.pop() ?? this.makeSprite(this.shared, this.scene);
      this.sprites.set(key, s);
    }
    s.seen = true;
    s.mesh.visible = true;
    return s;
  }

  private place(s: SpriteObj, art: string, x: number, y: number, z: number, height: number, ramp?: readonly [string, string, string, string]): void {
    const tex = artTexture(art, ramp);
    if (s.mat.uniforms.map.value !== tex) s.mat.uniforms.map.value = tex;
    const { w, h } = artSize(art);
    s.mesh.scale.set((height * w) / h, height, 1);
    s.mesh.position.set(x, y + height / 2, z);
    s.mesh.rotation.set(0, this.camera.rotation.y, 0);
    s.mat.uniforms.uTint.value.set(0, 0, 0, 0);
  }

  /** A sleeping mimic's frame: mostly still, now and then drawing one slow breath. */
  private mimicChest(x: number, y: number): string {
    const phase = ((x * 7919 + y * 104729) % 97) / 97 * BREATH_PERIOD;
    return (this.time + phase) % BREATH_PERIOD < BREATH_HOLD ? 'chest_mimic_in' : 'chest_mimic';
  }

  /** Swap a placed Shade's texture for its body holding your equipped weapon and shield. */
  private dressShade(s: SpriteObj, world: World, frame: EnemyFrame): void {
    const eq = world.state.equipment;
    const held = (it: typeof eq.weapon): HeldIcon | undefined => (it ? itemIcon(it) : undefined);
    const f = shadeFrame(frame);
    const weapon = held(eq.weapon), shield = held(eq.offhand);
    const tex = rasterTexture(shadeKey(f, weapon, shield), () => composeShade(f, weapon, shield, undefined, artRaster));
    if (s.mat.uniforms.map.value !== tex) s.mat.uniforms.map.value = tex;
  }

  /** Lay a sprite flat on the floor as a decal, one tile wide. */
  /**
   * A hidden monster. Buried: its mound, sliding between tiles as it travels
   * and heaving as it rises. On the ceiling: nothing until you have spotted it,
   * then a dark shape high in the gloom; once it lets go, the fall.
   */
  private drawLurker(en: EnemyState, def: EnemyDef): void {
    // The King mid Shadow Step is nowhere: the puff where he will stand is the whole tell.
    if (en.lurk === 'shadow') return;
    const t = en.moveT < 1 ? en.moveT : 1;
    const wx = tileX(en.fromX + (en.x - en.fromX) * t), wz = tileZ(en.fromY + (en.y - en.fromY) * t);
    if (en.lurk === 'buried') {
      const s = this.sprite(`m:${en.id}`);
      const rising = en.lurkT !== undefined && !en.tunnelling;
      const heave = rising ? 1.1 + 0.12 * Math.sin(this.time * 40) : 0.9 + 0.05 * Math.sin(this.time * 6 + en.x);
      this.placeFlat(s, 'mound', wx, wz, heave);
      return;
    }
    if (!en.spotted && en.lurkT === undefined) return;
    const s = this.sprite(`e:${en.id}`);
    const height = def.scale * 1.9;
    const fall = en.lurkT === undefined ? 0 : 1 - Math.max(0, en.lurkT) / DROP_SECONDS;
    const top = WALL_H - height * 0.95;
    this.place(s, `${def.sprite}_0`, wx, top * (1 - fall * fall), wz, height);
    s.mat.uniforms.uTint.value.set(0, 0, 0, 0.5 * (1 - fall));
  }

  private placeFlat(s: SpriteObj, art: string, x: number, z: number, size = 1): void {
    const tex = artTexture(art);
    if (s.mat.uniforms.map.value !== tex) s.mat.uniforms.map.value = tex;
    s.mesh.scale.set(size, size, 1);
    // A hair above the floor so it doesn't z-fight with the tile.
    s.mesh.position.set(x, 0.012, z);
    s.mesh.rotation.set(-Math.PI / 2, 0, 0);
    s.mat.uniforms.uTint.value.set(0, 0, 0, 0);
  }

  onHurt(amount: number, blocked: boolean): void {
    if (blocked) this.flash.set(0.7, 0.75, 0.9, 0.25);
    else this.flash.set(0.8, 0.05, 0.02, Math.min(0.55, 0.2 + amount / 40));
  }

  onShake(amount: number): void {
    this.shake = Math.max(this.shake, amount);
  }

  /** A sigil landing: a wash of its own colour, so the moment has a colour. */
  onSigil(r: number, g: number, b: number, strength: number): void {
    this.flash.set(r, g, b, strength);
  }

  /** Let a sprung mechanism kick once, then leave its spent decal in place. */
  onTrap(id: string): void {
    this.trapTriggeredAt.set(id, this.time);
  }

  /** Drop one bead of water from the ceiling ahead of the camera. */
  spawnDrip(): void {
    let d = this.drips.find((d) => !d.active);
    if (!d) {
      if (this.drips.length >= 10) return;
      const mesh = new THREE.Mesh(this.dripGeo, this.dripMat);
      mesh.visible = false;
      this.scene.add(mesh);
      d = { mesh, vel: 0, active: false };
      this.drips.push(d);
    }
    const rotY = this.camera.rotation.y;
    const fx = -Math.sin(rotY), fz = -Math.cos(rotY);
    // A few paces ahead with a sideways scatter, so drops land across the view.
    const dist = 2 + Math.random() * 4;
    const side = (Math.random() - 0.5) * 2.4;
    d.mesh.position.set(
      this.camera.position.x + fx * dist - fz * side,
      WALL_H - 0.15,
      this.camera.position.z + fz * dist + fx * side,
    );
    d.vel = 0.4 + Math.random() * 0.4;
    d.active = true;
    d.mesh.visible = true;
    d.mesh.scale.y = 0.09;
  }

  private updateDrips(dt: number): void {
    if (dt <= 0) return;
    for (const d of this.drips) {
      if (!d.active) continue;
      d.vel += 9.8 * dt;
      const y = d.mesh.position.y - d.vel * dt;
      if (y <= 0.04) {
        d.active = false;
        d.mesh.visible = false;
        this.onDripLand?.();
        continue;
      }
      d.mesh.position.y = y;
      // A short bead that stretches only slightly as it picks up speed.
      d.mesh.scale.y = 0.08 + d.vel * 0.012;
      d.mesh.rotation.y = this.camera.rotation.y;
    }
  }

  /** World (tile coords + height) → canvas pixels, or null when behind the camera. */
  project(tx: number, ty: number, height: number): { x: number; y: number } | null {
    TMP.set(tileX(tx), height, tileZ(ty)).project(this.camera);
    if (TMP.z > 1) return null;
    return { x: ((TMP.x + 1) / 2) * this.viewW, y: ((1 - TMP.y) / 2) * this.viewH };
  }

  /**
   * A 2D copy of the current view, for bug reports. Draws a frame and copies
   * it in the same task: without `preserveDrawingBuffer` (which costs every
   * frame) that is the only moment the WebGL buffer is still readable.
   */
  captureFrame(world: World): { canvas: HTMLCanvasElement; frame: HTMLCanvasElement } {
    this.render(world, 0);
    const frame = document.createElement('canvas');
    frame.width = this.canvas.width;
    frame.height = this.canvas.height;
    frame.getContext('2d')?.drawImage(this.canvas, 0, 0);
    return { canvas: this.canvas, frame };
  }

  render(world: World, dt: number, viewmodel = true): void {
    this.time += dt;
    this.shared.uTime.value = this.time;
    const floor = world.floor;
    const biome = biomeForFloor(floor);
    // A strange floor dresses the biome it was generated in: the walls stay the
    // walls, but the light, the grade and which way is up are the quirk's.
    const floorQuirk = quirkDef(floor.quirk);
    if (this.levelFloor !== floor) {
      if (this.level) {
        this.scene.remove(this.level.root);
        this.level.dispose();
      }
      const previous = world.run.floors[world.run.depth - 2];
      this.level = buildLevel(floor, this.shared, ceilingForFloor(floor, previous ?? undefined));
      this.levelFloor = floor;
      this.lava.reset(floor);
      this.trapTriggeredAt.clear();
      for (const d of this.drips) {
        d.active = false;
        d.mesh.visible = false;
      }
      this.scene.add(this.level.root);
      this.shared.uFogColor.value.set(floorQuirk?.fog ?? biome.fog);
      this.shared.uAmbient.value.set(floorQuirk?.ambient ?? biome.ambient);
      this.shared.uFogNear.value = floorQuirk?.fogNear ?? 4;
      this.shared.uFogFar.value = floorQuirk?.fogFar ?? 18;
    }
    this.shared.uAmbient.value.set(floorQuirk?.ambient ?? biome.ambient);
    if (biome.molten && !floorQuirk) {
      this.shared.uAmbient.value.multiplyScalar(1 + 0.08 * Math.sin(this.time * Math.PI * 0.8 + 1.7));
    }
    if (!viewmodel) this.shared.uAmbient.value.multiplyScalar(1.6);
    this.level!.update(dt);

    // --- Camera ---------------------------------------------------------------
    const a = world.anim;
    const p = world.player;
    const e = a.moveT < 1 ? 1 - Math.pow(1 - a.moveT, 2) : 1;
    const cx = tileX(a.fromX + (p.x - a.fromX) * e);
    const cz = tileZ(a.fromY + (p.y - a.fromY) * e);
    const bob = a.moveT < 1 ? Math.sin(a.moveT * Math.PI) * 0.05 : 0;
    let lunge = 0;
    if (a.attack === 'windup') lunge = -0.06 * (a.attackT / Math.max(0.01, a.attackDur));
    else if (a.attack === 'recover') lunge = 0.12 * Math.max(0, 1 - a.attackT / 0.15);
    const fwdX = Math.sin(a.yaw), fwdZ = -Math.cos(a.yaw);
    this.shake = Math.max(0, this.shake - dt * 3);
    const sh = this.shake * 0.08;
    this.camera.position.set(
      cx + fwdX * lunge + (Math.random() - 0.5) * sh,
      EYE + bob + (Math.random() - 0.5) * sh - this.deathFade * 0.9,
      cz + fwdZ * lunge + (Math.random() - 0.5) * sh,
    );
    // Ease towards whatever this floor is. Sprites stay world-upright and are
    // billboarded about the camera's yaw only, so a rolled camera turns the
    // cattle over with the walls — which is what makes the floor read as
    // upside down rather than as a tilted photograph of a normal one. The
    // viewmodel lives in its own upright ortho scene, so your own hands stay
    // where you left them, and with them your bearings.
    const rollTo = floorQuirk?.roll ?? 0;
    const monoTo = floorQuirk?.mono ? 1 : 0;
    // A real duration, not an exponential tail. Smoothing by `dt / QUIRK_EASE`
    // makes QUIRK_EASE a time *constant*: from upright to upside down took six
    // or seven seconds, so you arrived on the Pasture the right way up and
    // were still turning over long after the transition fade had finished.
    // Progress runs 0→1 over exactly QUIRK_EASE seconds and restarts from
    // wherever it had got to whenever the target changes.
    if (rollTo !== this.rollTo || monoTo !== this.monoTo) {
      this.rollFrom = this.roll;
      this.monoFrom = this.mono;
      this.rollTo = rollTo;
      this.monoTo = monoTo;
      this.quirkT = 0;
    }
    this.quirkT = Math.min(1, this.quirkT + dt / QUIRK_EASE);
    // Smoothstep, so it eases out of the turn rather than stopping dead.
    const k = this.quirkT * this.quirkT * (3 - 2 * this.quirkT);
    this.roll = this.rollFrom + (rollTo - this.rollFrom) * k;
    this.mono = this.monoFrom + (monoTo - this.monoFrom) * k;
    this.camera.rotation.set(0, -a.yaw, this.deathFade * 0.5 + this.roll);

    this.lava.update(biome.molten ? dt : 0, this.camera);

    // --- Lights ---------------------------------------------------------------
    const flick = (seed: number) => 0.9 + Math.sin(this.time * 11 + seed) * 0.06 + Math.sin(this.time * 23.7 + seed * 3) * 0.04;
    const lights: LightCand[] = [];
    const torchColor = cachedColor(biome.torch);
    // The player's own light is whiter than the wall torches so colours read true up close.
    const handLight = cachedColor('#ffe6cc');
    const meta = world.state.meta;
    lights.push({
      x: this.camera.position.x, y: EYE + 0.2, z: this.camera.position.z,
      // A lamp you are carrying counts on top of the one the Warden sold you.
      r: viewmodel ? world.playerLightRadius : 12,
      color: handLight,
      intensity: lightIntensity(meta) * flick(0) * (viewmodel ? 1 : 1.25),
    });
    lights.push(...this.lava.lights());
    for (const t of floor.torches) {
      const wx = tileX(t.x) + DX[t.side] * (TILE / 2 - 0.3);
      const wz = tileZ(t.y) + DY[t.side] * (TILE / 2 - 0.3);
      lights.push({ x: wx, y: 1.9, z: wz, r: 7, color: torchColor, intensity: 1.0 * flick(t.x * 7 + t.y) });
    }
    for (const pr of floor.props) {
      if (pr.kind === 'fungus') lights.push({ x: tileX(pr.x), y: 0.4, z: tileZ(pr.y), r: 3, color: cachedColor('#40e0c0'), intensity: 0.7 });
      if (pr.kind === 'portal') lights.push({ x: tileX(pr.x), y: 1.2, z: tileZ(pr.y), r: 7, color: cachedColor('#b070ff'), intensity: 1.3 * flick(5) });
      if (pr.kind === 'town_portal') lights.push({ x: tileX(pr.x), y: 1.2, z: tileZ(pr.y), r: 6, color: cachedColor('#70b0ff'), intensity: 1.1 * flick(4) });
      if (pr.kind === 'campfire' && !pr.used) lights.push({ x: tileX(pr.x), y: 0.8, z: tileZ(pr.y), r: 7.5, color: cachedColor('#ff9a48'), intensity: 1.35 * flick(pr.x * 3 + pr.y) });
      // The colour it throws is the tell you can read from across a room.
      if (pr.kind === 'shrine' && !pr.used) {
        lights.push({ x: tileX(pr.x), y: 1.3, z: tileZ(pr.y), r: 4.5, color: cachedColor(SHRINE_LIGHT[shrineKind(pr)]), intensity: 0.95 });
      }
    }
    // Burning oil lights the room it is in, unevenly; a vent glows, and
    // flares in the warning before it bursts.
    for (const sf of floor.surfaces ?? []) {
      if (sf.kind === 'vent') {
        const warn = 1 - clamp((sf.t ?? VENT_TELL) / VENT_TELL, 0, 1);
        const burst = (sf.burst ?? 0) > 0 ? 1.4 : 0;
        lights.push({ x: tileX(sf.x), y: 0.4, z: tileZ(sf.y), r: 3 + 2 * warn + burst, color: cachedColor('#ff7020'), intensity: (0.55 + 1.1 * warn + burst) * flick(sf.x + sf.y) });
        continue;
      }
      if (sf.kind !== 'fire') continue;
      lights.push({ x: tileX(sf.x), y: 0.7, z: tileZ(sf.y), r: 3.8, color: cachedColor('#ff8a30'), intensity: 1.2 * flick(sf.x * 5 + sf.y * 3) * clamp(sf.t ?? 1, 0.3, 1) });
    }
    for (const tr of floor.traps ?? []) {
      // Only the ward glows, because a ward is magic. A dart plate and a spike
      // pit are ironmongery in a dark floor: your lamp has to find them.
      if (tr.kind !== 'alarm' || !tr.found || !tr.armed) continue;
      lights.push({ x: tileX(tr.x), y: 0.2, z: tileZ(tr.y), r: 2.5, color: cachedColor('#a070ff'), intensity: 0.5 * flick(7) });
    }
    // Corpses a Gravecaller is chanting over: they rise into view and glow.
    const called = new Map<string, number>();
    for (const en of floor.enemies) if (en.channel) called.set(en.channel.target, 1 - en.channel.t / RAISE_CHANNEL);
    // Ossuary: restless remains rise into view the same way, on their own.
    for (const en of floor.enemies) if (en.stirT !== undefined) called.set(en.id, 1 - Math.max(0, en.stirT) / OSSUARY_STIR);
    this.called = called;
    for (const fx of world.spellFx) {
      const k = 1 - clamp(fx.t / SPELL_FX_SECONDS[fx.kind], 0, 1);
      const glow = fx.kind === 'smite' ? '#fff0b0' : (fx.kind === 'blast' || fx.kind === 'meteor') ? '#ff8030' : fx.kind === 'spores' ? '#a8d878' : fx.kind === 'frost' ? '#9ad0ff' : '#b080ff';
      if (!fx.miss) lights.push({ x: tileX(fx.x), y: fx.kind === 'meteor' ? 0.5 + WALL_H * (1 - clamp(fx.t / METEOR_FALL_SECONDS, 0, 1)) : 1.2, z: tileZ(fx.y), r: fx.kind === 'meteor' ? 6 : 4.5, color: cachedColor(glow), intensity: (fx.kind === 'meteor' ? 3.2 : fx.kind === 'spores' ? 0.6 : 1.6) * k });
    }
    for (const en of floor.enemies) {
      const def = enemyDef(en.def);
      const view = enemyView(def, en.hp, en.maxHp, { elite: en.elite, carrying: !!en.stolen?.length, calm: en.calm, chilled: (en.chillT ?? 0) > 0, hexed: (en.hexT ?? 0) > 0 });
      const call = called.get(en.id);
      if (call !== undefined) lights.push({ x: tileX(en.x), y: 0.5, z: tileZ(en.y), r: 3 + 2 * call, color: cachedColor(RAISE_GLOW), intensity: 0.6 + 0.8 * call });
      // A lurker throws no light: an elite glowing on the ceiling would be no ambush.
      if (view.glow && en.ai !== 'dead' && !en.lurk) lights.push({ x: tileX(en.x), y: 1.2, z: tileZ(en.y), r: 4.5, color: cachedColor(view.glow), intensity: 0.9 });
      // A Vengeful corpse's fuse: a swelling violet light over the body.
      if (en.burstT !== undefined) lights.push({ x: tileX(en.x), y: 0.6, z: tileZ(en.y), r: 3.5, color: cachedColor(ELITES.vengeful.color), intensity: 0.8 + 0.8 * Math.abs(Math.sin(this.time * 14)) });
    }
    for (const pr of world.projectiles) {
      if (pr.light) lights.push({ x: pr.x * TILE, y: 1.3, z: pr.y * TILE, r: 3.5, color: cachedColor(pr.light), intensity: 1.1 });
    }
    const camX = this.camera.position.x, camZ = this.camera.position.z;
    // The hand light always comes first; the rest go nearest-first.
    const rest = lights.slice(1).sort((l1, l2) => (l1.x - camX) ** 2 + (l1.z - camZ) ** 2 - ((l2.x - camX) ** 2 + (l2.z - camZ) ** 2));
    rest.length = Math.min(rest.length, MAX_LIGHTS - 1);
    const chosen = [lights[0], ...rest];
    chosen.forEach((l, i) => {
      this.shared.uLightPos.value[i].set(l.x, l.y, l.z, l.r);
      this.shared.uLightColor.value[i].set(l.color.r * l.intensity, l.color.g * l.intensity, l.color.b * l.intensity);
    });
    this.shared.uLightCount.value = chosen.length;

    // --- Sprites ---------------------------------------------------------------
    for (const s of this.sprites.values()) s.seen = false;
    const near = (x: number, y: number) => manhattan(x, y, p.x, p.y) <= 14;

    for (const en of floor.enemies) {
      if (!near(en.x, en.y)) continue;
      // The phase view, so the King's sprite family, glow and guard all follow
      // the fight. Everything else gets its own stat block back unchanged.
      const def = enemyView(enemyDef(en.def), en.hp, en.maxHp, { elite: en.elite, carrying: !!en.stolen?.length, calm: en.calm, chilled: (en.chillT ?? 0) > 0, hexed: (en.hexT ?? 0) > 0 });
      if (en.lurk && en.ai !== 'dead') {
        this.drawLurker(en, def);
        continue;
      }
      // A Vengeful corpse stays up, pulsing, until it goes off.
      const fused = en.burstT !== undefined;
      const call = this.called.get(en.id);
      if (en.ai === 'dead' && en.deadT > 0.9 && !fused && call === undefined) continue;
      const s = this.sprite(`e:${en.id}`);
      const t = en.moveT < 1 ? en.moveT : 1;
      const ex = en.fromX + (en.x - en.fromX) * t;
      const ey = en.fromY + (en.y - en.fromY) * t;
      let wx = tileX(ex), wz = tileZ(ey);
      // Which frame, and how far the body is thrown: one shared model, so the
      // dev art sheet previews exactly what the dungeon draws.
      // The move it committed to owns the beat, so the lean has to gather over
      // the wind-up it is actually running — a slam that leaned at basic speed
      // would stand fully wound with a second still to go.
      const move = moveById(en.move);
      const pose = enemyPose({
        ai: en.ai,
        timer: en.timer,
        sinceStrike: en.strikeT ?? Infinity,
        guard: en.guard,
        hasShield: !!def.shield,
        ranged: def.behavior === 'ranged',
        windup: def.windup * move.windup,
        recovery: def.recovery * move.recovery,
        grabT: en.grabT,
      });
      wx += DX[en.facing] * pose.lunge;
      wz += DY[en.facing] * pose.lunge;
      // How far into the wind-up it is, for the tell and the swell.
      const wound = en.ai === 'windup'
        ? clamp(1 - en.timer / Math.max(0.01, def.windup * move.windup), 0, 1)
        : 0;
      // A slam gathers itself upward. Growth is what makes the one attack you
      // must not stand in front of readable out of the corner of an eye.
      const swell = 1 + (move.swell ?? 0) * wound;
      const height = def.scale * 1.9 * (en.scavenged ? 1.15 : 1) * swell;
      let y = (def.floats ? 0.35 + Math.sin(this.time * 2.5 + en.x) * 0.1 : 0) + (en.moveT < 1 ? Math.abs(Math.sin(en.moveT * Math.PI)) * 0.08 : 0);
      // A called corpse lies at the floor and is drawn up as the chant runs.
      if (en.ai === 'dead') y -= call !== undefined ? (1 - call) * 1.2 : (fused ? Math.min(en.deadT, 0.3) : en.deadT) * 1.4;
      // A penguin has two frames, standing and mid-waddle, and rocks between
      // them while it steps.
      const frame = (en.hexT ?? 0) > 0 && en.ai !== 'dead'
        ? (en.moveT < 1 && en.moveT % 0.5 < 0.25 ? '1' : '0')
        : pose.frame;
      this.place(s, `${def.sprite}_${frame}`, wx, y, wz, height);
      // Your Shade holds what you hold: your weapon and shield, in their materials.
      // No wash over it any more: the body is its own tell, and a tint would
      // only lift the dark and muddy the kit.
      if (en.def === SHADE_ID) this.dressShade(s, world, pose.frame);
      if (en.hurtT > 0) s.mat.uniforms.uTint.value.set(1, 0.95, 0.9, Math.min(0.8, en.hurtT * 3));
      // Held fast in ice: the whole creature goes pale blue until it thaws.
      else if ((en.frozenT ?? 0) > 0 && en.ai !== 'dead') s.mat.uniforms.uTint.value.set(0.62, 0.84, 1, 0.55);
      else if (en.ai === 'windup' || (en.grabT ?? 0) > 0) {
        // The wind-up glows in the colour of the move being thrown, and the
        // glow deepens as it gathers: which attack is coming, and how soon,
        // in one signal. A plain blow keeps the old red flicker exactly.
        const c = cachedColor(move.tell);
        const held = (en.feintT ?? 0) > 0;
        // A feint's stall holds the glow steady instead of flickering — the
        // creature is *showing* you the blow. That stillness is the tell.
        const pulse = held ? 0.26 : 0.12 + 0.12 * Math.sin(this.time * 30);
        s.mat.uniforms.uTint.value.set(c.r, c.g, c.b, pulse + 0.18 * wound * (move.swell ? 1 : 0));
      }
      else if (en.elite && en.ai !== 'dead') {
        // A slow pulse in the trait's colour: readable at a glance, and never
        // confusable with the fast red flicker of a wind-up.
        const c = cachedColor(ELITES[en.elite].color);
        s.mat.uniforms.uTint.value.set(c.r, c.g, c.b, 0.1 + 0.08 * Math.sin(this.time * 3));
      }
      if (call !== undefined) {
        const c = cachedColor(RAISE_GLOW);
        s.mat.uniforms.uTint.value.set(c.r, c.g, c.b, 0.55 - 0.3 * call + 0.1 * Math.sin(this.time * 9));
      } else if (fused) {
        const c = cachedColor(ELITES.vengeful.color);
        s.mat.uniforms.uTint.value.set(c.r, c.g, c.b, 0.35 + 0.3 * Math.abs(Math.sin(this.time * 14)));
      } else if (en.ai === 'dead') s.mat.uniforms.uTint.value.set(0, 0, 0, Math.min(1, en.deadT * 1.2));

      // The Silent Picture: everyone is dressed for the occasion. One sprite
      // billboarded above the head rather than a hat painted into sixty enemy
      // frames, so it fits a Gravecaller, a mimic and whatever is added next.
      if (floorQuirk?.dress && en.ai !== 'dead') {
        // Sat on the creature's own crown, not on the top of its canvas.
        const crown = y + height * (1 - spriteTop(`${def.sprite}_${pose.frame}`));
        const hat = this.sprite(`h:${en.id}`);
        const brim = height * HAT_SCALE;
        this.place(hat, 'prop_tophat', wx, crown - brim * HAT_SINK, wz, brim);
        // And the monocle, over one eye. The billboard's own right, so it does
        // not swing round to the other side of the face as you circle.
        const lens = height * MONOCLE_SCALE;
        const yaw = this.camera.rotation.y;
        const side = height * MONOCLE_SIDE;
        this.place(
          this.sprite(`m:${en.id}`), 'prop_monocle',
          wx + Math.cos(yaw) * side, crown - height * MONOCLE_DROP - lens / 2, wz - Math.sin(yaw) * side,
          lens,
        );
      }
    }

    // Surfaces: oil, water and ice laid flat on the tile; fire is its scorch
    // with flames standing up out of it, shrinking as it burns out.
    for (const sf of floor.surfaces ?? []) {
      if (!near(sf.x, sf.y)) continue;
      const wx = tileX(sf.x), wz = tileZ(sf.y);
      const s = this.sprite(`sf:${sf.x},${sf.y}`);
      this.placeFlat(s, sf.kind === 'fire' ? 'surf_scorch' : `surf_${sf.kind}`, wx, wz, sf.kind === 'vent' ? TILE * 0.8 : TILE * 0.98);
      const frame = Math.floor(this.time * 9 + sf.x * 3 + sf.y * 5) % 2;
      if (sf.kind === 'vent') {
        // The warning: the grate brightens and pulses before it bursts.
        const warn = 1 - clamp((sf.t ?? VENT_TELL) / VENT_TELL, 0, 1);
        if (warn > 0) s.mat.uniforms.uTint.value.set(1, 0.55, 0.15, 0.2 + 0.4 * warn + 0.15 * Math.sin(this.time * 18));
        if ((sf.burst ?? 0) > 0) {
          const flame = this.sprite(`sff:${sf.x},${sf.y}`);
          this.place(flame, `fx_flame_${frame}`, wx, 0, wz, 2.2 * clamp((sf.burst ?? 0) / VENT_FLAMES + 0.3, 0.4, 1));
        }
        continue;
      }
      if (sf.kind !== 'fire') continue;
      const flame = this.sprite(`sff:${sf.x},${sf.y}`);
      this.place(flame, `fx_flame_${frame}`, wx, 0, wz, 1.25 * clamp(sf.t ?? 1, 0.35, 1));
    }

    for (const tr of floor.traps ?? []) {
      if (!tr.found || !near(tr.x, tr.y)) continue;
      const s = this.sprite(`t:${tr.id}`);
      const art = tr.armed ? `trap_${tr.kind}` : `trap_${tr.kind}_spent`;
      const triggeredAt = this.trapTriggeredAt.get(tr.id);
      const elapsed = triggeredAt === undefined ? Infinity : this.time - triggeredAt;
      const settle = elapsed < 0.8 ? Math.sin((elapsed / 0.8) * Math.PI) : 0;
      this.placeFlat(s, art, tileX(tr.x), tileZ(tr.y), 0.96 + settle * 0.12);
      // A brief warm kick reads as the mechanism collapsing. Afterwards the
      // cold wreckage remains at full value instead of fading into the floor.
      if (!tr.armed && settle > 0) s.mat.uniforms.uTint.value.set(1, 0.72, 0.3, settle * 0.3);
    }

    for (const pr of floor.props) {
      if (!near(pr.x, pr.y)) continue;
      const s = this.sprite(`p:${pr.id}`);
      const wx = tileX(pr.x), wz = tileZ(pr.y);
      switch (pr.kind) {
        case 'chest':
          this.place(s, pr.smashed ? 'chest_broken' : pr.used ? 'chest_open' : pr.mimic ? this.mimicChest(pr.x, pr.y) : 'chest', wx, 0, wz, 1.5);
          break;
        case 'icicle': {
          const c = pr.ceiling;
          if (c) {
            this.place(s, c.sprite, wx + c.dx, WALL_H - c.height, wz + c.dz, c.height);
            s.mat.uniforms.uTint.value.set(torchColor.r, torchColor.g, torchColor.b, 0.08);
          } else s.mesh.visible = false;
          break;
        }
        case 'root_cache':
        case 'urn':
        case 'barrel':
          this.place(s, pr.used ? `${pr.kind}_broken` : pr.oil ? 'barrel_oil' : pr.kind, wx, 0, wz, VESSEL_SCALE[pr.kind]);
          break;
        case 'bones':
          this.place(s, 'bones', wx, 0, wz, 1.4);
          break;
        case 'shrine': {
          const kind = shrineKind(pr);
          this.place(s, `shrine_${kind}${pr.used ? '_used' : ''}`, wx, 0, wz, 1.9);
          break;
        }
        case 'campfire':
          this.place(s, pr.used ? 'campfire_used' : `campfire_${Math.floor(this.time * 6) % 2}`, wx, 0, wz, 1.5);
          break;
        case 'carving': {
          const def = findRite(pr.rite) ?? rite('meteor');
          this.place(s, pr.used ? def.carvingUsed : def.carving, wx, 0, wz, 1.9);
          break;
        }
        case 'fungus':
          this.place(s, 'fungus', wx + ((pr.x * 7) % 5) * 0.12 - 0.25, 0, wz + ((pr.y * 3) % 5) * 0.12 - 0.25, 0.7);
          break;
        case 'portal': {
          const pulse = 1.8 + Math.sin(this.time * 4) * 0.15;
          this.place(s, 'proj_shadow', wx, 0.2, wz, pulse);
          break;
        }
        case 'town_portal': {
          const pulse = 2.1 + Math.sin(this.time * 3) * 0.1;
          this.place(s, 'town_portal', wx, 0, wz, pulse);
          break;
        }
      }
    }

    for (const pk of floor.pickups) {
      if (!near(pk.x, pk.y)) continue;
      const s = this.sprite(`k:${pk.id}`);
      const hover = 0.25 + Math.sin(this.time * 3 + pk.x) * 0.06;
      let art = 'pickup_bag';
      let ramp: readonly [string, string, string, string] | undefined;
      if (pk.flaskShard) { art = 'ic_shard'; ramp = ['#12383b', '#26716e', '#67c6b6', '#dcfff7']; }
      else if (pk.keyId && !pk.items.length) art = 'ic_key';
      else if (pk.items.length === 1) {
        const ic = itemIcon(pk.items[0]);
        art = ic.icon;
        ramp = ic.ramp;
      } else if (!pk.items.length) art = 'pickup_gold';
      const onFloor = art === 'pickup_bag' || art === 'pickup_gold';
      this.place(s, art, tileX(pk.x), onFloor ? 0 : hover, tileZ(pk.y), onFloor ? 0.7 : 0.55, ramp);
    }

    for (const marker of floor.thrown ?? []) {
      if (!near(marker.x, marker.y)) continue;
      const art = itemBase(marker.base).thrown?.groundSprite;
      if (!art) continue;
      const s = this.sprite(`th:${marker.base}:${marker.x}:${marker.y}`);
      this.placeFlat(s, art, tileX(marker.x), tileZ(marker.y), 0.62);
    }

    for (const morsel of floor.morsels ?? []) {
      if (!near(morsel.x, morsel.y)) continue;
      const s = this.sprite(`morsel:${morsel.id}`);
      const age = world.run.stats.time - morsel.droppedAt;
      const dish = MORSEL_ART[morsel.kind];
      this.place(s, dish.art, tileX(morsel.x), 0.08, tileZ(morsel.y), dish.height);
      // Over the last third of its life it goes off: a mouldy olive creeping in.
      const rot = clamp((age - MORSEL_ROT_SECONDS * 2 / 3) / (MORSEL_ROT_SECONDS / 3), 0, 1);
      if (rot > 0) s.mat.uniforms.uTint.value.set(0.2, 0.22, 0.1, 0.65 * rot);
    }

    if (a.ward && near(a.ward.x, a.ward.y)) {
      const s = this.sprite('sigil:threshold');
      // The art drawn for this, not the trap plate it was borrowing.
      //
      // The ward is always the tile you are standing on — step off it and it is
      // gone — and at eye height your own tile sits entirely below the frustum:
      // the floor only starts being visible about two tiles ahead. So this
      // sprite is drawn every frame and cannot be seen, and widening it just
      // spills light over tiles that are not warded. The cue a player actually
      // reads is the glow at the bottom of the screen and the status line, both
      // in the HUD; this stays for the moment you are knocked off the tile or
      // the camera is ever lowered. It dims over the last two seconds.
      const art = a.ward.t <= 2 ? 'ward_threshold_dim' : 'ward_threshold';
      this.placeFlat(s, art, tileX(a.ward.x), tileZ(a.ward.y), 0.96);
      const pulse = 0.4 + 0.3 * Math.sin(this.time * 6);
      s.mat.uniforms.uTint.value.set(1, 0.88, 0.5, a.ward.t <= 2 ? pulse * 0.55 : pulse);
    }

    for (const t of floor.torches) {
      if (!near(t.x, t.y)) continue;
      const wx = tileX(t.x) + DX[t.side] * (TILE / 2 - 0.02);
      const wz = tileZ(t.y) + DY[t.side] * (TILE / 2 - 0.02);
      const sc = this.sprite(`ts:${t.x},${t.y},${t.side}`);
      this.place(sc, 'sconce', wx, 1.25, wz, 0.55);
      // Sconce sits flat on its wall.
      const r = turnRight(t.side);
      sc.mesh.rotation.set(0, Math.atan2(DX[r], DY[r]) - Math.PI / 2, 0);
      const fl = this.sprite(`tf:${t.x},${t.y},${t.side}`);
      const frame = Math.floor(this.time * 9 + t.x * 3 + t.y) % 3;
      this.place(fl, `flame_${frame}`, wx - DX[t.side] * 0.12, 1.55, wz - DY[t.side] * 0.12, 0.5);
    }

    for (const pr of world.projectiles) {
      // A cast bolt and a parried one both start on your tile, which is where
      // the camera is, and a sprite at zero distance blew up to fill the whole
      // screen. So nothing is drawn inside your own head, and from there it
      // grows out of the cast: a third of its size just in front of you, full
      // size a tile and a half out. Its centre stays at the same height.
      const near = Math.hypot(pr.x * TILE - this.camera.position.x, pr.y * TILE - this.camera.position.z) / TILE;
      if (near < 0.45) continue;
      const size = 0.7 * clamp((near - 0.45) / 1.05, 0.3, 1);
      const s = this.sprite(`j:${pr.id}`);
      // A spell bolt alternates two frames (flame, glint) so it never hangs
      // in the air like a pasted sticker; each bolt starts on its own beat.
      const art = pr.spell && Math.floor(this.time * 10 + pr.id) % 2 ? `${pr.sprite}_b` : pr.sprite;
      this.place(s, art, pr.x * TILE, 1.3 - size / 2, pr.y * TILE, size);
      if (pr.sprite.startsWith('proj_arrow')) {
        s.mesh.rotation.set(0, this.camera.rotation.y, Math.atan2(-pr.dy, pr.dx));
      } else if (pr.spell) {
        // A spell bolt is drawn head-up. Turn it by
        // its flight *as you see it*: away from you is up the screen (towards
        // the horizon, its trail coming back at you), across your view is
        // sideways. By compass heading instead, a bolt cast straight ahead
        // would lean a different way on every corridor.
        const fwd = p.facing, right = turnRight(p.facing);
        const away = pr.dx * DX[fwd] + pr.dy * DY[fwd];
        const across = pr.dx * DX[right] + pr.dy * DY[right];
        s.mesh.rotation.set(0, this.camera.rotation.y, Math.atan2(away, across) - Math.PI / 2);
      }
    }

    // Hitscan marks. Smite: a streak of light standing over the tile, tall
    // as the room, narrowing and fading. Hex: a puff of violet smoke that
    // swells as it thins. A miss is the same mark, smaller and fainter.
    for (const fx of world.spellFx) {
      if (!near(fx.x, fx.y)) continue;
      const k = clamp(fx.t / SPELL_FX_SECONDS[fx.kind], 0, 1);
      const s = this.sprite(`fx:${fx.id}`);
      const scale = fx.miss ? 0.6 : 1;
      // Drawn a little in front of what it struck, towards you, or the body
      // standing on the same tile hides most of it.
      let wx = tileX(fx.x), wz = tileZ(fx.y);
      const tx = this.camera.position.x - wx, tz = this.camera.position.z - wz;
      const len = Math.hypot(tx, tz);
      if (len > 0.01) {
        wx += (tx / len) * TILE * 0.35;
        wz += (tz / len) * TILE * 0.35;
      }
      if (fx.kind === 'meteor') {
        const force = fx.weak ? 0.75 : 1;
        if (fx.t < METEOR_FALL_SECONDS) {
          const fall = clamp(fx.t / METEOR_FALL_SECONDS, 0, 1);
          // Flip the bolt so its white-hot head leads down and its tail trails up.
          this.place(s, Math.floor(fx.t * 24) % 2 ? 'proj_fireball_b' : 'proj_fireball', wx, WALL_H * (1 - fall * fall), wz, 1.8 * force);
          s.mesh.rotation.z = Math.PI;
          s.mesh.scale.x *= 0.65;
        } else {
          const impact = clamp((fx.t - METEOR_FALL_SECONDS) / (SPELL_FX_SECONDS.meteor - METEOR_FALL_SECONDS), 0, 1);
          const bloom = (0.9 + 1.8 * Math.sin(Math.PI * impact)) * force;
          this.place(s, impact < 0.5 ? 'fx_blast' : 'fx_blast_b', wx, 0.05, wz, bloom);
          const scorch = this.sprite(`meteor:ground:${fx.id}`);
          this.placeFlat(scorch, 'fx_blast_b', tileX(fx.x), tileZ(fx.y), (0.8 + impact * 2.8) * force);
          scorch.mat.uniforms.uTint.value.set(0.7, 0.12, 0, impact * 0.7);
        }
        continue;
      }
      // Sprites are alpha-tested, not blended, so a mark cannot fade: the
      // streak narrows to a thread instead, and the smoke swells then shrinks.
      if (fx.kind === 'smite') {
        const art = Math.floor(fx.t * 20) % 2 ? 'fx_smite_b' : 'fx_smite';
        this.place(s, art, wx, 0, wz, WALL_H * scale);
        s.mesh.scale.x *= Math.max(0.08, 1 - k);
        s.mat.uniforms.uTint.value.set(1, 0.97, 0.85, 0.5 * (1 - k));
      } else {
        const size = (k < 0.6 ? 0.8 + 0.6 * (k / 0.6) : 1.4 * (1 - (k - 0.6) / 0.4) + 0.1) * scale;
        // Hex's smoke, a spore cloud and a burst of fire share the one shape.
        const art = fx.kind === 'poof' ? 'fx_poof' : `fx_${fx.kind}`;
        this.place(s, k < 0.45 ? art : `${art}_b`, wx, 0.15, wz, size * (fx.kind === 'poof' || fx.kind === 'frost' ? 1 : 1.5));
      }
    }

    for (const [k, s] of this.sprites) {
      if (!s.seen) {
        s.mesh.visible = false;
        this.spare.push(s);
        this.sprites.delete(k);
      }
    }

    // --- Viewmodel ---------------------------------------------------------------
    this.updateDrips(dt);
    if (viewmodel) this.updateViewmodel(world, dt, flick(0));

    // --- Draw ---------------------------------------------------------------------
    const pu = this.post.material.uniforms;
    this.flash.w = Math.max(0, this.flash.w - dt * 1.6);
    if (viewmodel) pu.uFlash.value.copy(this.flash);
    else pu.uFlash.value.set(0, 0, 0, 0);
    // Polled per frame, not pushed: the settings slider stays live with no
    // wiring, and dev arenas using this renderer get it for free.
    pu.uBrightness.value = brightness.get();
    const hpFrac = p.hp / world.derived.maxHp;
    pu.uLowHp.value = hpFrac < 0.3 ? 0.5 + 0.5 * Math.sin(this.time * 5) : 0;
    pu.uMono.value = this.mono;
    let fade = 0;
    if (a.transition) fade = a.transition.t < 0.45 ? a.transition.t / 0.45 : Math.max(0, 1 - (a.transition.t - 0.45) / 0.45);
    pu.uFade.value = Math.max(fade, this.deathFade * 0.85);

    this.renderer.setRenderTarget(this.target);
    this.renderer.setClearColor(this.shared.uFogColor.value, 1);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (viewmodel) {
      this.renderer.clearDepth();
      this.renderer.render(this.vmScene, this.vmCamera);
    }
    this.post.render(this.renderer, this.target);
  }

  private updateViewmodel(world: World, _dt: number, flicker: number): void {
    const a = world.anim;
    const W = this.lowW, H = LOW_H;
    const art = this.dressWeapon(world.weaponArt(), world);
    const ramp = art.materialId ? findMaterial(art.materialId)?.ramp : undefined;
    const key = art.id + (art.materialId ?? '');
    const w = this.vmWeapon;
    if (key !== this.vmKey) {
      this.vmKey = key;
      w.mat.uniforms.map.value = artTexture(art.id, ramp);
    }
    // Torch-lit: tint the viewmodel by the torch colour, flickering.
    const biome = biomeForFloor(world.floor);
    const tc = VM_TINT.copy(cachedColor(biome.torch)).lerp(WHITE, 0.6);
    this.vmShared.uAmbient.value.setRGB(tc.r * 0.85 * flicker, tc.g * 0.85 * flicker, tc.b * 0.85 * flicker);
    this.vmShared.uLightCount.value = 0;

    // The scale below normalises each viewmodel by its canvas height,
    // so art alone can never make one weapon read as bigger than another — a
    // dagger and a greatsword came out the same size in the same corner of the
    // frame. Two-handed weapons get their own pose instead: held up and across
    // the middle of the view rather than tucked at the right hip, half again as
    // tall, swaying harder with the walk, and winding up further because the
    // data already says they take longer to swing. Everything a player can see
    // about the grip, they see here.
    // A cast has its own pose: the stone comes up into the centre of the view
    // and rises as it charges, so the wind-up is something you watch rather
    // than something you time in your head.
    const casting = a.cast;
    const twoHanded = !casting && world.derived.twoHanded;
    const size = artSize(art.id);
    const scale = (H * (twoHanded ? 0.74 : casting ? 0.56 : 0.5)) / size.h;
    const walking = a.moveT < 1 ? a.moveT : 0;
    const sway = twoHanded ? 1.7 : 1;
    const bobX = Math.sin((a.steps + walking) * Math.PI) * 4 * sway;
    const bobY = Math.abs(Math.cos((a.steps + walking) * Math.PI)) * 4 * sway;
    // A Stave is held off to the right of the two-handed spot: it is cast
    // from as much as swung, and its crown would stand over whatever you aim at.
    const stave = twoHanded && world.derived.conduitHand === 'weapon';
    let x = W * (stave ? 0.68 : twoHanded ? 0.56 : casting ? 0.5 : 0.74) + bobX;
    let y = H * 0.12 - bobY - 8;
    let rot = twoHanded ? -0.05 : casting ? 0 : -0.18;
    // A throw runs through the same `anim.attack` states as a swing, because it
    // is the same wind-up and recovery machinery — but a thrown weapon has no
    // viewmodel of its own, so those states were animating whatever melee
    // weapon happened to be in your hands. Hurling a javelin swung your
    // greatsword. The shaft leaves the body; the hands stay where they are.
    if (casting) {
      // `t` counts down, so this runs 0 → 1 over the cast.
      const total = Math.max(0.01, findSigil(casting.id)?.cast ?? 0.5);
      const k = 1 - clamp(casting.t / total, 0, 1);
      y += 26 * k;
      rot = Math.sin(this.time * 22) * 0.05 * k;
    } else if (a.attackSpell && world.derived.conduitHand === 'weapon') {
      // A Stave is the conduit: it comes up and in, crown first, as the
      // spell gathers, and settles back through the recovery.
      const k = a.attack === 'windup'
        ? clamp(a.attackT / Math.max(0.01, a.attackDur), 0, 1)
        : a.attack === 'recover' ? 1 - clamp(a.attackT / Math.max(0.01, a.attackDur), 0, 1) : 0;
      x -= 18 * k;
      y += 34 * k;
      rot += 0.05 * k;
    } else if (a.attackThrow || a.attackSpell) {
      // Deliberately nothing: a throw leaves the body and a spell leaves the
      // conduit in the other hand, so the weapon hand holds still.
    } else if (a.attack === 'windup') {
      const k = a.attackT / Math.max(0.01, a.attackDur);
      x += (twoHanded ? 40 : 22) * k;
      y += (twoHanded ? 52 : 30) * k;
      rot -= (twoHanded ? 0.95 : 0.55) * k;
    } else if (a.attack === 'recover') {
      const k = Math.min(1, a.attackT / 0.12);
      const back = Math.max(0, (a.attackT - 0.12) / Math.max(0.01, a.attackDur - 0.12));
      const reach = twoHanded ? 1.5 : 1;
      x += (22 - 110 * k + 88 * back) * reach;
      y += (30 - 60 * k + 30 * back) * reach;
      rot = (twoHanded ? -1.0 : -0.73) + (twoHanded ? 2.3 : 1.6) * k - (twoHanded ? 1.5 : 1.05) * back;
    }
    // The weapon hand yields only to a real guard: with a shield the arm
    // drops aside as the shield comes up, but a conduit flick or a Stave
    // leaves the weapon where it is.
    if (world.derived.hasShield) y -= a.blockRaise * 30;
    y -= this.deathFade * 120;
    w.mesh.scale.set(size.w * scale, size.h * scale, 1);
    w.mesh.position.set(x, y + (size.h * scale) / 2, 0);
    w.mesh.rotation.set(0, 0, rot);

    const sh = this.vmShield;
    // Asked of the derived player, not the slot: a two-hander leaves the shield
    // in the pack, and a shield still sitting in the offhand of a save that
    // predates the rule must not be drawn on an arm that is holding a maul.
    // While calling shafts back the left hand comes up to meet them — the
    // bare receiving hand, with the shield lowered — so the call reads on the
    // body rather than only in the log. Shafts are collected the moment they
    // reach the player tile, which is where the raised hand is.
    const retrieving = !!a.retrieving;
    // Only a conduit in the offhand is drawn there; a Stave is the weapon.
    const conduit = world.derived.conduitHand === 'offhand' ? world.derived.conduit : null;
    const offhand = !retrieving && (world.derived.hasShield || conduit) ? world.state.equipment.offhand : null;
    // A spell comes up out of the conduit: the hand rises through the wind-up
    // and the stone flares for the back half of it and the release.
    const spellLift = conduit && a.attackSpell && a.attack !== 'idle'
      ? (a.attack === 'windup' ? clamp(a.attackT / Math.max(0.01, a.attackDur), 0, 1) : 1 - clamp(a.attackT / Math.max(0.01, a.attackDur), 0, 1))
      : 0;
    const lit = !!conduit && !!a.attackSpell && (a.attack === 'recover' || spellLift > 0.5);
    sh.mesh.visible = !!offhand || retrieving;
    if (sh.mesh.visible) {
      const sramp = offhand?.materialId ? findMaterial(offhand.materialId)?.ramp : undefined;
      const texId = offhand ? (lit && conduit ? conduit.castViewmodel : viewmodelFor(itemBase(offhand.ref))) : 'vm_hand';
      const tex = artTexture(texId, sramp);
      if (sh.mat.uniforms.map.value !== tex) sh.mat.uniforms.map.value = tex;
      // Sized off the art, not a constant: the box is 24 rows tall but a
      // denser sprite (the bare hand is drawn at 2×) rides the same pose at
      // the same on-screen size with finer pixels.
      const box = artSize(texId);
      // A conduit is drawn larger than a shield (its canvas is a weapon's
      // height) and never sinks fully out of view: the stone peeks in at rest,
      // so you can see what is in your hand before you cast it.
      const held = !!conduit && !retrieving;
      const ss = (H * (held ? 0.62 : 0.42)) / box.h;
      const raise = Math.max(a.blockRaise, retrieving ? 1 : 0, spellLift, held ? 0.62 : 0);
      sh.mesh.scale.set(box.w * ss, box.h * ss, 1);
      // Mostly out of frame until raised.
      sh.mesh.position.set(W * 0.16 + raise * W * 0.16 - bobX * 0.5, -H * 0.12 + raise * H * 0.4 - bobY - this.deathFade * 120, 0);
      // A small beckoning pulse follows each shaft's channel timer.
      const beckon = a.retrieving ? Math.sin((1 - a.retrieving.t / 0.75) * Math.PI) : 0;
      sh.mesh.position.y += beckon * H * 0.008;
      sh.mesh.rotation.set(0, 0, 0.2 - raise * 0.2 - beckon * 0.035);
      // The shield flares white while a parry would land, so the window is
      // something you learn to see rather than something you read about.
      const flare = world.parryWindow && !conduit ? 0.38 : lit ? 0.22 : 0;
      sh.mat.uniforms.uTint.value.set(1, 0.95, 0.75, flare);
    }
  }

  dispose(): void {
    this.lava.dispose();
    this.level?.dispose();
    for (const s of this.sprites.values()) s.mat.dispose();
    for (const s of this.spare) s.mat.dispose();
    this.target.dispose();
    this.renderer.dispose();
  }
}

export { WALL_H };
