/**
 * The shape of a floor: what makes a burrow a burrow and not a crypt with
 * different wallpaper.
 *
 * Every floor is dug the same way first (rooms, tunnels, doors, monsters,
 * loot). This pass then reworks the finished floor in its biome's own manner,
 * on its own dice, and moves nothing that was placed: it only opens rock, or
 * fills floor nobody is using. So fights and loot stay as balanced as they
 * were, and what changes is the ground they happen on.
 *
 * Two promises hold for every tool below. A locked vault, a hidden room, the
 * throne and every door stay as sealed as they were (`canOpen`), and
 * everything you could reach before you still can (`tryFill`).
 */
import { DIRS, DX, DY, Dir } from '../core/dir';
import { biomeForFloor } from '../data/biomes';
import { Rng, createRng, hashString } from '../core/rng';
import { FLOOR, Floor, PILLAR, Prop, Room, WALL, stairsFront } from './dungeon';

type Tool = 'cave' | 'arches' | 'colonnade' | 'core' | 'niches' | 'drifts' | 'halls' | 'canals' | 'loops' | 'chambers';

/** How each biome is built, in order. Absent means the plain rooms and tunnels. */
export const LAYOUTS: Record<string, readonly Tool[]> = {
  /** Cross-shaped chapels, pillared crypts, burial niches along the passages. */
  crypt: ['loops', 'chambers', 'colonnade', 'niches'],
  /** Two-wide canals between vaults that run into one another. */
  catacombs: ['loops', 'arches', 'canals', 'chambers', 'niches'],
  /** Gnawed out, not built: round dens, no square corners, tunnels that bulge. */
  burrows: ['loops', 'chambers', 'cave'],
  /** Tight tunnels, prospecting drifts, and rock left standing to hold the roof. */
  mines: ['loops', 'chambers', 'core', 'drifts'],
  /** Great halls, three wide and pillared. */
  frostvault: ['loops', 'arches', 'chambers', 'halls', 'colonnade'],
  /** Chambers built round a furnace block you can circle. */
  emberworks: ['loops', 'chambers', 'core', 'arches', 'canals'],
  /** One great cave, more or less. */
  sporegrove: ['loops', 'arches', 'chambers', 'cave', 'cave'],
  throne: ['colonnade', 'halls'],
};

/**
 * The side chamber each biome digs, drawn from its mouth at the bottom middle.
 * `.` is floor, `o` a pillar, `#` rock.
 */
const CHAMBERS: Record<string, readonly string[][]> = {
  crypt: [['##...##', '##...##', '.......', '...o...', '.......', '##...##', '##...##']],
  catacombs: [['.......', '.o.o.o.', '.......', '.o.o.o.', '.......']],
  burrows: [['#...#', '.....', '.....', '#...#'], ['##..#', '#....', '....#', '#..##']],
  mines: [['.....', '..#..', '.....'], ['.......', '.##.##.', '.......']],
  frostvault: [['.....', '.o.o.', '.....', '.o.o.', '.....', '.o.o.', '.....', '.o.o.', '.....']],
  emberworks: [['#.....#', '.......', '..###..', '..###..', '..###..', '.......', '#.....#'], ['#...#', '.....', '..#..', '.....', '#...#']],
  sporegrove: [['##...##', '#.....#', '.......', '.......', '#.....#', '##...##'], ['#...#', '.....', '.....', '#...#']],
};
/** Side chambers a floor may hold, and the shortest detour a loop has to save. */
const MAX_CHAMBERS = 3;
const LOOP_MIN_SAVING = 24;

/** The first depth with a campfire, and the share of your health it gives back. */
export const CAMPFIRE_DEPTH = 2;
export const CAMPFIRE_HEAL = 0.35;

const OPEN_ROLES = new Set(['start', 'end', 'normal', 'shrine']);

export function shapeFloor(f: Floor): void {
  const rng = createRng(hashString(`layout:${f.seed}:${f.depth}`));
  const s = new Shaper(f);
  for (const tool of LAYOUTS[f.biome] ?? []) TOOLS[tool](s, rng);
  if (f.depth >= CAMPFIRE_DEPTH) placeCampfire(s, rng);
}

class Shaper {
  private readonly shut: Uint8Array;
  private readonly kept: Uint8Array;
  readonly inRoom: Uint8Array;

  constructor(readonly f: Floor) {
    const N = f.width * f.height;
    this.shut = new Uint8Array(N);
    this.kept = new Uint8Array(N);
    this.inRoom = new Uint8Array(N);
    const mark = (a: Uint8Array, x: number, y: number, r = 0) => {
      for (let yy = y - r; yy <= y + r; yy++) for (let xx = x - r; xx <= x + r; xx++) {
        if (xx >= 0 && yy >= 0 && xx < f.width && yy < f.height) a[yy * f.width + xx] = 1;
      }
    };
    for (const r of f.rooms) {
      const sealed = r.role === 'vault' || r.role === 'secret' || r.role === 'throne';
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
        this.inRoom[this.i(x, y)] = 1;
        if (sealed) { mark(this.shut, x, y, 2); mark(this.kept, x, y); }
      }
    }
    for (const d of f.doors) { mark(this.shut, d.x, d.y, 1); mark(this.kept, d.x, d.y, 1); }
    for (const st of f.stairs) {
      const front = stairsFront(st);
      mark(this.shut, st.x, st.y, 1);
      mark(this.kept, front.x, front.y, 1);
      mark(this.kept, st.x, st.y);
    }
    for (const q of f.secrets) { mark(this.shut, q.x, q.y, 2); mark(this.kept, q.x, q.y, 1); }
    // A torch keeps the wall it hangs on and the tile it lights from.
    for (const t of f.torches) { mark(this.shut, t.x + DX[t.side], t.y + DY[t.side]); mark(this.kept, t.x, t.y); }
    // Rock beside a chest or an urn stays rock: dug out, its only way in could be the urn.
    for (const p of f.props) { mark(this.kept, p.x, p.y, p.blocking ? 1 : 0); if (p.blocking) mark(this.shut, p.x, p.y, 1); }
    for (const o of [...f.enemies, ...f.pickups, ...(f.traps ?? [])]) mark(this.kept, o.x, o.y);
  }

  i(x: number, y: number): number { return y * this.f.width + x; }
  at(x: number, y: number): number { return x < 0 || y < 0 || x >= this.f.width || y >= this.f.height ? WALL : this.f.tiles[this.i(x, y)]; }

  /** Rock that may be dug: inside the border, and beside nothing sealed. */
  canOpen(x: number, y: number): boolean {
    return x >= 2 && y >= 2 && x < this.f.width - 2 && y < this.f.height - 2
      && this.at(x, y) === WALL && !this.shut[this.i(x, y)];
  }
  open(x: number, y: number): void { this.f.tiles[this.i(x, y)] = FLOOR; }

  /** A torch or a prop just placed: keep its tile, and the wall a torch hangs on. */
  hold(x: number, y: number, side?: Dir): void {
    this.kept[this.i(x, y)] = 1;
    if (side !== undefined) this.shut[this.i(x + DX[side], y + DY[side])] = 1;
  }

  /** Steps between two tiles, or Infinity. */
  walk(sx: number, sy: number, tx: number, ty: number): number {
    const { tiles, width } = this.f;
    const dist = new Int32Array(tiles.length).fill(-1);
    const q = [this.i(sx, sy)], goal = this.i(tx, ty);
    dist[q[0]] = 0;
    for (let h = 0; h < q.length; h++) {
      if (q[h] === goal) return dist[goal];
      for (const n of [q[h] - 1, q[h] + 1, q[h] - width, q[h] + width]) {
        if (tiles[n] !== FLOOR || dist[n] >= 0) continue;
        dist[n] = dist[q[h]] + 1;
        q.push(n);
      }
    }
    return Infinity;
  }

  /** Floor nobody is using. */
  isFree(x: number, y: number): boolean { return this.at(x, y) === FLOOR && !this.kept[this.i(x, y)]; }

  /** Stand rock (or a pillar) on free floor, all of it or none, if nothing is cut off. */
  tryFill(tiles: readonly (readonly [number, number])[], to = WALL): boolean {
    if (!tiles.length || !tiles.every(([x, y]) => this.isFree(x, y))) return false;
    for (const [x, y] of tiles) this.f.tiles[this.i(x, y)] = to;
    if (this.whole()) return true;
    for (const [x, y] of tiles) this.open(x, y);
    return false;
  }

  /** Whether every open tile can be walked to from the stair up, counting doors and hidden walls as ways through. */
  whole(): boolean {
    const f = this.f;
    const wall = new Uint8Array(f.tiles.length);
    let total = 0;
    for (let i = 0; i < f.tiles.length; i++) if (f.tiles[i] !== FLOOR) wall[i] = 1;
    for (const p of f.props) if (p.blocking) wall[this.i(p.x, p.y)] = 1;
    for (let i = 0; i < wall.length; i++) if (!wall[i]) total++;
    for (const q of f.secrets) if (wall[this.i(q.x, q.y)]) { wall[this.i(q.x, q.y)] = 0; total++; }
    const from = stairsFront(f.stairs.find((q) => !q.down)!);
    const q = [this.i(from.x, from.y)];
    wall[q[0]] = 1;
    for (let h = 0; h < q.length; h++) {
      for (const n of [q[h] - 1, q[h] + 1, q[h] - f.width, q[h] + f.width]) {
        if (wall[n] !== 0) continue;
        wall[n] = 1;
        q.push(n);
      }
    }
    return q.length === total;
  }
}

const TOOLS: Record<Tool, (s: Shaper, rng: Rng) => void> = {
  cave(s, rng) {
    for (const r of s.f.rooms) {
      if (r.w < 4 || r.h < 4) continue;
      for (const [cx, cy, dx, dy] of [[r.x, r.y, 1, 1], [r.x + r.w - 1, r.y, -1, 1], [r.x, r.y + r.h - 1, 1, -1], [r.x + r.w - 1, r.y + r.h - 1, -1, -1]] as const) {
        if (!rng.chance(0.75)) continue;
        s.tryFill([[cx, cy]]);
        if (r.w >= 5 && rng.chance(0.5)) s.tryFill([[cx + dx, cy]]);
        if (r.h >= 5 && rng.chance(0.5)) s.tryFill([[cx, cy + dy]]);
      }
    }
    for (let pass = 0; pass < 3; pass++) {
      const dig: [number, number][] = [];
      for (let y = 2; y < s.f.height - 2; y++) for (let x = 2; x < s.f.width - 2; x++) {
        if (!s.canOpen(x, y) || !DIRS.some((d) => s.at(x + DX[d], y + DY[d]) === FLOOR)) continue;
        if (rng.chance([0.34, 0.24, 0.14][pass])) dig.push([x, y]);
      }
      for (const [x, y] of dig) s.open(x, y);
    }
  },

  arches(s, rng) {
    const open = s.f.rooms.filter((r) => OPEN_ROLES.has(r.role));
    let made = 0;
    for (const [a, b] of rng.shuffle(open.flatMap((p, i) => open.slice(i + 1).map((q) => [p, q] as const)))) {
      if (made >= 5) return;
      const gap = between(a, b);
      if (!gap) continue;
      const tiles: [number, number][] = [];
      for (let y = gap.y; y < gap.y + gap.h; y++) for (let x = gap.x; x < gap.x + gap.w; x++) tiles.push([x, y]);
      if (!tiles.every(([x, y]) => s.canOpen(x, y) || s.at(x, y) === FLOOR)) continue;
      for (const [x, y] of tiles) if (s.at(x, y) === WALL) s.open(x, y);
      made++;
    }
  },

  colonnade(s, rng) {
    for (const r of s.f.rooms) {
      if (r.w < 5 || r.h < 4 || r.role === 'throne' || !rng.chance(0.75)) continue;
      const wide = r.w >= r.h;
      for (let k = 1; k < (wide ? r.w : r.h) - 1; k += 2) for (const side of [1, (wide ? r.h : r.w) - 2]) {
        s.tryFill([wide ? [r.x + k, r.y + side] : [r.x + side, r.y + k]], PILLAR);
      }
    }
  },

  /** Long straight tunnels opened to three wide. */
  halls(s, rng) {
    for (const run of tunnels(s)) if (run.length >= 5 && rng.chance(0.8)) widen(s, run, [1, -1]);
  },

  /** Long straight tunnels opened to two wide. */
  canals(s, rng) {
    for (const run of tunnels(s)) if (run.length >= 4 && rng.chance(0.75)) widen(s, run, [rng.chance(0.5) ? 1 : -1]);
  },

  /** A short straight cut between two tunnels or rooms that are a long walk apart. */
  loops(s, rng) {
    const { f } = s;
    const cuts: [number, number][][] = [];
    for (let y = 2; y < f.height - 2; y++) for (let x = 2; x < f.width - 2; x++) for (const [dx, dy] of [[1, 0], [0, 1]]) {
      if (s.at(x - dx, y - dy) !== FLOOR) continue;
      const cut: [number, number][] = [];
      let cx = x, cy = y;
      while (cut.length < 9 && s.canOpen(cx, cy)) { cut.push([cx, cy]); cx += dx; cy += dy; }
      if (cut.length >= 3 && s.at(cx, cy) === FLOOR) cuts.push(cut);
    }
    let made = 0;
    for (const cut of rng.shuffle(cuts).slice(0, 60)) {
      if (made >= 2) return;
      const [a, b] = [cut[0], cut[cut.length - 1]];
      const dx = Math.sign(b[0] - a[0]), dy = Math.sign(b[1] - a[1]);
      if (s.walk(a[0] - dx, a[1] - dy, b[0] + dx, b[1] + dy) < cut.length + LOOP_MIN_SAVING) continue;
      for (const [x, y] of cut) s.open(x, y);
      made++;
    }
  },

  /** New chambers off the tunnels, in the biome's own shape, each with a light and something to break. */
  chambers(s, rng) {
    const shapes = CHAMBERS[s.f.biome];
    if (!shapes) return;
    let n = 0;
    for (const [mx, my] of rng.shuffle(tunnelRock(s))) {
      if (n >= MAX_CHAMBERS) return;
      if (openSides(s, mx, my) !== 1) continue;
      const back = DIRS.find((d) => s.at(mx + DX[d], my + DY[d]) === FLOOR);
      if (back === undefined) continue;
      const shape = rng.pick(shapes);
      const ux = -DX[back], uy = -DY[back], mid = shape[0].length >> 1;
      // Row 0 is the far wall, so the last row is the one beside the mouth.
      const spot = (col: number, row: number): [number, number] => {
        const out = shape.length - row, side = col - mid;
        return [mx + ux * out - uy * side, my + uy * out + ux * side];
      };
      let fits = true;
      for (let row = -1; fits && row < shape.length; row++) for (let col = -1; fits && col <= shape[0].length; col++) {
        const [x, y] = spot(col, row);
        fits = s.canOpen(x, y);
      }
      if (!fits) continue;
      s.open(mx, my);
      const floor: [number, number][] = [];
      shape.forEach((line, row) => [...line].forEach((ch, col) => {
        const [x, y] = spot(col, row);
        if (ch === '#') return;
        s.f.tiles[s.i(x, y)] = ch === 'o' ? PILLAR : FLOOR;
        if (ch === '.') floor.push([x, y]);
      }));
      furnish(s, rng, floor, n++);
    }
  },

  core(s, rng) {
    for (const r of s.f.rooms) {
      if (r.w < 5 || r.h < 4 || !OPEN_ROLES.has(r.role) || !rng.chance(0.8)) continue;
      const w = Math.min(3, r.w - 4 || 1), h = Math.min(3, Math.max(1, r.h - 4));
      const x0 = r.x + ((r.w - w) >> 1), y0 = r.y + ((r.h - h) >> 1);
      const block: [number, number][] = [];
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) block.push([x, y]);
      if (!s.tryFill(block)) for (const t of block) s.tryFill([t]);
    }
  },

  niches(s, rng) {
    let n = 0;
    for (const [x, y] of rng.shuffle(tunnelRock(s))) {
      if (n >= 14) return;
      if (!s.canOpen(x, y) || openSides(s, x, y) !== 1) continue;
      s.open(x, y);
      if (rng.chance(0.4)) s.f.props.push({ id: `niche${n}`, kind: 'bones', x, y, used: false, tier: 'none', blocking: false, mimic: false });
      n++;
    }
  },

  drifts(s, rng) {
    let n = 0;
    for (const [x, y] of rng.shuffle(tunnelRock(s))) {
      if (n >= 8) return;
      const from = DIRS.find((d) => s.at(x + DX[d], y + DY[d]) === FLOOR)!;
      const run: [number, number][] = [];
      for (let k = 0; k < rng.int(2, 4); k++) {
        const tx = x - DX[from] * k, ty = y - DY[from] * k;
        if (!s.canOpen(tx, ty) || openSides(s, tx, ty) !== (k ? 0 : 1)) break;
        run.push([tx, ty]);
      }
      if (run.length < 2) continue;
      for (const [tx, ty] of run) s.open(tx, ty);
      n++;
    }
  },
};

/** A torch, a vessel against the rock, and old bones. */
function furnish(s: Shaper, rng: Rng, floor: [number, number][], n: number): void {
  const walled = rng.shuffle(floor.filter(([x, y]) => DIRS.some((d) => s.canOpen(x + DX[d], y + DY[d]))));
  const lit = walled.pop();
  if (lit) {
    const side = DIRS.find((d) => s.canOpen(lit[0] + DX[d], lit[1] + DY[d]))!;
    s.f.torches.push({ x: lit[0], y: lit[1], side });
    s.hold(lit[0], lit[1], side);
  }
  const vessel = biomeForFloor(s.f).vessel ?? 'urn';
  for (const kind of [vessel, 'bones'] as const) {
    const at = walled.pop();
    if (!at) return;
    const prop: Prop = { id: `side${n}_${kind}`, kind, x: at[0], y: at[1], used: false, tier: kind === 'bones' ? 'none' : 'urn', blocking: kind !== 'bones', mimic: false };
    s.f.props.push(prop);
    if (prop.blocking && !s.whole()) s.f.props.pop();
    else {
      s.hold(at[0], at[1]);
      if (prop.blocking) for (const d of DIRS) s.hold(at[0], at[1], d);
    }
  }
}

/** Straight one-wide stretches of tunnel, with the direction across each. */
function tunnels(s: Shaper): [number, number][][] {
  const { f } = s;
  const out: [number, number][][] = [];
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const plain = (x: number, y: number) => s.at(x, y) === FLOOR && !s.inRoom[s.i(x, y)]
      && s.at(x + dy, y + dx) === WALL && s.at(x - dy, y - dx) === WALL;
    for (let y = 1; y < f.height - 1; y++) for (let x = 1; x < f.width - 1; x++) {
      if (!plain(x, y) || plain(x - dx, y - dy)) continue;
      const run: [number, number][] = [];
      for (let cx = x, cy = y; plain(cx, cy); cx += dx, cy += dy) run.push([cx, cy]);
      out.push(run);
    }
  }
  return out;
}

/** Open the rock beside a run, on the given sides. */
function widen(s: Shaper, run: [number, number][], sides: number[]): void {
  if (run.length < 2) return;
  const across = run[0][1] === run[1][1] ? [0, 1] : [1, 0];
  for (const k of sides) for (const [x, y] of run) if (s.canOpen(x + across[0] * k, y + across[1] * k)) s.open(x + across[0] * k, y + across[1] * k);
}

const openSides = (s: Shaper, x: number, y: number) => DIRS.filter((d) => s.at(x + DX[d], y + DY[d]) !== WALL).length;

/** Rock with exactly one side on a tunnel (not a room). */
function tunnelRock(s: Shaper): [number, number][] {
  const out: [number, number][] = [];
  for (let y = 2; y < s.f.height - 2; y++) for (let x = 2; x < s.f.width - 2; x++) {
    if (!s.canOpen(x, y) || openSides(s, x, y) !== 1) continue;
    const d = DIRS.find((q) => s.at(x + DX[q], y + DY[q]) !== WALL)!;
    if (!s.inRoom[s.i(x + DX[d], y + DY[d])]) out.push([x, y]);
  }
  return out;
}

/** The rock between two rooms that face each other across at most 4 tiles: two or three wide. */
function between(a: Room, b: Room): { x: number; y: number; w: number; h: number } | null {
  const x0 = Math.max(a.x, b.x), x1 = Math.min(a.x + a.w, b.x + b.w);
  const y0 = Math.max(a.y, b.y), y1 = Math.min(a.y + a.h, b.y + b.h);
  if (x1 - x0 >= 2) {
    const [top, low] = a.y < b.y ? [a, b] : [b, a];
    const gap = low.y - (top.y + top.h), w = Math.min(3, x1 - x0);
    return gap > 0 && gap <= 4 ? { x: x0 + ((x1 - x0 - w) >> 1), y: top.y + top.h, w, h: gap } : null;
  }
  if (y1 - y0 >= 2) {
    const [left, right] = a.x < b.x ? [a, b] : [b, a];
    const gap = right.x - (left.x + left.w), h = Math.min(3, y1 - y0);
    return gap > 0 && gap <= 4 ? { x: left.x + left.w, y: y0 + ((y1 - y0 - h) >> 1), w: gap, h } : null;
  }
  return null;
}

/** One fire a floor, in an ordinary room, against a wall. */
function placeCampfire(s: Shaper, rng: Rng): void {
  const rooms = rng.shuffle(s.f.rooms.filter((r) => r.role === 'normal'));
  for (const r of rooms) {
    const spots: [number, number][] = [];
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      if (s.isFree(x, y) && DIRS.some((d) => s.at(x + DX[d], y + DY[d]) === WALL)) spots.push([x, y]);
    }
    for (const [x, y] of rng.shuffle(spots)) {
      s.f.props.push({ id: 'campfire', kind: 'campfire', x, y, used: false, tier: 'none', blocking: true, mimic: false });
      if (s.whole()) return;
      s.f.props.pop();
    }
  }
}
