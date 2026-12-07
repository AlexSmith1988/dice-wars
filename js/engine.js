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
  const STOCK_MAX = 64;        // reinforcements a player can bank
  const MIN_PLAYERS = 2;
  const MAX_PLAYERS = 8;
  const MIN_TERRITORY = 6;     // the usual fewest cells in a territory; less where the land has to go round
  const MAP_COLS = 28;
  const MAP_ROWS = 20;
  // An island is cut into 27 territories unless another number is chosen, which
  // may be anywhere from 10 to 50.
  const MAP_TERRITORIES = 27;
  const MAP_MIN_TERRITORIES = 10;
  const MAP_MAX_TERRITORIES = 50;
  const SQRT3 = Math.sqrt(3);
  const TAU = Math.PI * 2;
  const SECTOR = Math.PI / 3;               // the angle between a hexagon and each neighbour
  // However it is shaped, an island stays inside an ellipse around the centre
  // of the grid this much smaller than the grid, so that every island takes
  // up about the same room; and it fills at least this share of that ellipse.
  const ISLAND_REACH = { x: 0.93, y: 0.9 };
  const ISLAND_FILL = 0.7;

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
   * The island's outline, as a mask of land cells: one to three lobes, side by
   * side or linked by a narrow neck, with arms reaching out into the sea, lakes
   * hollowed out of the middle and bites taken out of the shore. An island
   * that comes out too small is dealt again.
   */
  function shapeIsland(rng, grid) {
    const { size, xy, nbr, neighboursOf, halfW, halfH } = grid;
    const limit = { x: halfW * ISLAND_REACH.x, y: halfH * ISLAND_REACH.y };
    const at = (cell) => [xy[cell * 2], xy[cell * 2 + 1]];
    const inReach = ([x, y]) => Math.hypot((x - halfW) / limit.x, (y - halfH) / limit.y) < 1;
    const least = Math.round(ISLAND_FILL * Math.PI * limit.x * limit.y / (1.5 * SQRT3));
    const roll = () => rng.next() * TAU;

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
        const rim = 1 + 0.16 * (0.45 * Math.sin(2 * theta + phases[0]) + 0.35 * Math.sin(3 * theta + phases[1]) + 0.2 * Math.sin(5 * theta + phases[2]));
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
    for (let attempt = 0; attempt < 12 && !(best && best.count >= least); attempt++) {
      land.fill(0);
      arm.fill(0);

      // One to three lobes: a single broad one, overlapping ones, or two lying
      // end to end with a neck of land between them. Each is placed by its
      // offset from the middle of the grid, so the whole island stays centred.
      const count = rng.next() < 0.34 ? 1 : rng.next() < 0.6 ? 2 : 3;
      const linked = count === 2 && rng.next() < 0.5;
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
      const aim = (linked ? 0.78 : 0.9) * Math.PI * limit.x * limit.y / (1.5 * SQRT3);
      const necks = linked ? [pieces[0], pieces[1]] : null;
      let grown = 1;
      for (let pass = 0; pass < 4; pass++) {
        land.fill(0);
        arm.fill(0);
        for (const piece of pieces) lobe(halfW + piece.x * grown, halfH + piece.y * grown, piece.a * grown, piece.b * grown, piece.twist, fill);
        if (necks) neck([halfW + necks[0].x * grown, halfH + necks[0].y * grown], [halfW + necks[1].x * grown, halfH + necks[1].y * grown], 1 + rng.next() * 0.7);
        const covered = land.reduce((total, value) => total + value, 0);
        if (covered >= aim || grown >= 1.4) break;
        grown = Math.min(grown * 1.35, grown * Math.sqrt(aim / covered));
      }

      // Arms reaching out from the shore: spits, peninsulas and sandbars. The
      // first is always a long, thin one, so that every island has an appendix.
      // An arm that is stopped at once is no more than a nub, and is undone.
      for (let i = 0, n = 2 + rng.int(4); i < n; i++) {
        const coast = shore();
        if (!coast.length) break;
        const from = rng.pick(coast);
        const cell = rng.pick(neighboursOf(from).filter((c) => !land[c]));
        const heading = Math.atan2(at(cell)[1] - at(from)[1], at(cell)[0] - at(from)[0]) + (rng.next() - 0.5) * 0.6;    // on out to sea
        if (!inReach(at(cell))) continue;
        const added = [];
        const spit = (c) => { widen(c); added.push(c); };
        spit(cell);
        walk(cell, heading, i ? 3 + rng.int(7) : 5 + rng.int(6), i ? [1, 1, 2, 2, 3][rng.int(5)] : 1 + rng.int(2), (c) => !land[c], spit, 2);
        if (added.length < 2) for (const c of added) {
          land[c] = 0;
          arm[c] = 0;
        }
      }

      // Lakes in the middle of the land, with a rim of land left around each.
      const depth = depths();
      for (let i = 0, n = rng.next() < 0.3 ? 0 : 1 + rng.int(3); i < n; i++) {
        const radius = Math.min(limit.y * 0.42, rng.next() < 0.25 ? 3.4 + rng.next() * 1.6 : 1.9 + rng.next() * 1.4);
        const need = Math.ceil((radius + 1.9) / SQRT3) + 1;
        const deep = [];
        for (let cell = 0; cell < size; cell++) if (land[cell] && depth[cell] >= need) deep.push(cell);
        if (!deep.length) continue;
        const [x, y] = at(rng.pick(deep));
        lobe(x, y, radius, radius * (0.85 + rng.next() * 0.3), roll(), clear);
      }

      // Bites out of the shore, some deep enough to curl the island around them.
      for (let i = 0, n = rng.next() < 0.3 ? 0 : 1 + rng.int(2); i < n; i++) {
        const coast = shore();
        if (!coast.length) break;
        const [x, y] = at(rng.pick(neighboursOf(rng.pick(coast)).filter((c) => !land[c])));
        const radius = rng.next() < 0.25 ? 3.2 + rng.next() * 2 : 1.6 + rng.next() * 1.6;
        lobe(x, y, radius, radius * (0.9 + rng.next() * 0.2), roll(), clear);
      }

      // Inlets: narrow arms of sea running in from the shore.
      for (let i = 0, n = rng.next() < 0.4 ? 0 : 1 + (rng.next() < 0.35 ? 1 : 0); i < n; i++) {
        const coast = shore().filter((cell) => !arm[cell]);
        if (!coast.length) break;
        const mouth = rng.pick(coast);
        const outside = rng.pick(neighboursOf(mouth).filter((c) => !land[c]));
        const heading = Math.atan2(at(mouth)[1] - at(outside)[1], at(mouth)[0] - at(outside)[0]);
        let run = 0;                                // how far the land runs in that direction
        for (let cell = mouth; cell >= 0 && land[cell] && !arm[cell]; cell = nbr[cell * 6 + toward(heading)]) run++;
        if (run < 4) continue;
        clear(mouth);
        walk(mouth, heading, Math.floor(run * (0.35 + rng.next() * 0.3)), rng.next() < 0.5 ? 1 : 2, (c) => land[c] && !arm[c], clear, 1);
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

  /**
   * The fewest cells a territory may have when `cells` of land are cut into
   * `wanted` territories: the usual minimum or, on a crowded island, less.
   */
  function leastCells(cells, wanted) {
    return Math.max(3, Math.min(MIN_TERRITORY, Math.floor((cells / wanted) * 0.6)));
  }

  /**
   * Builds a random island of irregular territories on a hex grid, cut into
   * exactly `options.territories` of them.
   * Returns cell geometry plus `territories`: { id, cells, centre, neighbours }.
   */
  function generateMap(rng, options) {
    const o = options || {};
    const cols = o.cols || MAP_COLS;
    const rows = o.rows || MAP_ROWS;
    const wanted = Math.max(1, Math.floor(o.territories) || MAP_TERRITORIES);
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

    // The island.
    const land = shapeIsland(rng, {
      size, xy, nbr, neighboursOf,
      halfW: SQRT3 * (cols - 0.5) / 2,
      halfH: 1.5 * (rows - 1) / 2,
    });
    const landCells = [];
    for (let i = 0; i < size; i++) if (land[i]) landCells.push(i);

    // Cut the land into exactly `wanted` territories. First regions grow from
    // random seeds, preferring cells that touch the young territory twice so
    // shapes stay compact. None may be smaller than `fewest`: the usual
    // minimum or, on a crowded island, as much as the land allows.
    const cellOwner = new Int16Array(size).fill(-1);
    const fewest = leastCells(landCells.length, wanted);
    const average = landCells.length / wanted;
    const touches = (cell, owner) => neighboursOf(cell).filter((n) => land[n] && cellOwner[n] === owner).length;
    let id = 0;
    for (const seed of rng.shuffle(landCells)) {
      if (cellOwner[seed] !== -1) continue;
      const target = Math.max(fewest, Math.round(average * (0.75 + rng.next() * 0.5)));
      const cells = [seed];
      cellOwner[seed] = id;
      const frontier = new Set();
      const offer = (cell) => {
        for (const n of neighboursOf(cell)) if (land[n] && cellOwner[n] === -1) frontier.add(n);
      };
      offer(seed);
      while (cells.length < target && frontier.size) {
        let pool = [];
        for (const cell of frontier) if (touches(cell, id) >= 2) pool.push(cell);
        if (!pool.length) pool = Array.from(frontier);
        const cell = rng.pick(pool);
        frontier.delete(cell);
        cellOwner[cell] = id;
        cells.push(cell);
        offer(cell);
      }
      id++;
    }

    // Smooth single-cell spurs over to whichever territory they mostly touch.
    for (let pass = 0; pass < 2; pass++) {
      const before = cellOwner.slice();
      for (const cell of landCells) {
        const id = before[cell];
        let same = 0;
        const tally = new Map();
        for (const n of neighboursOf(cell)) {
          if (!land[n]) continue;
          if (before[n] === id) same++;
          else tally.set(before[n], (tally.get(before[n]) || 0) + 1);
        }
        let bestId = -1;
        let bestCount = 0;
        for (const [other, count] of tally) if (count > bestCount) {
          bestId = other;
          bestCount = count;
        }
        if (same <= 1 && bestCount >= 3) cellOwner[cell] = bestId;
      }
    }

    // Orphaned parts and undersized territories go to the neighbour they share
    // the longest border with.
    const regionsOf = () => {
      const groups = new Map();
      for (const cell of landCells) {
        const owner = cellOwner[cell];
        if (!groups.has(owner)) groups.set(owner, []);
        groups.get(owner).push(cell);
      }
      return groups;
    };
    const rehome = (cells, prefer) => {
      const self = cellOwner[cells[0]];
      const tally = new Map();
      for (const cell of cells) {
        for (const n of neighboursOf(cell)) {
          if (land[n] && cellOwner[n] !== self) {
            const other = cellOwner[n];
            tally.set(other, (tally.get(other) || 0) + 1);
          }
        }
      }
      let target = -1;
      let best = -Infinity;
      for (const [other, border] of tally) {
        const score = prefer ? prefer(other, border) : border;
        if (score > best) {
          target = other;
          best = score;
        }
      }
      if (target < 0) return false;
      for (const cell of cells) cellOwner[cell] = target;
      return true;
    };
    for (let guard = 0; guard < 200; guard++) {
      let changed = false;
      for (const cells of regionsOf().values()) {
        const inside = new Set(cells);
        const parts = connectedParts(cells, (cell) => neighboursOf(cell).filter((n) => inside.has(n)));
        if (parts.length > 1) {
          for (const part of parts.slice(1)) rehome(part);
          changed = true;
        } else if (cells.length < fewest && rehome(cells)) {
          changed = true;
        }
      }
      if (!changed) break;
    }

    // Then the count is made exact. Where there are too many territories, the
    // smallest joins its smallest neighbour; where there are too few, the
    // largest with room for two is cut in two.
    const apart = (a, b) => Math.hypot(xy[a * 2] - xy[b * 2], xy[a * 2 + 1] - xy[b * 2 + 1]);
    const inOnePiece = (cells) => {
      const inside = new Set(cells);
      return connectedParts(cells, (cell) => neighboursOf(cell).filter((n) => inside.has(n))).length === 1;
    };
    /** `size` cells cut off a territory from `start` outwards, each the one that touches the cut most. */
    const carve = (cells, start, size) => {
      const inside = new Set(cells);
      const chunk = new Set([start]);
      const frontier = new Set();
      const offer = (cell) => {
        for (const n of neighboursOf(cell)) if (inside.has(n) && !chunk.has(n)) frontier.add(n);
      };
      offer(start);
      while (chunk.size < size && frontier.size) {
        let best = 0;
        for (const cell of frontier) best = Math.max(best, neighboursOf(cell).filter((n) => chunk.has(n)).length);
        const pool = [];
        for (const cell of frontier) if (neighboursOf(cell).filter((n) => chunk.has(n)).length === best) pool.push(cell);
        const cell = rng.pick(pool);
        frontier.delete(cell);
        chunk.add(cell);
        offer(cell);
      }
      return chunk;
    };
    const cutInTwo = (groups) => {
      for (const cells of groups.slice().sort((a, b) => b.length - a.length)) {
        if (cells.length < 2 * fewest) break;
        const size = Math.min(cells.length - fewest, Math.max(fewest, Math.floor(cells.length / 2)));
        for (let tries = 0; tries < 12; tries++) {
          const far = rng.pick(cells);                       // the new territory starts as far from this cell as it can
          const start = cells.reduce((furthest, cell) => (apart(cell, far) > apart(furthest, far) ? cell : furthest));
          const chunk = carve(cells, start, size);
          const rest = cells.filter((cell) => !chunk.has(cell));
          if (inOnePiece(rest)) {
            for (const cell of chunk) cellOwner[cell] = spare;   // any unused number: all are renumbered below
            spare++;
            return true;
          }
        }
      }
      return false;
    };
    let spare = size;
    for (let guard = 0; guard < 200; guard++) {
      const groups = Array.from(regionsOf().values());
      if (groups.length === wanted) break;
      if (groups.length > wanted) {
        const sizes = new Map(groups.map((cells) => [cellOwner[cells[0]], cells.length]));
        const smallest = groups.reduce((least, cells) => (cells.length < least.length ? cells : least));
        if (!rehome(smallest, (other, border) => border - sizes.get(other) * 1000)) break;
      } else if (!cutInTwo(groups)) {
        break;
      }
    }

    // Number the surviving territories and work out what borders what.
    const groups = new Map();
    for (const cell of landCells) {
      const id = cellOwner[cell];
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(cell);
    }
    const territories = Array.from(groups.values())
      .sort((a, b) => a[0] - b[0])
      .map((cells, id) => {
        for (const cell of cells) cellOwner[cell] = id;
        return { id, cells, centre: cells[0], neighbours: [] };
      });
    const borders = territories.map(() => new Set());
    for (const cell of landCells) {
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

    return { cols, rows, size, xy, nbr, land, cellOwner, territories };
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

      // Territories are dealt round-robin. At the top of the scale every one of
      // them starts with a full stack; otherwise each starts with a single die
      // and rounds of reinforcements follow, one die per territory a player
      // holds, set down at random on a territory of theirs with room.
      const opening = within(o.start, START_MIN, START_MAX, START_DEFAULT);
      const rounds = openingRounds(opening, this.maxDice);
      this.rng.shuffle(range(this.territories.length)).forEach((t, i) => {
        this.owner[t] = i % count;
        this.dice[t] = opening === START_MAX ? this.maxDice : 1;
      });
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
    STACK_MIN, STACK_MAX, STACK_DEFAULT, START_MIN, START_MAX, START_DEFAULT, STOCK_MAX, MIN_PLAYERS, MAX_PLAYERS, MIN_TERRITORY,
    MAP_COLS, MAP_ROWS, MAP_TERRITORIES, MAP_MIN_TERRITORIES, MAP_MAX_TERRITORIES, SQRT3, DIRS, CORNERS, ISLAND_REACH,
    RNG, Game, generateMap, leastCells, openingRounds, winProbability, connectedParts, within,
  };
});
