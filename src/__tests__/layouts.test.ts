import { describe, expect, it } from 'vitest';
import { DIRS, DX, DY } from '../core/dir';
import { BIOMES } from '../data/biomes';
import { FLOOR, Floor, WALL, generateFloor, stairsFront } from '../systems/dungeon';
import { CAMPFIRE_DEPTH, LAYOUTS } from '../systems/layouts';

const bareOf = (v: unknown) => JSON.parse(JSON.stringify(v, (k, x) => (k === 'uid' ? undefined : x)));
const each = (n: number, fn: (f: Floor, bare: Floor, name: string) => void) => {
  for (const b of BIOMES) for (const depth of b.depths) for (let seed = 1; seed <= n; seed++) {
    fn(generateFloor(seed, depth, 'hard', false, b.id), generateFloor(seed, depth, 'hard', false, b.id, { plain: true }), `${b.id} d${depth} seed ${seed}`);
  }
};

/** Everything you can walk to from the stair up; locked doors and hidden walls count as ways through only if asked. */
function reach(f: Floor, keys: boolean): Set<number> {
  const shut = new Set(f.props.filter((p) => p.blocking).map((p) => p.y * f.width + p.x));
  if (!keys) for (const d of f.doors) if (d.locked) shut.add(d.y * f.width + d.x);
  const through = new Set(keys ? f.secrets.map((s) => s.y * f.width + s.x) : []);
  const from = stairsFront(f.stairs.find((s) => !s.down)!);
  const q = [from.y * f.width + from.x], seen = new Set(q);
  for (let h = 0; h < q.length; h++) for (const d of DIRS) {
    const n = q[h] + DX[d] + DY[d] * f.width;
    if (seen.has(n) || shut.has(n) || (f.tiles[n] !== FLOOR && !through.has(n))) continue;
    seen.add(n);
    q.push(n);
  }
  return seen;
}

describe('the shape of a floor', () => {
  it('every biome has one, and it is the same floor every time', () => {
    for (const b of BIOMES) {
      expect(LAYOUTS[b.id], b.id).toBeDefined();
      const make = () => generateFloor(5, b.depths[0], 'hard', false, b.id);
      expect(JSON.stringify(make().tiles)).toBe(JSON.stringify(make().tiles));
    }
  });

  it('moves nothing that was placed, and buries nothing', () => {
    each(6, (f, bare, name) => {
      for (const k of ['doors', 'stairs', 'secrets', 'pickups', 'traps', 'keys'] as const) expect(bareOf(f[k]), `${name} ${k}`).toEqual(bareOf(bare[k]));
      expect(f.enemies.map((e) => [e.id, e.def, e.x, e.y, e.hp]), name).toEqual(bare.enemies.map((e) => [e.id, e.def, e.x, e.y, e.hp]));
      const solid = (g: Floor) => g.props.filter((p) => p.kind !== 'icicle');
      expect(solid(f).slice(0, solid(bare).length), name).toEqual(solid(bare));
      for (const o of [...f.enemies, ...f.pickups, ...f.props, ...(f.traps ?? []), ...f.torches]) expect(f.tiles[o.y * f.width + o.x], name).toBe(FLOOR);
      for (const t of f.torches) expect(f.tiles[(t.y + DY[t.side]) * f.width + t.x + DX[t.side]], `${name} torch`).toBe(WALL);
    });
  }, 30_000);

  it('cuts nothing off, and opens nothing that was sealed', () => {
    each(6, (f, bare, name) => {
      const all = reach(f, true);
      for (let i = 0; i < f.tiles.length; i++) {
        if (f.tiles[i] !== FLOOR || f.props.some((p) => p.blocking && p.y * f.width + p.x === i)) continue;
        expect(all.has(i), `${name} tile ${i % f.width},${(i / f.width) | 0}`).toBe(true);
      }
      const open = reach(f, false);
      for (const r of f.rooms) if (r.role === 'vault' || r.role === 'secret') {
        for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) expect(open.has(y * f.width + x), `${name} ${r.role}`).toBe(false);
      }
      // Whatever could be walked up to on the bare floor still can, and so can everything new.
      const was = reach(bare, true);
      const beside = (p: { x: number; y: number }, set: Set<number>) => DIRS.some((d) => set.has((p.y + DY[d]) * f.width + p.x + DX[d]));
      for (const p of f.props) if (p.blocking && (beside(p, was) || !bare.props.some((q) => q.id === p.id))) expect(beside(p, all), `${name} ${p.kind}`).toBe(true);
    });
  }, 30_000);

  it('burns one campfire on nearly every floor from depth 2, never on the first', () => {
    let floors = 0, fires = 0;
    each(6, (f, _bare, name) => {
      const n = f.props.filter((p) => p.kind === 'campfire').length;
      expect(n, name).toBeLessThanOrEqual(1);
      if (f.depth < CAMPFIRE_DEPTH) expect(n, name).toBe(0);
      else { floors++; fires += n; }
    });
    expect(fires / floors).toBeGreaterThan(0.97);
  }, 30_000);
});
