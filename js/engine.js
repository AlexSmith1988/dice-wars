/* Dice Wars — rules and map generation. Pure logic: no DOM, no rendering. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DW = Object.assign(root.DW || {}, factory());
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const STACK_MIN = 2;         // the fewest dice a territory can be set to hold
  const STACK_MAX = 16;        // and the most
  const STACK_DEFAULT = 8;     // unless another limit is chosen
  // How full the territories are at the start, on a scale of five: a die each,
  // two, three, about half a stack, or full stacks.
  const START_MIN = 1;
  const START_MAX = 5;
  const START_DEFAULT = 3;
  // What the land is like, on a scale of three: one solid mass, ground broken
  // up into chambers joined by corridors, or a maze of corridors one territory wide.
  const TERRAIN_MIN = 1;
  const TERRAIN_MAX = 3;
  const TERRAIN_DEFAULT = 2;
  // How each player's territories lie at the start, on a scale of three: all
  // together, in a few groups, or scattered.
  const PLACEMENT_MIN = 1;
  const PLACEMENT_MAX = 3;
  const PLACEMENT_DEFAULT = 3;
  const STOCK_MAX = 64;        // reinforcements a player can bank
  const MIN_PLAYERS = 2;
  const MAX_PLAYERS = 8;
  const MAP_COLS = 28;         // the grid the usual island takes the shape of its grid of tiles from
  const MAP_ROWS = 20;
  // An island is cut into 27 territories unless another number is chosen, which
  // may be anywhere from 10 to 100. A territory is always `TERRITORY_CELLS`
  // hexagons, lying within `TERRITORY_ACROSS` of them across and as many rows
  // deep, on every level of the terrain scale and on an island of any size; so
  // the island grows with the number of its territories, a full tower of dice
  // and its number standing on their own ground.
  const MAP_TERRITORIES = 27;
  const MAP_MIN_TERRITORIES = 10;
  const MAP_MAX_TERRITORIES = 100;
  const TERRITORY_CELLS = 16;
  const TERRITORY_ACROSS = 6;
  // An island is made of its territories: each is a tile of these sixteen
  // hexagons, by their place on the lattice the tiles lie on, in axial
  // coordinates (columns counted straight down the grid). The tiles lie
  // `TILE_SPACING` hexagons apart either way, so that side by side they take
  // the plane with no gap between them and none overlapping.
  const TILE = [
    [0, -2], [1, -2],
    [-1, -1], [0, -1], [1, -1], [2, -1],
    [-2, 0], [-1, 0], [0, 0], [1, 0],
    [-2, 1], [-1, 1], [0, 1], [1, 1],
    [-2, 2], [-1, 2],
  ];
  const TILE_SPACING = 4;
  // How much of a grid of tiles the shapers fill, on each level of the terrain
  // scale: what sizes the grid of tiles for a number of territories.
  const TILE_FILL = { 1: 0.47, 2: 0.26, 3: 0.48 };
  // The borders between territories are jogged: so many times over, and along
  // this share of the borders a cell changes places with one of its neighbour's.
  const TILE_JOGS = 2;
  const TILE_JOG_CHANCE = 0.6;
  const USUAL_TILES_HALF_H = 3.4;    // half the height of the usual island's grid of tiles: what the features of an island are sized by
  const SQRT3 = Math.sqrt(3);
  const TAU = Math.PI * 2;
  const SECTOR = Math.PI / 3;               // the angle between a hexagon and each neighbour
  // However it is shaped, an island stays inside an ellipse around the centre
  // of the grid this much smaller than the grid, so that every island takes
  // up about the same room; and it fills at least this share of that ellipse.
  const ISLAND_REACH = { x: 0.93, y: 0.9 };
  const ISLAND_FILL = 0.7;

  // The first level of the terrain scale is an island of one lobe, its rim
  // wobbling a little.
  const LOBED = {
    1: { wobble: 0.07, lobes: [1, 0], linked: 0, arms: [1, 0, 0], lakes: [1, 0, 0], bites: [1, 0, 0], inlets: [1, 0, 0], big: false },
  };
  // The second is a network: chambers of land so wide, so many of them and so
  // many at least, joined by corridors at least `corridor`'s first number of
  // tiles wide, and one wider now and then by its second, that wander by
  // `wander` on their way; `fill` is how much of the island's reach is land.
  const NETWORKED = {
    2: { chambers: [9, 12], radius: [1.6, 2.2], corridor: [1, 0.3], links: 3, wander: 1.0, fill: 0.42 },
  };
  const NETWORK_FROM = 2;      // the level from which islands are networks
  // The third is a maze: about this share of its tiles are stretches laid for
  // rings after its crossings are joined into a tree, which keeps its dead
  // ends; the tree grows on from the crossing last reached this often, and
  // from any other on its frontier the rest of the time; the crossings it
  // grows over are so many of those nearest the middle of the grid, counted
  // in an oval whose rim wanders by `wobble`.
  const MAZED = {
    3: { rings: 0.1, on: 0.65, wobble: 0.15 },
  };
  const MAZE_FROM = 3;         // the level from which islands are mazes

  // Pointy-top hexagons on offset rows; odd rows sit half a step to the right.
  // `edge` names the two corners (see CORNERS) that face that neighbour.
  const DIRS = [
    { even: [1, 0], odd: [1, 0], edge: [5, 0] },    // east
    { even: [-1, 0], odd: [-1, 0], edge: [2, 3] },  // west
    { even: [0, -1], odd: [1, -1], edge: [4, 5] },  // north-east
    { even: [-1, -1], odd: [0, -1], edge: [3, 4] }, // north-west
    { even: [0, 1], odd: [1, 1], edge: [0, 1] },    // south-east
    { even: [-1, 1], odd: [0, 1], edge: [1, 2] },   // south-west
  ];
  // Unit vectors from a hexagon's centre to its corners, in hexagon-size units.
  const CORNERS = Array.from({ length: 6 }, (_, k) => {
    const angle = (60 * k + 30) * Math.PI / 180;
    return [Math.cos(angle), Math.sin(angle)];
  });
  // Which entry of DIRS points at 0, 60, …, 300 degrees from a hexagon's centre.
  const BY_ANGLE = [0, 4, 5, 1, 3, 2];
  const toward = (angle) => BY_ANGLE[((Math.round(angle / SECTOR) % 6) + 6) % 6];

  /** Seedable random numbers, so maps and tests can be reproduced. */
  class RNG {
    constructor(seed) {
      this.state = (seed >>> 0) || 0x9e3779b9;
    }
    next() {
      this.state = (this.state + 0x6d2b79f5) >>> 0;
      let t = this.state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    int(n) {
      return Math.floor(this.next() * n);
    }
    pick(list) {
      return list[this.int(list.length)];
    }
    shuffle(list) {
      const out = list.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = this.int(i + 1);
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    }
  }

  function range(n) {
    return Array.from({ length: n }, (_, i) => i);
  }

  function sum(list) {
    return list.reduce((total, value) => total + value, 0);
  }

  /** `value` as a whole number from `low` up to `high`; whatever is not a number takes the fallback. */
  function within(value, low, high, fallback) {
    const n = typeof value === 'number' || typeof value === 'string' ? Math.floor(Number(value)) : NaN;
    return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : fallback;
  }

  /** Splits `cells` into connected parts, following `edges(cell)`. Largest first. */
  function connectedParts(cells, edges) {
    const left = new Set(cells);
    const parts = [];
    for (const start of cells) {
      if (!left.delete(start)) continue;
      const part = [start];
      for (let q = 0; q < part.length; q++) {
        for (const n of edges(part[q])) if (left.delete(n)) part.push(n);
      }
      parts.push(part);
    }
    return parts.sort((a, b) => b.length - a.length);
  }

  /**
   * The island's outline, as a mask of land cells, for the first level of
   * the terrain scale: one lobe, a solid mass of land. Its features are
   * each drawn the size of a territory or a few, on an island of the usual
   * number of them, and larger on a larger island. An island with less land
   * than `least`, or than the usual share of its reach, is dealt again, up
   * to twelve times.
   */
  function shapeIsland(rng, grid, style, least = 0) {
    const { size, xy, nbr, neighboursOf, halfW, halfH } = grid;
    const limit = { x: halfW * ISLAND_REACH.x, y: halfH * ISLAND_REACH.y };
    const at = (cell) => [xy[cell * 2], xy[cell * 2 + 1]];
    const inReach = ([x, y]) => Math.hypot((x - halfW) / limit.x, (y - halfH) / limit.y) < 1;
    const fewest = Math.max(least, Math.round(ISLAND_FILL * reachCells(halfW, halfH)));
    const scale = halfH / USUAL_TILES_HALF_H;     // this grid of tiles against the usual island's
    const roll = () => rng.next() * TAU;
    /** How many of a feature this island has: none at all, or from the fewest up to the most. */
    const many = ([none, least, most]) => (rng.next() < none ? 0 : least + rng.int(most - least + 1));

    let land = new Uint8Array(size);
    const arm = new Uint8Array(size);          // cells of arms and necks: too thin to spare a single one
    const fill = (cell) => { land[cell] = 1; };
    const widen = (cell) => { land[cell] = 1; arm[cell] = 1; };
    const clear = (cell) => { if (!arm[cell]) land[cell] = 0; };

    /** Sets or clears the cells of an ellipse with semi-axes (a, b), turned by `twist`, whose rim wobbles. */
    const lobe = (x0, y0, a, b, twist, set) => {
      const phases = [roll(), roll(), roll()];
      const span = Math.max(a, b) * 1.25;
      const cos = Math.cos(twist);
      const sin = Math.sin(twist);
      for (let cell = 0; cell < size; cell++) {
        const x = xy[cell * 2] - x0;
        const y = xy[cell * 2 + 1] - y0;
        if (Math.abs(x) > span || Math.abs(y) > span) continue;
        const u = (x * cos + y * sin) / a;
        const v = (y * cos - x * sin) / b;
        const theta = Math.atan2(v, u);
        const rim = 1 + style.wobble * (0.45 * Math.sin(2 * theta + phases[0]) + 0.35 * Math.sin(3 * theta + phases[1]) + 0.2 * Math.sin(5 * theta + phases[2]));
        if (Math.hypot(u, v) < rim && inReach(at(cell))) set(cell);
      }
    };

    /** The cells within `width` of the line from `from` to `to`: a neck of land between two lobes. */
    const neck = (from, to, width) => {
      const dx = to[0] - from[0];
      const dy = to[1] - from[1];
      for (let cell = 0; cell < size; cell++) {
        const x = xy[cell * 2] - from[0];
        const y = xy[cell * 2 + 1] - from[1];
        const along = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy)));
        if (Math.hypot(x - along * dx, y - along * dy) < width && inReach(at(cell))) widen(cell);
      }
    };

    /**
     * Walks from `start` towards `angle`, turning now and then after the first
     * `straight` steps, and visits each cell it comes to, `thickness` cells
     * wide. It stops at the edge of the island's reach or at a cell that
     * `enter` refuses.
     */
    const walk = (start, angle, length, thickness, enter, visit, straight) => {
      let heading = angle;
      let cell = start;
      const side = rng.next() < 0.5 ? 1 : -1;          // a wide path keeps to one side of its line
      for (let done = 0; done < length; done++) {
        if (done >= straight && rng.next() < 0.4) heading += (rng.next() < 0.5 ? -1 : 1) * SECTOR * (0.4 + rng.next() * 0.6);
        const k = toward(heading);
        cell = nbr[cell * 6 + k];
        if (cell < 0 || !inReach(at(cell)) || !enter(cell)) break;
        visit(cell);
        for (let wide = 1, edge = cell; wide < thickness; wide++) {
          edge = nbr[edge * 6 + BY_ANGLE[(BY_ANGLE.indexOf(k) + side + 6) % 6]];
          if (edge < 0 || !inReach(at(edge)) || !enter(edge)) break;
          visit(edge);
        }
      }
    };

    /** Land cells with a neighbour that is sea. */
    const shore = () => {
      const out = [];
      for (let cell = 0; cell < size; cell++) {
        if (land[cell] && neighboursOf(cell).some((n) => !land[n])) out.push(cell);
      }
      return out;
    };

    /** How many cells each cell lies from the nearest sea cell. */
    const depths = () => {
      const depth = new Int16Array(size).fill(-1);
      const queue = [];
      for (let cell = 0; cell < size; cell++) {
        if (!land[cell]) {
          depth[cell] = 0;
          queue.push(cell);
        }
      }
      for (let q = 0; q < queue.length; q++) {
        for (const n of neighboursOf(queue[q])) if (depth[n] < 0) {
          depth[n] = depth[queue[q]] + 1;
          queue.push(n);
        }
      }
      return depth;
    };

    let best = null;
    for (let attempt = 0; attempt < 12 && !(best && best.count >= fewest); attempt++) {
      land.fill(0);
      arm.fill(0);

      // One to three lobes: a single broad one, overlapping ones, or two lying
      // end to end with a neck of land between them. Each is placed by its
      // offset from the middle of the grid, so the whole island stays centred.
      const count = rng.next() < style.lobes[0] ? 1 : rng.next() < style.lobes[1] ? 2 : 3;
      const linked = count === 2 && rng.next() < style.linked;
      const short = limit.y * [0.95, 0.86, 0.78][count - 1];
      const around = linked ? (rng.next() < 0.5 ? 0 : Math.PI) + (rng.next() - 0.5) * 0.7 : roll();
      const spread = short * (count === 1 ? 0 : linked ? 1.25 + rng.next() * 0.15 : 0.55 + rng.next() * 0.25);
      const pieces = [];
      for (let i = 0; i < count; i++) {
        const angle = i === 0 ? around : count === 2 ? around + Math.PI : around + Math.PI * [0, 0.6 + rng.next() * 0.4, 1.2 + rng.next() * 0.5][i];
        const b = short * (0.85 + rng.next() * 0.3);
        pieces.push({
          x: Math.cos(angle) * spread,
          y: Math.sin(angle) * spread,
          a: b * (count === 1 ? 1.4 + rng.next() * 0.3 : 1.15 + rng.next() * 0.3),
          b,
          twist: (rng.next() - 0.5) * 0.6,
        });
      }

      // Draw the lobes, growing them until they cover about the right amount
      // of land: whatever the layout, an island is much the same size.
      const aim = (linked ? 0.78 : 0.9) * reachCells(halfW, halfH);
      const necks = linked ? [pieces[0], pieces[1]] : null;
      let grown = 1;
      for (let pass = 0; pass < 4; pass++) {
        land.fill(0);
        arm.fill(0);
        for (const piece of pieces) lobe(halfW + piece.x * grown, halfH + piece.y * grown, piece.a * grown, piece.b * grown, piece.twist, fill);
        if (necks) neck([halfW + necks[0].x * grown, halfH + necks[0].y * grown], [halfW + necks[1].x * grown, halfH + necks[1].y * grown], (0.3 + rng.next() * 0.25) * scale);
        const covered = land.reduce((total, value) => total + value, 0);
        if (covered >= aim || grown >= 1.4) break;
        grown = Math.min(grown * 1.35, grown * Math.sqrt(aim / covered));
      }

      // Arms reaching out from the shore: spits, peninsulas and sandbars. The
      // first is always a thin one, so that every island has an appendix.
      // An arm that is stopped at once is no more than a nub, and is undone.
      for (let i = 0, n = many(style.arms); i < n; i++) {
        const coast = shore();
        if (!coast.length) break;
        const from = rng.pick(coast);
        const cell = rng.pick(neighboursOf(from).filter((c) => !land[c]));
        const heading = Math.atan2(at(cell)[1] - at(from)[1], at(cell)[0] - at(from)[0]) + (rng.next() - 0.5) * 0.6;    // on out to sea
        if (!inReach(at(cell))) continue;
        const added = [];
        const spit = (c) => { widen(c); added.push(c); };
        spit(cell);
        walk(cell, heading, Math.max(1, Math.round((i ? 2 + rng.int(3) : 1 + rng.int(2)) * scale)), Math.max(1, Math.round((i ? [1, 1, 2, 2, 3][rng.int(5)] : 1 + rng.int(2)) * scale)), (c) => !land[c], spit, 2);
        if (added.length < 2) for (const c of added) {
          land[c] = 0;
          arm[c] = 0;
        }
      }

      // Lakes in the middle of the land, with a rim of land left around each.
      const depth = depths();
      for (let i = 0, n = many(style.lakes); i < n; i++) {
        const radius = Math.min(limit.y * 0.42, (style.big && rng.next() < 0.25 ? 1 + rng.next() * 0.5 : 0.6 + rng.next() * 0.45) * scale);
        const need = Math.ceil((radius + 0.7 * scale) / SQRT3) + 1;
        const deep = [];
        for (let cell = 0; cell < size; cell++) if (land[cell] && depth[cell] >= need) deep.push(cell);
        if (!deep.length) continue;
        const [x, y] = at(rng.pick(deep));
        lobe(x, y, radius, radius * (0.85 + rng.next() * 0.3), roll(), clear);
      }

      // Bites out of the shore, some deep enough to curl the island around them.
      for (let i = 0, n = many(style.bites); i < n; i++) {
        const coast = shore();
        if (!coast.length) break;
        const [x, y] = at(rng.pick(neighboursOf(rng.pick(coast)).filter((c) => !land[c])));
        const radius = (style.big && rng.next() < 0.25 ? 1 + rng.next() * 0.6 : 0.5 + rng.next() * 0.5) * scale;
        lobe(x, y, radius, radius * (0.9 + rng.next() * 0.2), roll(), clear);
      }

      // Inlets: narrow arms of sea running in from the shore.
      for (let i = 0, n = many(style.inlets); i < n; i++) {
        const coast = shore().filter((cell) => !arm[cell]);
        if (!coast.length) break;
        const mouth = rng.pick(coast);
        const outside = rng.pick(neighboursOf(mouth).filter((c) => !land[c]));
        const heading = Math.atan2(at(mouth)[1] - at(outside)[1], at(mouth)[0] - at(outside)[0]);
        let run = 0;                                // how far the land runs in that direction
        for (let cell = mouth; cell >= 0 && land[cell] && !arm[cell]; cell = nbr[cell * 6 + toward(heading)]) run++;
        if (run < 2) continue;
        clear(mouth);
        walk(mouth, heading, Math.max(1, Math.floor(run * (0.35 + rng.next() * 0.3))), 1, (c) => land[c] && !arm[c], clear, 1);
      }

      // Trim stray cells, never the tip of an arm, then keep only the largest landmass.
      for (let pass = 0; pass < 2; pass++) {
        const next = land.slice();
        for (let cell = 0; cell < size; cell++) {
          if (land[cell] && !arm[cell] && neighboursOf(cell).filter((n) => land[n]).length <= 1) next[cell] = 0;
        }
        land = next;
      }
      const cells = [];
      for (let cell = 0; cell < size; cell++) if (land[cell]) cells.push(cell);
      const mainland = connectedParts(cells, (cell) => neighboursOf(cell).filter((n) => land[n]))[0] || [];
      land.fill(0);
      for (const cell of mainland) land[cell] = 1;
      if (!best || mainland.length > best.count) best = { land: land.slice(), count: mainland.length };
    }
    return best.land;
  }

  /** How many hexagons fit in the ellipse an island of this grid stays inside. */
  function reachCells(halfW, halfH) {
    return Math.PI * halfW * ISLAND_REACH.x * halfH * ISLAND_REACH.y / (1.5 * SQRT3);
  }

  /**
   * The island's outline, as a mask of land cells, for the second level of
   * the terrain scale: a network of chambers of land joined by corridors,
   * with sea between them. Every chamber is linked to its nearest ones;
   * then more corridors and chambers are added until there are at least
   * `least` cells of land, or as many as the reach of the grid holds.
   */
  function shapeWeb(rng, grid, style, least) {
    const { size, xy, nbr, neighboursOf, halfW, halfH } = grid;
    const limit = { x: halfW * ISLAND_REACH.x, y: halfH * ISLAND_REACH.y };
    const at = (cell) => [xy[cell * 2], xy[cell * 2 + 1]];
    const inReach = ([x, y]) => Math.hypot((x - halfW) / limit.x, (y - halfH) / limit.y) < 1;
    const apart = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    // Chambers are sized and counted for the usual grid; a smaller one gets smaller and fewer.
    const cells = reachCells(halfW, halfH);
    const scale = Math.sqrt(cells / reachCells(SQRT3 * (MAP_COLS - 0.5) / 2, 1.5 * (MAP_ROWS - 1) / 2));
    const aim = Math.max(style.fill * cells, least);
    const first = Math.max(2, Math.round((style.chambers[0] + rng.int(style.chambers[1] - style.chambers[0] + 1)) * scale * scale));

    let land = new Uint8Array(size);
    const counted = () => land.reduce((total, value) => total + value, 0);
    const chambers = [];

    /** A chamber of land about `x, y`, its rim wobbling a little. The cells it took are noted. */
    const chamber = (x, y, radius) => {
      const phase = rng.next() * TAU;
      const taken = [];
      for (let cell = 0; cell < size; cell++) {
        const dx = xy[cell * 2] - x;
        const dy = xy[cell * 2 + 1] - y;
        if (Math.abs(dx) > radius * 1.3 || Math.abs(dy) > radius * 1.3) continue;
        const rim = 1 + 0.14 * Math.sin(3 * Math.atan2(dy, dx) + phase);
        if (Math.hypot(dx, dy) < radius * rim && inReach(at(cell))) {
          land[cell] = 1;
          taken.push(cell);
        }
      }
      return { x, y, radius, cells: taken };
    };

    /** One chamber more, set down where there is the most room between it and the others. */
    const add = () => {
      const radius = (style.radius[0] + rng.next() * (style.radius[1] - style.radius[0])) * scale;
      let best = null;
      for (let tries = 0; tries < 16; tries++) {
        const angle = rng.next() * TAU;
        const far = Math.sqrt(rng.next()) * (1 - (1.4 * radius) / limit.y);
        const spot = [halfW + Math.cos(angle) * far * limit.x, halfH + Math.sin(angle) * far * limit.y];
        const room = chambers.length ? Math.min(...chambers.map((other) => apart([other.x, other.y], spot) - other.radius)) : Infinity;
        if (!best || room > best.room) best = { x: spot[0], y: spot[1], room };
      }
      if (best.room < radius * 0.9) return;           // no room left for a chamber this size
      const made = chamber(best.x, best.y, radius);
      if (made.cells.length) chambers.push(made);
    };

    /** A corridor of land, as many cells wide as the style says, that wanders from chamber `a` over to chamber `b`. */
    const trail = (a, b) => {
      const width = Math.max(1, Math.round(style.corridor[0] * scale)) + (rng.next() < style.corridor[1] ? 1 : 0);
      const side = rng.next() < 0.5 ? 1 : -1;          // a corridor more than one cell wide keeps to one side of its line
      const target = new Set(b.cells);
      let cell = a.cells.reduce((nearest, c) => (apart(at(c), [b.x, b.y]) < apart(at(nearest), [b.x, b.y]) ? c : nearest));
      let heading = Math.atan2(b.y - at(cell)[1], b.x - at(cell)[0]);
      for (let step = 0; step < 120 && !target.has(cell); step++) {
        const here = at(cell);
        const bearing = Math.atan2(b.y - here[1], b.x - here[0]);
        heading += Math.atan2(Math.sin(bearing - heading), Math.cos(bearing - heading)) * 0.4 + (rng.next() - 0.5) * style.wander;
        const k = toward(heading);
        const next = nbr[cell * 6 + k];
        if (next < 0 || !inReach(at(next))) {
          heading = bearing;
          continue;
        }
        cell = next;
        land[cell] = 1;
        for (let wide = 1, edge = cell; wide < width; wide++) {
          edge = nbr[edge * 6 + BY_ANGLE[(BY_ANGLE.indexOf(k) + side + 6) % 6]];
          if (edge < 0 || !inReach(at(edge))) break;
          land[edge] = 1;
        }
      }
    };

    for (let i = 0; i < first; i++) add();
    const joined = [];                                 // for each chamber, those it is linked to
    const link = (a, b) => {
      const mine = joined[a] || (joined[a] = new Set());
      if (a === b || mine.has(b)) return;
      mine.add(b);
      (joined[b] || (joined[b] = new Set())).add(a);
      trail(chambers[a], chambers[b]);
    };

    // Each chamber is linked to its nearest so many: the network has short ways round, and loops in it.
    chambers.forEach((a, i) => {
      const near = chambers.map((b, j) => ({ j, apart: j === i ? Infinity : apart([a.x, a.y], [b.x, b.y]) }))
        .sort((p, q) => p.apart - q.apart);
      for (let k = 0; k < style.links && k < near.length; k++) link(i, near[k].j);
    });
    // Whatever chambers that leaves in separate parts of the network are linked, the closest first.
    const nearestTo = (i) => chambers.reduce((best, b, j) => (j !== i && apart([b.x, b.y], [chambers[i].x, chambers[i].y]) < apart([chambers[best].x, chambers[best].y], [chambers[i].x, chambers[i].y]) ? j : best), i === 0 ? 1 : 0);
    for (let guard = 0; guard < chambers.length; guard++) {
      const partOf = chambers.map(() => -1);
      let parts = 0;
      chambers.forEach((_, start) => {
        if (partOf[start] >= 0) return;
        partOf[start] = parts++;
        for (let q = 0, queue = [start]; q < queue.length; q++) {
          for (const other of joined[queue[q]] || []) if (partOf[other] < 0) {
            partOf[other] = partOf[start];
            queue.push(other);
          }
        }
      });
      let closest = null;
      chambers.forEach((a, i) => chambers.forEach((b, j) => {
        if (partOf[i] === partOf[j]) return;
        const between = apart([a.x, a.y], [b.x, b.y]);
        if (!closest || between < closest.apart) closest = { i, j, apart: between };
      }));
      if (!closest) break;
      link(closest.i, closest.j);
    }

    // More corridors and chambers until there is land enough.
    for (let guard = 0; guard < 400 && counted() < aim; guard++) {
      const before = chambers.length;
      if (before >= 2 && rng.next() < 0.4) {
        trail(rng.pick(chambers), rng.pick(chambers));    // one corridor more, for another way round
      } else {
        add();                                             // or one chamber more, joined to the nearest there is
        if (chambers.length > before && chambers.length >= 2) link(chambers.length - 1, nearestTo(chambers.length - 1));
      }
    }

    // Keep only the largest landmass, in case a corridor fell short of its chamber.
    const cellsOf = [];
    for (let cell = 0; cell < size; cell++) if (land[cell]) cellsOf.push(cell);
    const mainland = connectedParts(cellsOf, (cell) => neighboursOf(cell).filter((n) => land[n]))[0] || [];
    land.fill(0);
    for (const cell of mainland) land[cell] = 1;
    return land;
  }

  /**
   * The island, as a mask of tiles, for the last level of the terrain scale:
   * a maze, a network of corridors one tile wide with a wall of sea one tile
   * wide between one corridor and the next. The tiles of the grid are of
   * three kinds, no two of a kind touching: crossings, the stretches between
   * them, and walls, which stay sea. So many crossings as make an island of
   * about `least` tiles, those nearest the middle of the grid, are joined
   * into a tree grown one stretch at a time, mostly on from the crossing
   * last reached; then some stretches left out are laid from crossing to
   * crossing for rings, and whatever is still wanting is carried on from
   * the ends of the maze.
   */
  function shapeMaze(rng, grid, style, least) {
    const { cols, size, xy, neighboursOf, halfW, halfH } = grid;
    const CROSSING = 0;
    const STRETCH = 1;
    /** Crossing, stretch or wall: counted in axial columns, which run straight down the grid. */
    const kindOf = (cell) => {
      const row = Math.floor(cell / cols);
      return ((cell % cols - Math.floor(row / 2) - row) % 3 + 3) % 3;
    };
    const kind = new Int8Array(size);
    for (let cell = 0; cell < size; cell++) kind[cell] = kindOf(cell);
    const stretchesOf = (crossing) => neighboursOf(crossing).filter((n) => kind[n] === STRETCH);
    const endsOf = (stretch) => neighboursOf(stretch).filter((n) => kind[n] === CROSSING);

    // A tree of n crossings is 2n − 1 tiles, and a ring one more: about so many rings as leave whole crossings.
    const rings = Math.round(least * style.rings);
    const crossings = Math.max(1, Math.floor((least + 1 - rings) / 2));

    // The crossings the maze grows over: so many of those nearest the middle
    // of the grid, as the crow flies in an oval of the grid's own shape,
    // turned and stretched a little by chance.
    const turn = (rng.next() - 0.5) * 0.7;
    const oval = 0.85 + rng.next() * 0.35;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const near = [];
    for (let cell = 0; cell < size; cell++) {
      if (kind[cell] !== CROSSING) continue;
      const x = (xy[cell * 2] - halfW) / halfW;
      const y = (xy[cell * 2 + 1] - halfH) / halfH;
      near.push({ cell, out: Math.hypot((x * cos + y * sin) * oval, (y * cos - x * sin) / oval) * (1 + style.wobble * rng.next()) });
    }
    near.sort((p, q) => p.out - q.out);
    const field = new Uint8Array(size);
    for (let i = 0; i < Math.min(crossings, near.length); i++) field[near[i].cell] = 1;

    const taken = new Uint8Array(size);
    let count = 0;
    const take = (cell) => {
      taken[cell] = 1;
      count++;
    };
    // The tree: from each crossing on the frontier over a stretch that leads
    // to the island from nowhere else, to a crossing of the field not reached
    // yet; the stretches that would join it to itself are kept for rings.
    // Where the field cannot be grown over whole, the tree goes on to the
    // crossings beyond it until it has as many as were asked for.
    const front = [near[0].cell];
    take(front[0]);
    const enough = 2 * Math.min(crossings, near.length) - 1;  // the tiles of a tree over every crossing wanted
    for (let pass = 0; pass < 2 && count < enough; pass++) {
      if (pass) for (let cell = 0; cell < size; cell++) if (taken[cell] && kind[cell] === CROSSING) front.push(cell);
      while (front.length && count < enough) {
        const at = rng.next() < style.on ? front.length - 1 : rng.int(front.length);
        const moves = [];
        for (const stretch of stretchesOf(front[at])) {
          if (taken[stretch] || endsOf(stretch).filter((n) => taken[n]).length !== 1) continue;
          for (const end of endsOf(stretch)) if (!taken[end] && (pass || field[end])) moves.push([stretch, end]);
        }
        if (!moves.length) {
          front.splice(at, 1);
          continue;
        }
        const [stretch, end] = rng.pick(moves);
        take(stretch);
        take(end);
        front.push(end);
      }
    }

    // Rings: stretches left out that join crossings both in the island
    // already, so long as neither is a dead end, which a maze is kept.
    while (count < least) {
      const loose = [];
      for (let cell = 0; cell < size; cell++) {
        if (taken[cell] || kind[cell] !== STRETCH) continue;
        const joined = endsOf(cell).filter((n) => taken[n]);
        if (joined.length >= 2 && joined.every((end) => stretchesOf(end).filter((n) => taken[n]).length >= 2)) loose.push(cell);
      }
      if (!loose.length) break;
      take(rng.pick(loose));
    }

    // Still short: the maze is carried on. A stretch that would end blind, or
    // a crossing that two or three of the island's stretches lead to, is one
    // tile; a free stretch beside the island with the crossing it leads to is
    // two; and where nothing else is left, a stretch that cuts a dead end short.
    while (count < least) {
      const alone = [];
      const onward = [];
      const late = [];
      for (let cell = 0; cell < size; cell++) {
        if (taken[cell]) continue;
        if (kind[cell] === CROSSING) {
          if (stretchesOf(cell).some((n) => taken[n])) alone.push(cell);
          continue;
        }
        if (kind[cell] !== STRETCH) continue;
        const held = endsOf(cell).filter((n) => taken[n]).length;
        if (held === 1) {
          alone.push(cell);
          const end = endsOf(cell).find((n) => !taken[n]);
          if (end != null) onward.push([cell, end]);
        } else if (held === 2) {
          late.push(cell);
        }
      }
      if (onward.length && ((least - count) % 2 === 0 || !(alone.length || late.length))) {
        const [stretch, end] = rng.pick(onward);
        take(stretch);
        take(end);
      } else if (alone.length) {
        take(rng.pick(alone));
      } else if (late.length) {
        take(rng.pick(late));
      } else {
        break;
      }
    }
    return taken;
  }

  /** The grid a map is laid out on: `cols` by `rows` pointy-top hexagons on offset rows, each with its place and its neighbours. */
  function layGrid(cols, rows, wanted) {
    const size = cols * rows;
    const xy = new Float64Array(size * 2);
    const nbr = new Int32Array(size * 6).fill(-1);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        xy[i * 2] = SQRT3 * (c + 0.5 * (r & 1));
        xy[i * 2 + 1] = 1.5 * r;
        DIRS.forEach((dir, k) => {
          const step = (r & 1) ? dir.odd : dir.even;
          const nc = c + step[0];
          const nr = r + step[1];
          nbr[i * 6 + k] = (nc >= 0 && nc < cols && nr >= 0 && nr < rows) ? nr * cols + nc : -1;
        });
      }
    }
    const neighboursOf = (cell) => {
      const out = [];
      for (let k = 0; k < 6; k++) {
        const n = nbr[cell * 6 + k];
        if (n >= 0) out.push(n);
      }
      return out;
    };
    return {
      cols, rows, wanted, size, xy, nbr, neighboursOf,
      halfW: SQRT3 * (cols - 0.5) / 2,
      halfH: 1.5 * (rows - 1) / 2,
    };
  }

  /** Whether the land would stay in one piece without `cell`. */
  function spared(land, grid, cell) {
    const around = grid.neighboursOf(cell).filter((n) => land[n]);
    if (around.length < 2) return true;
    const seen = new Set([around[0]]);
    let left = around.length - 1;
    for (let q = 0, queue = [around[0]]; q < queue.length && left; q++) {
      for (const n of grid.neighboursOf(queue[q])) {
        if (n === cell || !land[n] || seen.has(n)) continue;
        seen.add(n);
        queue.push(n);
        if (around.includes(n)) left--;
      }
    }
    return left === 0;
  }

  /**
   * Jogs the borders of the territories of an island made of tiles, whose
   * cells each territory holds in `cells` and whose land and owners are
   * `land` and `owner`, so that neither the territories nor the coast are
   * all of one shape:
   * - Between neighbours, along some borders a cell of one territory changes
   *   places with a cell of the other.
   * - Along the coast, on the part of some territories a cell that sticks out
   *   into the sea is given up for a cell of sea that the territory's land
   *   lies round.
   * A trade is made only if the island and both (or the one) territories stay
   * in one piece, no cell of the coast is left with fewer than three cells of
   * land beside it, and every territory stays within `TERRITORY_ACROSS` of
   * its cells across and as many rows down; the cells change nothing else. In
   * a maze (`apart`), where a corridor is one territory wide, a cell taken
   * from the sea must also touch no other territory, so that no wall is breached.
   */
  function jogBorders(rng, grid, land, owner, cells, apart) {
    const { cols, neighboursOf } = grid;
    const rowOf = (cell) => Math.floor(cell / cols);
    const colOf = (cell) => cell % cols;
    const beside = (cell, at) => neighboursOf(cell).some((n) => land[n] && owner[n] === at);
    const landBeside = (cell, without) => neighboursOf(cell).filter((n) => n !== without && land[n]).length;

    /** Whether territory `at` would lie in one piece and within bounds, if it gave up `cell` and took `other` instead. */
    const sound = (at, cell, other) => {
      const box = [Infinity, -Infinity, Infinity, -Infinity];
      const rest = [];
      for (const own of cells[at]) {
        if (own === cell) continue;
        rest.push(own);
        box[0] = Math.min(box[0], rowOf(own));
        box[1] = Math.max(box[1], rowOf(own));
        box[2] = Math.min(box[2], colOf(own));
        box[3] = Math.max(box[3], colOf(own));
      }
      if (!rest.length) return false;
      if (Math.max(box[1], rowOf(other)) - Math.min(box[0], rowOf(other)) >= TERRITORY_ACROSS) return false;
      if (Math.max(box[3], colOf(other)) - Math.min(box[2], colOf(other)) >= TERRITORY_ACROSS) return false;
      const inside = new Set(rest);
      const seen = new Set([rest[0]]);
      for (let q = 0, queue = [rest[0]]; q < queue.length; q++) {
        for (const n of neighboursOf(queue[q])) if (inside.has(n) && !seen.has(n)) {
          seen.add(n);
          queue.push(n);
        }
      }
      return seen.size === rest.length && neighboursOf(other).some((n) => inside.has(n));
    };

    for (let pass = 0; pass < TILE_JOGS; pass++) {
      // Every two territories that touch, once.
      const seen = new Set();
      const pairs = [];
      cells.forEach((mine, at) => {
        for (const cell of mine) {
          for (const n of neighboursOf(cell)) {
            if (!land[n] || owner[n] === at) continue;
            const key = Math.min(at, owner[n]) * cells.length + Math.max(at, owner[n]);
            if (!seen.has(key)) {
              seen.add(key);
              pairs.push([at, owner[n]]);
            }
          }
        }
      });
      for (const [p, q] of rng.shuffle(pairs)) {
        if (rng.next() > TILE_JOG_CHANCE) continue;
        const mine = cells[p].filter((cell) => beside(cell, q));
        const theirs = cells[q].filter((cell) => beside(cell, p));
        for (let tries = 0; tries < 8 && mine.length && theirs.length; tries++) {
          const give = rng.pick(mine);
          const get = rng.pick(theirs);
          if (!sound(p, give, get) || !sound(q, get, give)) continue;
          // In a maze neither cell may touch a third territory, or the trade would breach a wall.
          if (apart && ![give, get].every((cell) => neighboursOf(cell).every((n) => !land[n] || owner[n] === p || owner[n] === q))) continue;
          cells[p][cells[p].indexOf(give)] = get;
          cells[q][cells[q].indexOf(get)] = give;
          owner[give] = q;
          owner[get] = p;
          break;
        }
      }

      // The coast: what sticks out goes, and sea hemmed in by the territory comes in.
      for (const at of rng.shuffle(range(cells.length))) {
        if (rng.next() > TILE_JOG_CHANCE) continue;
        const mine = cells[at];
        const out = rng.shuffle(mine.filter((cell) => landBeside(cell, -1) <= 3));
        const inlet = new Set();
        for (const cell of mine) for (const n of neighboursOf(cell)) if (!land[n]) inlet.add(n);
        let done = false;
        for (const give of out) {
          for (const get of rng.shuffle(Array.from(inlet))) {
            if (!sound(at, give, get) || landBeside(get, give) < 2) continue;
            if (apart && !neighboursOf(get).every((n) => !land[n] || owner[n] === at)) continue;
            if (!neighboursOf(give).every((n) => !land[n] || landBeside(n, give) >= 3)) continue;
            if (!spared(land, grid, give)) continue;
            land[give] = 0;
            owner[give] = -1;
            land[get] = 1;
            owner[get] = at;
            mine[mine.indexOf(give)] = get;
            done = true;
            break;
          }
          if (done) break;
        }
      }
    }
  }

  /**
   * Builds a random island on a hex grid, cut into exactly
   * `options.territories` territories, each of `TERRITORY_CELLS` cells lying
   * within `TERRITORY_ACROSS` of them across and as many rows deep, its land
   * as `options.terrain` has it on the terrain scale.
   * The island is made of its territories from the first. A territory is a
   * tile of sixteen hexagons in a set shape, four hexagons wide and five rows
   * deep, and the tiles lie side by side on a lattice with no gap between
   * them and none overlapping. Which tiles make the island is settled on a
   * grid of tiles (by `options.cols` and `options.rows` if they are given,
   * otherwise one large enough for so many), by the shapers that give the
   * terrain its character, at a stroke four hexagons wide; the island is
   * then grown or trimmed to exactly so many tiles, and its borders jogged.
   * Where the grid of tiles is given, the island may hold fewer territories
   * than asked, if the grid has not room for so many.
   * Returns cell geometry plus `territories`: { id, cells, centre, neighbours }.
   */
  function generateMap(rng, options) {
    const o = options || {};
    const wanted = Math.max(1, Math.floor(o.territories) || MAP_TERRITORIES);
    const terrain = within(o.terrain, TERRAIN_MIN, TERRAIN_MAX, TERRAIN_DEFAULT);
    const maze = terrain >= MAZE_FROM;
    const style = maze ? MAZED[terrain] : terrain >= NETWORK_FROM ? NETWORKED[terrain] : LOBED[terrain];
    // The grid of tiles: of the usual shape unless given, and large enough that
    // the island fills it about as full as the usual one does. An island of few
    // territories fills its grid fuller still, or it would lie in two long rows;
    // a maze keeps the room it is given, its corridors being one tile wide.
    const fewer = maze ? 0 : Math.min(1, Math.max(0, (MAP_TERRITORIES - wanted) / (MAP_TERRITORIES - MAP_MIN_TERRITORIES)));
    const room = wanted / (TILE_FILL[terrain] + (0.62 - TILE_FILL[terrain]) * fewer);
    const tileCols = o.cols || o.rows ? Math.max(2, Math.floor(o.cols) || 2) : Math.max(3, Math.round(Math.sqrt(room * MAP_COLS / MAP_ROWS)));
    const tileRows = o.cols || o.rows ? Math.max(2, Math.floor(o.rows) || 2) : Math.max(2, Math.round(room / tileCols));
    const tiles = layGrid(tileCols, tileRows, wanted);
    const taken = maze ? shapeMaze(rng, tiles, style, wanted) : terrain >= NETWORK_FROM ? shapeWeb(rng, tiles, style, wanted) : shapeIsland(rng, tiles, style, wanted);
    const beside = (cell) => tiles.neighboursOf(cell).filter((n) => taken[n]).length;
    const held = [];
    for (let cell = 0; cell < tiles.size; cell++) if (taken[cell]) held.push(cell);
    // A grid too small for the shaper to make anything of: the island sets out from its middle.
    if (!held.length) {
      const middle = (tileRows >> 1) * tileCols + (tileCols >> 1);
      taken[middle] = 1;
      held.push(middle);
    }

    // Trimmed to the number wanted: a tile with as few tiles beside it as any
    // goes, and never one that would cut the island in two.
    while (held.length > wanted) {
      let out = -1;
      let least = 7;
      for (const cell of rng.shuffle(held)) {
        const n = beside(cell);
        if (n < least && spared(taken, tiles, cell)) {
          least = n;
          out = cell;
        }
      }
      if (out < 0) break;
      taken[out] = 0;
      held.splice(held.indexOf(out), 1);
    }
    // Grown to it: a tile beside the island, twice in three where the coast
    // folds in on it, so that bays fill up before the island grows out.
    for (let guard = 0; guard < 4 * wanted && held.length < wanted; guard++) {
      const coast = new Set();
      for (const cell of held) for (const n of tiles.neighboursOf(cell)) if (!taken[n]) coast.add(n);
      if (!coast.size) break;
      const folds = Array.from(coast).filter((cell) => beside(cell) >= 3);
      const cell = folds.length && rng.next() < 0.65 ? rng.pick(folds) : rng.pick(Array.from(coast));
      taken[cell] = 1;
      held.push(cell);
    }

    // Where the tiles lie on the lattice, each by the row and column of its
    // cells with the lattice's origin at (0, 0); then the grid of hexagons is
    // cut to fit them, with a strip of sea two cells wide about the island, so
    // that the coast may be jogged into the outermost of the two.
    const placed = held.map((cell) => {
      const across = Math.floor(cell / tileCols);
      const r = 4 * across;                             // the tile's place on the lattice, in rows and in columns counted straight down the grid
      const q = 4 * (cell % tileCols - (across >> 1));
      return TILE.map(([tq, tr]) => [r + tr, q + tq + Math.floor((r + tr) / 2)]);
    });
    let top = Infinity;
    let bottom = -Infinity;
    let left = Infinity;
    let right = -Infinity;
    for (const tile of placed) {
      for (const [r, c] of tile) {
        top = Math.min(top, r);
        bottom = Math.max(bottom, r);
        left = Math.min(left, c);
        right = Math.max(right, c);
      }
    }
    const grid = layGrid(right - left + 5, bottom - top + 5, wanted);
    const { size, xy, neighboursOf } = grid;
    const land = new Uint8Array(size);
    const owner = new Int16Array(size).fill(-1);
    const cells = placed.map((tile, id) => tile.map(([r, c]) => {
      const at = (r - top + 2) * grid.cols + c - left + 2;
      land[at] = 1;
      owner[at] = id;
      return at;
    }));
    jogBorders(rng, grid, land, owner, cells, maze);

    // Numbered from the top-left corner of the island.
    const order = cells.map((mine, at) => ({ mine, at })).sort((p, q) => Math.min(...p.mine) - Math.min(...q.mine));
    const cellOwner = new Int16Array(size).fill(-1);
    const territories = order.map(({ mine }, id) => {
      for (const cell of mine) cellOwner[cell] = id;
      return { id, cells: mine.slice().sort((p, q) => p - q), centre: 0, neighbours: [] };
    });
    const borders = territories.map(() => new Set());
    for (let cell = 0; cell < size; cell++) {
      if (!land[cell]) continue;
      for (const n of neighboursOf(cell)) {
        if (land[n] && cellOwner[n] !== cellOwner[cell]) {
          borders[cellOwner[cell]].add(cellOwner[n]);
          borders[cellOwner[n]].add(cellOwner[cell]);
        }
      }
    }

    // Park each territory's dice on the cell closest to its centre that has
    // the fewest edges pointing outside the territory.
    for (const territory of territories) {
      const inside = new Set(territory.cells);
      const cx = sum(territory.cells.map((c) => xy[c * 2])) / inside.size;
      const cy = sum(territory.cells.map((c) => xy[c * 2 + 1])) / inside.size;
      let bestScore = Infinity;
      for (const cell of territory.cells) {
        const outside = 6 - neighboursOf(cell).filter((n) => inside.has(n)).length;
        const score = outside * 4 + Math.hypot(xy[cell * 2] - cx, xy[cell * 2 + 1] - cy);
        if (score < bestScore) {
          bestScore = score;
          territory.centre = cell;
        }
      }
      territory.neighbours = Array.from(borders[territory.id]).sort((a, b) => a - b);
    }

    return Object.assign({ land, cellOwner, territories }, grid);
  }

  // SUMS[n][s] = chance that n dice total exactly s.
  const SUMS = [[1]];
  for (let n = 1; n <= STACK_MAX; n++) {
    const previous = SUMS[n - 1];
    const current = new Float64Array(6 * n + 1);
    for (let s = n; s <= 6 * n; s++) {
      for (let face = 1; face <= 6; face++) current[s] += (previous[s - face] || 0) / 6;
    }
    SUMS.push(current);
  }

  /** Chance that `attack` dice out-roll `defend` dice. Ties go to the defender. */
  function winProbability(attack, defend) {
    const attackSums = SUMS[attack];
    const defendSums = SUMS[defend];
    let chance = 0;
    let below = 0;                      // chance the defender totalled less than s
    for (let s = 0; s < attackSums.length; s++) {
      chance += attackSums[s] * below;
      below += defendSums[s] || 0;
    }
    return chance;
  }

  /**
   * Rounds of reinforcements dealt at the start, for a level of the five-point
   * scale. Each round deals a player one die per territory they hold, set down
   * at random among them; the fourth level deals as many rounds as fill the
   * stacks to about half, and the fifth starts with full stacks, so needs none.
   */
  function openingRounds(level, maxDice) {
    if (level >= START_MAX) return 0;
    if (level === START_MAX - 1) return Math.max(3, Math.floor(maxDice / 2) - 1);
    return level - 1;
  }

  /**
   * Splits a map into exactly `parts` connected groups of territories which
   * together cover all of them, as even in size as the map allows. Of a number
   * of tries, the most even is returned.
   */
  function splitEvenly(neighbours, parts, rng) {
    const total = neighbours.length;
    if (parts >= total) return range(total).map((cell) => [cell]);
    const flawOf = (groups) => {
      const sizes = groups.map((group) => group.length);
      // A group torn in pieces weighs more than any difference in size.
      const torn = groups.filter((group) => connectedParts(group, (cell) => neighbours[cell].filter((n) => group.includes(n))).length > 1).length;
      return Math.max(...sizes) - Math.min(...sizes) + total * torn;
    };
    let best = null;
    for (let tries = 0; tries < 60 && !(best && best.flaw <= 1); tries++) {
      const groups = cutEvenly(neighbours, parts, rng);
      const flaw = flawOf(groups);
      if (!best || flaw < best.flaw) best = { groups, flaw };
    }
    // A map of corridors, where the growth is shut in by walls of water: trees are tried, each laid at random, for a cut
    // with the shares even; where the map has none, for the least uneven one it has, every group in one piece.
    const small = Math.floor(total / parts);
    const windows = [[small, small + 1]];
    if (small > 1) windows.push([small - 1, small + 1]);
    windows.push([small, small + 2]);
    for (let gap = 3; gap < total; gap++) windows.push([Math.max(1, small - Math.floor(gap / 2)), small + Math.ceil(gap / 2)]);
    for (const [low, high] of windows) {
      if (best.flaw <= high - low) break;
      for (let tree = 0; tree < 3; tree++) {
        const groups = cutTree(neighbours, parts, rng, low, high);
        if (!groups) continue;
        const flaw = flawOf(groups);
        if (flaw < best.flaw) best = { groups, flaw };
        if (best.flaw <= high - low) break;
      }
    }
    return best.groups;
  }

  // Room for what `cutEvenly` tells of what is left, made over again only for a larger map than
  // any cut so far: no cut is made within a cut.
  const marks = { pass: 0, cameTo: null, leadsTo: null, under: null, above: null, step: null, tree: null, loose: null };
  const mark = (n) => {
    if (marks.under && marks.under.length >= n) return;
    for (const name of ['cameTo', 'leadsTo', 'under', 'above', 'step', 'tree']) marks[name] = new Int32Array(n);
    marks.loose = new Int32Array(n * 3);
  };

  /**
   * One split as `splitEvenly` describes. Each group grows from a territory on
   * the edge of what is left, keeping compact, and does not cut what is left
   * in two while it has a choice. A group shut in before it is big enough is
   * let through the groups already cut, or else has the group next to it given
   * back to be cut again; failing both it keeps what it has, and the groups
   * still to come share out the rest afresh. The last group takes all that is
   * left, whether or not it could reach it.
   */
  function cutEvenly(neighbours, parts, rng) {
    const left = new Set(range(neighbours.length));            // territories not in a group yet
    const among = (cells) => (cell) => neighbours[cell].filter((n) => cells.has(n));
    const pieces = (cells) => connectedParts(Array.from(cells), among(cells));
    // What taking a territory would make of what is left, as `pieces` tells of what is left without
    // it: for every territory of `edge` at once, in one pass over what is left instead of one for
    // each. A tree is laid over every piece of it, and a territory taken out of its tree leaves a
    // piece of its own for every branch under it that leads no higher than itself, and one for all
    // the rest. Each gets how many pieces that makes and the smallest of them, 0 where they come
    // out more than there are.
    const outcomes = (edge) => {
      const n = neighbours.length;
      mark(n);
      const { cameTo, leadsTo, under, above, step, tree, loose } = marks;
      marks.pass += n + 1;
      let tick = marks.pass;                               // stamps of this pass: nothing older counts as come to
      const enter = (cell, root) => {
        cameTo[cell] = leadsTo[cell] = ++tick;
        under[cell] = 1;
        tree[cell] = root;
        loose[cell * 3] = 0;
        loose[cell * 3 + 1] = 0;
        loose[cell * 3 + 2] = n + 1;                       // no branch yet: more than any piece holds
      };
      const sizes = [];                                    // the pieces of what is left, and the root of the tree on each
      const roots = [];
      const way = [];                                      // the branch being walked down, its root at the bottom
      for (const cell of left) {
        if (cameTo[cell] > marks.pass) continue;
        enter(cell, cell);
        above[cell] = -1;
        step[cell] = 0;
        way.push(cell);
        while (way.length) {
          const at = way[way.length - 1];
          const list = neighbours[at];
          let down = false;
          while (step[at] < list.length) {
            const other = list[step[at]++];
            if (!left.has(other) || other === above[at]) continue;   // taken already, or the way up
            if (cameTo[other] > marks.pass) {                       // come to before: a way back up from here
              leadsTo[at] = Math.min(leadsTo[at], cameTo[other]);
              continue;
            }
            enter(other, tree[at]);
            above[other] = at;
            step[other] = 0;
            way.push(other);
            down = true;
            break;
          }
          if (down) continue;
          way.pop();                                       // nothing left under it
          const up = above[at];
          if (up < 0) {
            sizes.push(under[at]);
            roots.push(at);
            continue;
          }
          under[up] += under[at];
          leadsTo[up] = Math.min(leadsTo[up], leadsTo[at]);
          if (leadsTo[at] >= cameTo[up]) {                 // this branch leads no higher than the one above it
            loose[up * 3]++;
            loose[up * 3 + 1] += under[at];
            loose[up * 3 + 2] = Math.min(loose[up * 3 + 2], under[at]);
          }
        }
      }
      const out = new Map();
      for (const cell of edge) {
        const root = tree[cell];
        const rest = under[root] - 1 - loose[cell * 3 + 1];   // what is left of its own piece once it is taken
        const count = sizes.length - 1 + loose[cell * 3] + (rest > 0 ? 1 : 0);
        let least = Math.min(rest > 0 ? rest : n + 1, loose[cell * 3] ? loose[cell * 3 + 2] : n + 1);
        for (let at = 0; at < sizes.length; at++) if (roots[at] !== root) least = Math.min(least, sizes[at]);
        out.set(cell, count > sizes.length ? 0 : least > n ? Infinity : least);
      }
      return out;
    };
    const holder = new Map(range(neighbours.length).map((cell) => [cell, null]));   // territory → the group cut that holds it
    const groups = [];
    let givenBack = 0;                                          // groups handed back to be cut again

    /** Hands back territories of the groups already cut, opening a way from `from` to `to`. Returns whether it could. */
    const letThrough = (from, to) => {
      const seen = new Map();                                  // a cut territory → the one before it on the way in
      const queue = [];
      for (const cell of from) for (const n of neighbours[cell]) if (holder.get(n) && !seen.has(n)) { seen.set(n, -1); queue.push(n); }
      for (let at = 0; at < queue.length; at++) {
        const cell = queue[at];
        for (const n of neighbours[cell]) if (holder.get(n) && !seen.has(n)) { seen.set(n, cell); queue.push(n); }
        if (!neighbours[cell].some((n) => to.has(n))) continue;
        const way = [];
        for (let c = cell; c !== -1; c = seen.get(c)) way.push(c);
        // Every group handing back territories keeps some, lying together.
        const sound = Array.from(new Set(way.map((c) => holder.get(c)))).every((g) => {
          const kept = g.filter((c) => !way.includes(c));
          return kept.length && pieces(new Set(kept)).length === 1;
        });
        if (!sound) continue;
        for (const c of way) { const g = holder.get(c); g.splice(g.indexOf(c), 1); holder.set(c, null); left.add(c); }
        return true;
      }
      return false;
    };

    while (groups.length < parts) {
      const coming = parts - groups.length;                     // groups still to be cut, this one included
      // This one's size: an even share of what is left, or one more for a share of the groups.
      const size = coming === 1 ? left.size : Math.floor(left.size / coming) + (rng.next() * coming < left.size % coming ? 1 : 0);
      // It starts on the edge of what is left, where a whole group fits if anywhere does.
      const roomy = pieces(left).filter((piece) => piece.length >= size);
      const from = roomy.length ? roomy.flat() : Array.from(left);
      const around = (cell) => neighbours[cell].filter((n) => left.has(n)).length;
      let fewest = Infinity;
      for (const cell of from) fewest = Math.min(fewest, around(cell));
      const seed = rng.pick(from.filter((cell) => around(cell) === fewest));
      const group = [seed];
      left.delete(seed);
      const grow = () => {
        const frontier = new Set(group.flatMap((cell) => neighbours[cell]).filter((n) => left.has(n)));
        while (group.length < size && frontier.size) {
          // Taking a territory must not cut what is left into more pieces if it can be helped, nor leave a small one.
          const calm = outcomes(frontier);
          const stillest = Math.max(...calm.values());
          const still = Array.from(frontier).filter((cell) => calm.get(cell) === stillest);
          const touching = (cell) => neighbours[cell].filter((n) => group.includes(n)).length;
          let most = 0;
          for (const cell of still) most = Math.max(most, touching(cell));
          const cell = rng.pick(still.filter((c) => touching(c) === most));
          frontier.delete(cell);
          group.push(cell);
          left.delete(cell);
          for (const n of neighbours[cell]) if (left.has(n)) frontier.add(n);
        }
      };
      for (let guard = 0; ; guard++) {
        grow();
        if (group.length >= size || guard >= 50) break;
        if (letThrough(group, left)) continue;
        // Shut in, with no way through: a group next to this one is handed back, to be cut again after it, a
        // limited number of times: one that opens onto the rest of what is left, where there is such a group.
        const beside = groups.filter((g) => g.some((cell) => neighbours[cell].some((n) => group.includes(n))));
        if (!beside.length || givenBack >= 2 * parts + 8) break;
        const [largest] = pieces(left);
        const gates = beside.filter((g) => g.some((cell) => neighbours[cell].some((n) => largest.includes(n))));
        const again = rng.pick(gates.length ? gates : beside);
        givenBack++;
        groups.splice(groups.indexOf(again), 1);
        for (const cell of again) { holder.set(cell, null); left.add(cell); }
      }
      if (groups.length === parts - 1) {                        // the last group takes all that is left, reached or not
        group.push(...left);
        left.clear();
      }
      for (const cell of group) holder.set(cell, group);
      groups.push(group);
    }
    return groups;
  }

  /**
   * One split for a map of corridors, where the growth of `cutEvenly` is shut
   * in by walls of water. A tree is laid over the map, its root and the order
   * of its branches at random, and every branch is told, from the leaves up,
   * the ways it could be cut: a piece left open at its top, of any size up to
   * the largest group, and the groups shut already, each of `low` to `high`
   * territories. What comes together at the root is the cut, `parts` groups
   * in all. Every group is a branch, in one piece; null where the tree has none.
   */
  function cutTree(neighbours, parts, rng, low, high) {
    const total = neighbours.length;
    const parent = new Int32Array(total).fill(-2);             // territory → the one it was come from, and -1 at the root
    const root = rng.int(total);
    parent[root] = -1;
    const order = [root];                                     // the root, and every territory after the one it hangs from
    for (let i = 0; i < order.length; i++) {
      for (const other of rng.shuffle(neighbours[order[i]])) if (parent[other] === -2) {
        parent[other] = order[i];
        order.push(other);
      }
    }
    const young = neighbours.map(() => []);                   // the branches hanging from each territory
    for (let i = 1; i < order.length; i++) young[parent[order[i]]].push(order[i]);
    const room = parts + 1;
    const key = (open, made) => open * room + made;           // a way of a branch: how many its open piece holds, and the groups made
    // For every territory, a table of the ways of its branch after each of the branches hanging from it in turn is
    // taken in: what the way was before, the branch, and whether its piece was shut there as a group of its own.
    const stages = new Array(total);
    for (let i = order.length - 1; i >= 0; i--) {
      const at = order[i];
      const own = [new Map([[key(1, 0), null]])];
      for (const child of young[at]) {
        const next = new Map();
        for (const [from] of own[own.length - 1]) {
          const open = Math.floor(from / room);
          for (const [there] of stages[child][stages[child].length - 1]) {
            const made = from % room + there % room;
            if (made > parts) continue;
            const piece = Math.floor(there / room);
            // The child's piece goes on growing into this one, or is shut as a group of its own.
            if (open + piece <= high && !next.has(key(open + piece, made))) next.set(key(open + piece, made), [open, from % room, child, there, false]);
            if (piece >= low && made < parts && !next.has(key(open, made + 1))) next.set(key(open, made + 1), [open, from % room, child, there, true]);
          }
        }
        own.push(next);
      }
      stages[at] = own;
    }
    const whole = [...stages[root][stages[root].length - 1].keys()].find((from) => Math.floor(from / room) >= low && from % room === parts - 1);
    if (whole === undefined) return null;
    // The groups, read back off the tables: each a piece that was shut, with those shut inside it.
    const shutIn = [[root, whole]];
    const pieceOf = (at, state) => {
      const cells = [at];
      let stage = stages[at].length - 1;
      for (let link = stages[at][stage].get(state); link; link = stages[at][stage].get(state)) {
        if (link[4]) shutIn.push([link[2], link[3]]); else cells.push(...pieceOf(link[2], link[3]));
        stage--;
        state = key(link[0], link[1]);
      }
      return cells;
    };
    const groups = [];
    for (let i = 0; i < shutIn.length; i++) groups.push(pieceOf(shutIn[i][0], shutIn[i][1]));
    return groups;
  }

  /**
   * Deals the territories of a map among `count` players as `placement` has
   * it, on a scale of three: every player's in one connected piece; in as many
   * pieces as their share has room for; or scattered one by one. The shares
   * come out even, and then as few as possible of a player's pieces touch,
   * and every player's in as few pieces as the map allows. Returns
   * [territory, player] pairs, every player's share as large as every other's,
   * give or take a territory.
   */
  function deal(neighbours, count, placement, rng) {
    const total = neighbours.length;
    const each = Math.floor(total / count);
    // In pieces: two or three territories to a piece, and never fewer than two pieces. With more, smaller pieces there are
    // more ways to keep a player's apart, which few players on a large share need.
    const pieces = placement === PLACEMENT_MIN ? 1 : placement === PLACEMENT_MAX ? total : each < 3 ? 1 : Math.max(2, Math.floor(each / 2));
    // Of two deals, the one with the shares nearer each other is taken, and of two as even, the one with fewer of a
    // player's pieces touching.
    const nearer = (deal, best) => !best || deal.spread < best.spread || (deal.spread === best.spread && deal.touches < best.touches);
    const single = () => handOut(neighbours.map((_, cell) => [cell]), neighbours, count, each + 1, rng);
    if (pieces === 1) {
      // One piece each: who gets which is the only question.
      const whole = splitEvenly(neighbours, count, rng);
      const sizes = whole.map((group) => group.length);
      const torn = whole.filter((group) => connectedParts(group, (cell) => neighbours[cell].filter((n) => group.includes(n))).length > 1).length;
      let one = { out: [], touches: 0, spread: Math.max(...sizes) - Math.min(...sizes) + total * torn };
      for (const [player, group] of rng.shuffle(whole).entries()) for (const cell of group) one.out.push([cell, player]);
      // A map of corridors may have no way of being cut into even pieces. Every player's in one piece is kept to a
      // territory or two of even where the shares are large enough for that to be a small matter; otherwise the shares
      // are kept even by every player starting in more pieces than one, as at the middle placement, as few as the map
      // allows, and failing all one territory to a piece.
      if (placement === PLACEMENT_MIN && one.spread <= (each >= 3 ? 2 : 1)) return one.out;
      for (let more = 2; one.spread > 1 && more * count < total; more++) {
        const deal = handOut(splitEvenly(neighbours, more * count, rng), neighbours, count, more, rng);
        if (nearer(deal, one)) one = deal;
      }
      if (one.spread > 1) {
        const deal = single();
        if (nearer(deal, one)) return deal.out;
      }
      return one.out;
    }
    // In pieces, the island is cut into zones and every zone into as many strips as go round, so that the pieces of the
    // players lie interleaved. Which number of zones suits the map is tried in turn, and all of them again where pieces
    // still touch or the shares came out uneven; scattered, every territory is a piece of its own, and a second deal is
    // made where two of a player's still touch.
    const scattered = placement === PLACEMENT_MAX;
    let best = null;
    for (let round = 0; round < 2 && !(best && best.touches === 0 && best.spread <= 1); round++) {
      for (const zones of scattered ? [1] : [...new Set([pieces, count])]) {
        const groups = scattered ? neighbours.map((_, cell) => [cell]) : splitEvenly(neighbours, zones, rng).flatMap((zone) => cutWithin(neighbours, zone, count * pieces / zones, rng));
        const deal = handOut(groups, neighbours, count, pieces, rng);
        if (nearer(deal, best)) best = deal;
        if (best.touches === 0 && best.spread <= 1) break;
      }
    }
    // A map of corridors may have no way of being cut into even pieces: every territory is then a piece of its own.
    if (best.spread > 1) {
      const deal = single();
      if (nearer(deal, best)) best = deal;
    }
    return best.out;
  }

  /** For each of `groups`, the groups it shares a border with. */
  function adjoined(groups, neighbours) {
    const unit = new Int16Array(neighbours.length);          // territory → the group it belongs to
    groups.forEach((cells, at) => { for (const cell of cells) unit[cell] = at; });
    return groups.map((cells, at) => [...new Set(cells.flatMap((cell) => neighbours[cell]).filter((cell) => unit[cell] !== at).map((cell) => unit[cell]))]);
  }

  /** `cells` of a map cut into `parts` connected groups, as `splitEvenly` cuts, named by the map's own territories. */
  function cutWithin(neighbours, cells, parts, rng) {
    const at = new Map(cells.map((cell, index) => [cell, index]));
    const inner = cells.map((cell) => neighbours[cell].filter((n) => at.has(n)).map((n) => at.get(n)));
    return splitEvenly(inner, parts, rng).map((group) => group.map((index) => cells[index]));
  }

  /**
   * Deals `groups` of territories among `count` players, `pieces` each, so
   * that as few as possible of a player's groups touch. The groups are of one
   * size or one more as a rule, and so are the shares: who gets a share one
   * territory larger is settled first, and so who gets the larger pieces.
   * Returns the pairs, how many pairs of a player's groups still touch, and
   * how far apart the shares came out.
   */
  function handOut(groups, neighbours, count, pieces, rng) {
    const total = neighbours.length;
    const sizeOf = (group) => groups[group].length;
    const beside = adjoined(groups, neighbours);
    const rank = rng.shuffle(range(count));
    const share = range(count).map((player) => Math.floor(total / count) + (rank.indexOf(player) < total % count ? 1 : 0));
    const slots = range(count).map(() => []);                  // the sizes of the pieces each player has coming
    const held = (player) => slots[player].reduce((all, size) => all + size, 0);
    for (const group of groups.map((_, at) => at).sort((a, b) => sizeOf(b) - sizeOf(a))) {
      let pick = -1;
      for (const player of range(count)) {
        if (slots[player].length === pieces) continue;
        // As many pieces as the others; among equals, whoever comes closest to their share.
        const better = pick < 0 || slots[player].length < slots[pick].length
          || (slots[player].length === slots[pick].length && Math.abs(held(player) + sizeOf(group) - share[player]) < Math.abs(held(pick) + sizeOf(group) - share[pick]));
        if (better) pick = player;
      }
      slots[pick].push(sizeOf(group));
    }
    // The shares are brought within a territory of each other: whoever has the
    // most trades a piece with whoever has the least, for one smaller by as
    // nearly half the difference as there is, until none is to be found.
    for (let guard = 0; guard < pieces * count; guard++) {
      const [most, least] = range(count).reduce(([most, least], player) => [held(player) > held(most) ? player : most, held(player) < held(least) ? player : least], [0, 0]);
      const gap = held(most) - held(least);
      if (gap <= 1) break;
      let trade = null;
      for (const big of slots[most]) {
        for (const small of slots[least]) {
          const by = big - small;                         // how much nearer each other the trade brings the two
          if (by > 0 && by <= Math.floor(gap / 2) && (!trade || by > trade[0] - trade[1])) trade = [big, small];
        }
      }
      if (!trade) break;
      slots[most].splice(slots[most].indexOf(trade[0]), 1, trade[1]);
      slots[least].splice(slots[least].indexOf(trade[1]), 1, trade[0]);
    }

    /** A deal in the making: who holds what, the sizes each player still has coming, and the pieces not dealt yet. */
    const begin = () => ({ who: new Int16Array(groups.length).fill(-1), free: slots.map((list) => list.slice()), pending: new Set(range(groups.length)) });
    const fits = (deal, group, player) => deal.free[player].includes(sizeOf(group));
    const clear = (deal, group, player) => !beside[group].some((g) => deal.who[g] === player);
    /**
     * The piece to deal next and the players it could go to: that with the fewest of them, clear of their own, the larger
     * first among equals. Where `lenient`, a piece bordered by every player's own may go wherever a piece of its size is due.
     */
    const next = (deal, lenient) => {
      let pick = -1;
      let options = null;
      for (const group of deal.pending) {
        let list = range(count).filter((player) => fits(deal, group, player) && clear(deal, group, player));
        if (!list.length && lenient) list = range(count).filter((player) => fits(deal, group, player));
        if (options && (list.length > options.length || (list.length === options.length && sizeOf(group) <= sizeOf(pick)))) continue;
        pick = group;
        options = list;
      }
      return [pick, options];
    };
    const give = (deal, group, player) => {
      deal.who[group] = player;
      deal.free[player].splice(deal.free[player].indexOf(sizeOf(group)), 1);
      deal.pending.delete(group);
    };
    const takeBack = (deal, group) => {
      deal.free[deal.who[group]].push(sizeOf(group));
      deal.who[group] = -1;
      deal.pending.add(group);
    };

    /** A deal with every piece clear of its player's own, looked for by trying every choice for the most forced piece; null where there is none. */
    const search = () => {
      const deal = begin();
      let steps = 3000;                                       // the search gives up on a cut that allows no such deal
      const go = () => {
        if (!deal.pending.size) return true;
        if (steps-- < 0) return false;
        const [group, options] = next(deal, false);
        for (const player of rng.shuffle(options)) {
          give(deal, group, player);
          if (go()) return true;
          takeBack(deal, group);
        }
        return false;
      };
      return go() ? deal.who : null;
    };

    /** One deal made straight through, a piece put next to its player's own where nowhere else is left. */
    const straight = () => {
      const deal = begin();
      while (deal.pending.size) {
        const [group, options] = next(deal, true);
        give(deal, group, rng.pick(options));
      }
      return deal.who;
    };
    return dealPieces(groups, beside, count, rng, search, straight, (who, a, b) => who[a] !== who[b] && sizeOf(a) === sizeOf(b));
  }

  /**
   * Who holds each of `groups` of territories: the deal `search` finds, with
   * none of a player's groups touching; failing that, the deal `straight`
   * makes, with groups for which `trade` holds then changing hands, each
   * trade the one that leaves the fewest of a player's groups touching, until
   * none do or nothing better is to be found. Returns the pairs, how many
   * pairs still touch, and how far apart the largest and the smallest share are.
   */
  function dealPieces(groups, beside, count, rng, search, straight, trade) {
    /** How many of a group's neighbours belong to whoever holds it. */
    const clashesAround = (who, group) => beside[group].reduce((sum, g) => sum + (who[g] === who[group]), 0);
    const touches = (who) => groups.reduce((sum, _, group) => sum + clashesAround(who, group), 0) / 2;
    let who = search();
    if (!who) {
      who = straight();
      const finest = who.slice();
      let finestTouch = touches(who);
      const swap = (a, b) => { const was = who[a]; who[a] = who[b]; who[b] = was; };
      // The groups whose clashes a trade of two can change: the two and all around them, each told
      // once. What a trade would make of the whole is told from these alone, not from every group.
      const changed = [];
      const counted = new Int32Array(groups.length);
      let telling = 0;
      const around = (a, b) => {
        telling++;
        changed.length = 0;
        for (const g of [a, b, ...beside[a], ...beside[b]]) {
          if (counted[g] === telling) continue;
          counted[g] = telling;
          changed.push(g);
        }
        return clashesAmong();
      };
      const clashesAmong = () => changed.reduce((sum, g) => sum + clashesAround(who, g), 0);
      let before = touches(who);
      for (let step = 0; step < 400 && finestTouch > 0; step++) {
        const crossed = range(groups.length).filter((at) => clashesAround(who, at) > 0);
        const group = rng.pick(crossed);
        const others = range(groups.length).filter((other) => trade(who, group, other));
        if (!others.length) continue;                          // a size of its own: not to be traded
        let best = null;
        let least = Infinity;
        let after = before;
        for (const other of others) {
          const was = around(group, other);
          swap(group, other);
          const now = before + (clashesAmong() - was) / 2;
          swap(group, other);
          if (now < least || (now === least && rng.next() < 0.5)) { least = now; best = other; }
        }
        // The cheapest trade; where every trade costs, one at random now and then, to get out of a dead end.
        if (least < before) {
          swap(group, best);
          after = least;
        } else if (rng.next() < 0.2) {
          const other = rng.pick(others);
          const was = around(group, other);
          swap(group, other);
          after = before + (clashesAmong() - was) / 2;
        }
        before = after;
        if (after < finestTouch) { finestTouch = after; finest.set(who); }
      }
      who = finest;
    }
    const out = [];
    for (const [group, player] of who.entries()) for (const cell of groups[group]) out.push([cell, player]);
    const held = range(count).map((player) => groups.reduce((sum, cells, group) => sum + (who[group] === player ? cells.length : 0), 0));
    return { out, touches: touches(who), spread: Math.max(...held) - Math.min(...held) };
  }

  class Game {
    constructor(map, options) {
      const o = options || {};
      const count = within(o.players, MIN_PLAYERS, MAX_PLAYERS, 7);
      this.map = map;
      this.territories = map.territories;
      this.rng = o.rng || new RNG();
      this.maxDice = within(o.maxDice, STACK_MIN, STACK_MAX, STACK_DEFAULT);   // dice a territory can hold
      this.owner = new Int16Array(this.territories.length).fill(-1);
      this.dice = new Uint8Array(this.territories.length);
      this.players = range(count).map((id) => ({
        id,
        isHuman: id === (o.human == null ? 0 : o.human),
        alive: true,
        stock: 0,
        income: 0,
        territories: 0,
        dice: 0,
      }));
      this.order = this.rng.shuffle(range(count));
      this.turn = 0;                    // position in `order`
      this.turnCount = 0;               // finished player turns
      this.winner = -1;

      // Territories are dealt as `placement` has it: every player's in one
      // connected piece, in a few pieces, or scattered one by one. At the top
      // of the scale of starting dice every one of them starts with a full
      // stack; otherwise each starts with a single die and rounds of
      // reinforcements follow, one die per territory a player holds, set down
      // at random on a territory of theirs with room.
      const opening = within(o.start, START_MIN, START_MAX, START_DEFAULT);
      const rounds = openingRounds(opening, this.maxDice);
      const placement = within(o.placement, PLACEMENT_MIN, PLACEMENT_MAX, PLACEMENT_DEFAULT);
      for (const [t, player] of deal(this.territories.map((territory) => territory.neighbours), count, placement, this.rng)) {
        this.owner[t] = player;
        this.dice[t] = opening === START_MAX ? this.maxDice : 1;
      }
      for (let round = 0; round < rounds; round++) {
        for (const player of this.players) {
          const mine = this.territoriesOf(player.id);
          for (let k = 0; k < mine.length; k++) {
            const room = this.territoriesOf(player.id).filter((t) => this.dice[t] < this.maxDice);
            if (!room.length) break;
            this.dice[this.rng.pick(room)] += 1;
          }
        }
      }
      for (const player of this.players) this.refresh(player.id);
    }

    /** Player whose turn it is. */
    get current() {
      return this.order[this.turn];
    }

    territoriesOf(player) {
      const out = [];
      for (let t = 0; t < this.owner.length; t++) if (this.owner[t] === player) out.push(t);
      return out;
    }

    isNeighbour(a, b) {
      return this.territories[a].neighbours.indexOf(b) !== -1;
    }

    canAttack(from, to) {
      if (this.winner >= 0 || !(to >= 0 && to < this.territories.length)) return false;
      if (this.owner[from] !== this.current || this.dice[from] < 2) return false;
      return this.owner[to] !== this.current && this.isNeighbour(from, to);
    }

    rollDice(from, to) {
      const roll = (n) => range(n).map(() => 1 + this.rng.int(6));
      return { attackRolls: roll(this.dice[from]), defendRolls: roll(this.dice[to]) };
    }

    /** Rolls for an attack and reports who would win, without changing anything. */
    previewAttack(from, to) {
      if (!this.canAttack(from, to)) throw new Error('illegal attack');
      const rolls = this.rollDice(from, to);
      const attackSum = sum(rolls.attackRolls);
      const defendSum = sum(rolls.defendRolls);
      return {
        from, to, attackSum, defendSum,
        attackRolls: rolls.attackRolls,
        defendRolls: rolls.defendRolls,
        success: attackSum > defendSum,
      };
    }

    /** Settles an attack with the given rolls and reports its consequences. */
    applyAttack(from, to, attackRolls, defendRolls) {
      if (!this.canAttack(from, to)) throw new Error('illegal attack');
      const defender = this.owner[to];
      const attackSum = sum(attackRolls);
      const defendSum = sum(defendRolls);
      const success = attackSum > defendSum;    // ties go to the defender
      if (success) {
        this.dice[to] = this.dice[from] - 1;
        this.owner[to] = this.current;
      }
      this.dice[from] = 1;
      this.refresh(this.current);
      this.refresh(defender);

      const living = this.players.filter((p) => p.alive);
      if (living.length === 1) this.winner = living[0].id;
      return {
        from, to, attackSum, defendSum, success,
        eliminated: this.players[defender].alive ? [] : [defender],
        winner: this.winner,
      };
    }

    attack(from, to) {
      const fight = this.previewAttack(from, to);
      return Object.assign(fight, this.applyAttack(from, to, fight.attackRolls, fight.defendRolls));
    }

    /** Groups of the player's territories that touch each other, largest first. */
    components(player) {
      const mine = new Set(this.territoriesOf(player));
      return connectedParts(mine, (t) => this.territories[t].neighbours.filter((n) => mine.has(n)));
    }

    refresh(player) {
      const p = this.players[player];
      const mine = this.territoriesOf(player);
      p.territories = mine.length;
      p.dice = sum(mine.map((t) => this.dice[t]));
      p.alive = mine.length > 0;
      p.income = mine.length ? this.components(player)[0].length : 0;
    }

    /** Banks reinforcements equal to the player's largest connected group. */
    startSupply() {
      const player = this.players[this.current];
      const before = player.stock;
      player.stock = Math.min(STOCK_MAX, player.stock + player.income);
      return { player: this.current, gain: player.stock - before, stock: player.stock };
    }

    /**
     * Moves one banked die onto a random territory that still has room, or onto
     * territory `at` when asked for it, if it is yours and has room. Returns
     * where it landed, or -1 if nothing was placed.
     */
    placeDie(at) {
      const p = this.players[this.current];
      if (p.stock <= 0) return -1;
      if (at == null) {
        const room = this.territoriesOf(this.current).filter((t) => this.dice[t] < this.maxDice);
        if (!room.length) return -1;
        at = this.rng.pick(room);
      }
      if (this.owner[at] !== this.current || this.dice[at] >= this.maxDice) return -1;
      this.dice[at] += 1;
      p.stock -= 1;
      p.dice += 1;
      return at;
    }

    endTurn() {
      if (this.winner >= 0) return;
      do {
        this.turn = (this.turn + 1) % this.order.length;
      } while (!this.players[this.current].alive);
      this.turnCount += 1;
    }

    /** The player holding more than `share` of all dice, if any. */
    leader(share) {
      const total = sum(this.players.map((p) => p.dice));
      let best = -1;
      let held = share;
      for (const p of this.players) {
        if (p.alive && total && p.dice / total > held) {
          best = p.id;
          held = p.dice / total;
        }
      }
      return best;
    }

    /**
     * Whether the player holds at least `part` in `whole` of the territories,
     * and as much of all the dice on the map. The shares are compared whole
     * against whole, so that exactly two thirds of 27 is 18, not a hair less.
     */
    dominates(player, part, whole) {
      const p = this.players[player];
      const dice = sum(this.players.map((other) => other.dice));
      return p.territories * whole >= this.territories.length * part && p.dice * whole >= dice * part;
    }
  }

  return {
    STACK_MIN, STACK_MAX, STACK_DEFAULT, START_MIN, START_MAX, START_DEFAULT, STOCK_MAX, MIN_PLAYERS, MAX_PLAYERS,
    TERRAIN_MIN, TERRAIN_MAX, TERRAIN_DEFAULT, PLACEMENT_MIN, PLACEMENT_MAX, PLACEMENT_DEFAULT,
    MAP_COLS, MAP_ROWS, MAP_TERRITORIES, MAP_MIN_TERRITORIES, MAP_MAX_TERRITORIES, TERRITORY_CELLS, TERRITORY_ACROSS,
    SQRT3, DIRS, CORNERS, ISLAND_REACH,
    RNG, Game, generateMap, openingRounds, winProbability, connectedParts, splitEvenly, within,
  };
});
