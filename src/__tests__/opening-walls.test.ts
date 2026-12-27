import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { BIOMES } from '../data/biomes';
import { createShared } from '../render/ps1';
import { buildLevel } from '../render/level-mesh';
import { FLOOR, Floor, generateFloor } from '../systems/dungeon';

// No canvas here, and the picture on a face is not what is being tested.
vi.mock('../render/art-cache', async (load) => ({ ...(await load<object>()), artTexture: () => new THREE.Texture() }));

/** Every face laid into the level itself: not the doors, nor the boxes that stand in an opening. */
function faces(floor: Floor): string[] {
  const level = buildLevel(floor, createShared());
  const out: string[] = [];
  for (const mesh of level.root.children) {
    if (!(mesh instanceof THREE.Mesh) || mesh.geometry instanceof THREE.BoxGeometry) continue;
    const at = mesh.geometry.getAttribute('position'), index = mesh.geometry.getIndex()!;
    for (let i = 0; i < index.count; i += 3) {
      out.push([0, 1, 2].map((k) => { const v = index.getX(i + k); return [at.getX(v), at.getY(v), at.getZ(v)].map((n) => n.toFixed(2)).join(','); }).join(' '));
    }
  }
  level.dispose();
  return out.sort();
}

describe('walls that open during a delve', () => {
  // The level is built once. A wall that opens later has to have its floor,
  // roof and sides laid already, or you look through it into the void.
  it.each(BIOMES.map((b) => b.id))('leave no hole behind them: %s', (biome) => {
    let secrets = 0, cracks = 0;
    for (let seed = 1; seed <= 5; seed++) {
      const floor = generateFloor(seed, 4, 'hard', false, biome);
      const before = faces(floor);
      for (const s of floor.secrets) { s.found = true; floor.tiles[s.y * floor.width + s.x] = FLOOR; secrets++; }
      for (const c of floor.cracks ?? []) { c.broken = true; floor.tiles[c.y * floor.width + c.x] = FLOOR; cracks++; }
      expect(before).toEqual(faces(floor));
    }
    expect(secrets + cracks).toBeGreaterThan(0);
  }, 30_000);
});
