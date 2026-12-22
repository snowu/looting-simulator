import type { LawId } from './laws';

export interface BiomeDef {
  id: string;
  name: string;
  depths: number[];
  wall: string;
  /** Alternate wall texture, mixed in for variety. */
  wallAlt: string;
  /** Position-hashed wall choices; repeated IDs provide weighting. */
  wallVariants?: string[];
  /** Wall texture hinting at a secret passage. */
  wallSecret: string;
  floor: string;
  floorVariants?: string[];
  ceiling: string;
  ceilingVariants?: string[];
  /**
   * Timber sets along straight tunnels: every `every`th tile of a one-wide
   * corridor gets a cap beam across its ceiling (`capX` for a tunnel running
   * north-south, so the beam spans west-east; `capZ` the other way) and a
   * post on the wall at each end of it. Rare by construction, so there is
   * never a beam over every tile boundary.
   */
  timberSets?: { capX: string; capZ: string; post: string; every: number };
  door: string;
  fog: string;
  ambient: string;
  torch: string;
  /** Chance per room-wall tile of a torch sconce. */
  torchDensity: number;
  /** Extra coloured glows (e.g. fungus) scattered on the floor. */
  glow?: { color: string; density: number; sprite: string };
  /** Enemy families that are more common on this floor. */
  favoredEnemies?: string[];
  /** Elemental theme: aligned creatures are favored and the opposite is excluded. */
  element?: 'fire' | 'frost';
  /** Soft ground: Tunnel Stalkers start buried, and cracked walls hide more ore. */
  earth?: boolean;
  /** Burial ground: a Gravecaller may come to raise the dead here. */
  graves?: boolean;
  /** The breakable container its rooms are furnished with. Absent means urns. */
  vessel?: 'barrel' | 'root_cache';
  /** Ice: icicles hang from the roof, and the walls and floor glint. */
  frozen?: boolean;
  /** Heat: lava drips and bursts, glowing crust and iron, and furnace walls. */
  molten?: boolean;
  /** Standing water over the floor: every step splashes and the roof drips. */
  flooded?: boolean;
  /** Its roof is the ground of the floor above, which it tunnels under. */
  ceilingFromAbove?: boolean;
  /** The biome's law (`src/data/laws.ts`): a rule you can turn against the floor. */
  law?: LawId;
}

export const FINAL_DEPTH = 6;

export const BIOMES: BiomeDef[] = [
  {
    id: 'crypt', name: 'The Ossuary', depths: [1, 2],
    wall: 'wall_crypt', wallAlt: 'wall_crypt_b', wallSecret: 'wall_crypt_s',
    // Bone niches about one face in eight, as ever; a memorial or a tended
    // alcove is rarer, so each still reads as something you came across.
    wallVariants: [...Array(12).fill('wall_crypt'), 'wall_crypt_b', 'wall_crypt_b', 'wall_crypt_epitaph', 'wall_crypt_candles'],
    // A grave lid or a drain now and then, about one tile in eight.
    floorVariants: [...Array(14).fill('floor_crypt'), 'floor_crypt_grave', 'floor_crypt_drain'],
    floor: 'floor_crypt', ceiling: 'ceil_crypt', door: 'door_wood',
    fog: '#040308', ambient: '#24212e', torch: '#ffc488', torchDensity: 0.07,
    graves: true, law: 'restless',
  },
  {
    id: 'mines', name: 'The Deep Mines', depths: [3, 4],
    wall: 'wall_mine', wallAlt: 'wall_mine_b', wallSecret: 'wall_mine_s',
    // Spoil with copper in it about one tile in eight, a dropped pick rarer.
    floorVariants: [...Array(13).fill('floor_mine'), 'floor_mine_ore', 'floor_mine_ore', 'floor_mine_pick'],
    floor: 'floor_mine', ceiling: 'ceil_mine', door: 'door_wood',
    timberSets: { capX: 'ceil_mine_cap_x', capZ: 'ceil_mine_cap_z', post: 'wall_mine_set', every: 4 },
    fog: '#080503', ambient: '#2a2016', torch: '#ffb870', torchDensity: 0.06,
    earth: true, vessel: 'barrel', law: 'collapse',
  },
  {
    id: 'throne', name: 'The Ashen Throne', depths: [6],
    wall: 'wall_throne', wallAlt: 'wall_throne_b', wallSecret: 'wall_throne_s',
    wallVariants: [...Array(11).fill('wall_throne'), 'wall_throne_b', 'wall_throne_b', 'wall_throne_b', 'wall_throne_arms', 'wall_throne_split'],
    floor: 'floor_throne', ceiling: 'ceil_throne', door: 'door_iron',
    fog: '#090103', ambient: '#2a1014', torch: '#ff9a6a', torchDensity: 0.08,
  },
  {
    id: 'catacombs', name: 'The Sunken Catacombs', depths: [1, 2, 3],
    wall: 'wall_catacombs', wallAlt: 'wall_catacombs_b', wallSecret: 'wall_catacombs_s',
    // The Ossuary's masonry under water: the tide line is what tells them apart.
    wallVariants: [...Array(9).fill('wall_catacombs'), ...Array(4).fill('wall_catacombs_tide'), 'wall_catacombs_b', 'wall_catacombs_b', 'wall_catacombs_shelf'],
    floor: 'floor_cave', ceiling: 'ceil_crypt', door: 'door_wood',
    fog: '#061013', ambient: '#20333b', torch: '#86c9d4', torchDensity: 0.035,
    glow: { color: '#55b9bc', density: 0.025, sprite: 'fungus' },
    favoredEnemies: ['rat', 'bat', 'skeleton', 'drowned_bones'],
    graves: true, flooded: true,
    law: 'flood',
  },
  {
    id: 'burrows', name: 'The Vermin Burrows', depths: [1, 2, 3],
    wall: 'wall_burrows', wallAlt: 'wall_burrows_b', wallSecret: 'wall_burrows_s',
    wallVariants: ['wall_burrows', 'wall_burrows', 'wall_burrows_b', 'wall_burrows_stones', 'wall_burrows_claws'],
    // Burrows inherit the preceding floor's ground texture at render time.
    // Keep a packed-earth roof as the depth-1 fallback, where no preceding floor exists.
    floor: 'floor_burrows', ceiling: 'ceil_burrows', door: 'door_wood',
    fog: '#0e0904', ambient: '#3a2b1a', torch: '#ffbb70', torchDensity: 0.055,
    favoredEnemies: ['rat', 'bat', 'spider', 'goblin', 'tunnel_stalker', 'mole'],
    earth: true, vessel: 'root_cache', ceilingFromAbove: true, law: 'noise',
  },
  {
    id: 'frostvault', name: 'The Frost Vault', depths: [3, 4, 5],
    wall: 'wall_frostvault', wallAlt: 'wall_frostvault_b', wallSecret: 'wall_frostvault_s',
    wallVariants: ['wall_frostvault', 'wall_frostvault_glaze', 'wall_frostvault_fall', 'wall_frostvault_split', 'wall_frostvault_grate'],
    floorVariants: ['floor_frostvault', 'floor_frostvault_ice'],
    floor: 'floor_frostvault', ceiling: 'ceil_frostvault', door: 'door_iron',
    fog: '#050b17', ambient: '#23344c', torch: '#a9d5ff', torchDensity: 0.04, element: 'frost',
    favoredEnemies: ['frost_wisp', 'skeleton_archer', 'skeleton_shield', 'icebound_guard', 'elemental_frost'],
    frozen: true,
    law: 'treacherous',
  },
  {
    id: 'emberworks', name: 'The Emberworks', depths: [3, 4, 5],
    wall: 'wall_emberworks', wallAlt: 'wall_emberworks_b', wallSecret: 'wall_emberworks_s',
    wallVariants: ['wall_emberworks', 'wall_emberworks', 'wall_emberworks_seam', 'wall_emberworks_pool', 'wall_emberworks_grate'],
    ceilingVariants: ['ceil_emberworks', 'ceil_emberworks_shelf', 'ceil_emberworks_blister', 'ceil_emberworks_split'],
    floorVariants: ['floor_emberworks', 'floor_emberworks_shelf', 'floor_emberworks_shards', 'floor_emberworks_vent'],
    floor: 'floor_emberworks', ceiling: 'ceil_emberworks', door: 'door_iron',
    fog: '#160603', ambient: '#483022', torch: '#ff7848', torchDensity: 0.09, element: 'fire',
    favoredEnemies: ['ember_wisp', 'flame_wraith', 'goblin_shield', 'cinder_raider'],
    molten: true,
    law: 'vents',
  },
  {
    id: 'sporegrove', name: 'The Sporegrove', depths: [3, 4, 5],
    wall: 'wall_cave', wallAlt: 'wall_cave_b', wallSecret: 'wall_cave_s',
    // Plain rock most of the time; moss is common, crystal and fungus shelves
    // rare enough that two shelf faces seldom sit side by side.
    wallVariants: ['wall_cave', 'wall_cave', 'wall_cave', 'wall_cave', 'wall_cave_b', 'wall_cave_moss', 'wall_cave_moss', 'wall_cave_shelf'],
    // Mostly the puddled floor; bare earth and a mossy patch break it up.
    floorVariants: ['floor_cave', 'floor_cave', 'floor_cave', 'floor_cave_dirt', 'floor_cave_moss'],
    floor: 'floor_cave', ceiling: 'ceil_cave', door: 'door_wood',
    fog: '#071007', ambient: '#293c22', torch: '#b8dc78', torchDensity: 0.025,
    glow: { color: '#9acf65', density: 0.085, sprite: 'fungus' },
    favoredEnemies: ['spider', 'ghoul', 'bat', 'spore_hunter', 'bog_seraph'],
    vessel: 'barrel',
    law: 'spores',
  },
];

/**
 * The old depth-5 biome remains readable for saves made before Sporegrove
 * replaced its duplicate walls. It is not selectable for newly generated
 * floors and is intentionally absent from the art sheet.
 */
const LEGACY_BIOMES: BiomeDef[] = [
  {
    id: 'caverns', name: 'The Glowing Warrens', depths: [5],
    wall: 'wall_cave', wallAlt: 'wall_cave_b', wallSecret: 'wall_cave_s',
    floor: 'floor_cave', ceiling: 'ceil_cave', door: 'door_iron',
    fog: '#020705', ambient: '#1c3028', torch: '#ffc890', torchDensity: 0.045,
    glow: { color: '#40e0c0', density: 0.05, sprite: 'fungus' },
    vessel: 'barrel',
  },
];

export function biomeForDepth(depth: number, seed?: number): BiomeDef {
  const choices = BIOMES.filter((b) => b.depths.includes(depth));
  if (!choices.length) return BIOMES.find((b) => b.id === 'throne')!;
  return choices[seed === undefined ? 0 : (seed >>> 0) % choices.length];
}

export function biomeForFloor(floor: { biome: string; depth: number }): BiomeDef {
  return BIOMES.find((b) => b.id === floor.biome)
    ?? LEGACY_BIOMES.find((b) => b.id === floor.biome)
    ?? biomeForDepth(floor.depth);
}

/** The roof texture for a floor, including the Burrows' transition from above. */
export function ceilingForFloor(
  floor: { biome: string; depth: number },
  previous?: { biome: string; depth: number },
): string {
  const biome = biomeForFloor(floor);
  return biome.ceilingFromAbove && previous ? biomeForFloor(previous).floor : biome.ceiling;
}
