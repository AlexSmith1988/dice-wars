/* Dice Wars — rules and map generation. Pure logic: no DOM, no rendering. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DW = Object.assign(root.DW || {}, factory());
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX_DICE = 8;         // dice a territory can hold
  const STOCK_MAX = 64;       // reinforcements a player can bank
  const MIN_PLAYERS = 2;
  const MAX_PLAYERS = 8;
  const MIN_TERRITORY = 6;    // smaller regions are merged into a neighbour
  const MAP_COLS = 28;
  const MAP_ROWS = 20;
  const MAP_TERRITORIES = 27;
  const SQRT3 = Math.sqrt(3);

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
   * Builds a random island of irregular territories on a hex grid.
   * Returns cell geometry plus `territories`: { id, cells, centre, neighbours }.
   */
  function generateMap(rng, options) {
    const o = options || {};
    const cols = o.cols || MAP_COLS;
    const rows = o.rows || MAP_ROWS;
    const wanted = o.territories || MAP_TERRITORIES;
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

    // The island: a blob whose radius wobbles with the angle.
    let land = new Uint8Array(size);
    const phase = [rng.next() * 2 * Math.PI, rng.next() * 2 * Math.PI, rng.next() * 2 * Math.PI];
    const halfW = SQRT3 * (cols - 0.5) / 2;
    const halfH = 1.5 * (rows - 1) / 2;
    for (let i = 0; i < size; i++) {
      const u = (xy[i * 2] - halfW) / halfW;
      const v = (xy[i * 2 + 1] - halfH) / halfH;
      const theta = Math.atan2(v, u);
      const shore = 0.88 + 0.06 * Math.sin(2 * theta + phase[0])
        + 0.05 * Math.sin(3 * theta + phase[1]) + 0.04 * Math.sin(5 * theta + phase[2]);
      land[i] = Math.hypot(u, v) < shore + (rng.next() - 0.5) * 0.03 ? 1 : 0;
    }

    // Trim stray cells, then keep only the largest landmass.
    for (let pass = 0; pass < 2; pass++) {
      const next = land.slice();
      for (let i = 0; i < size; i++) {
        if (land[i] && neighboursOf(i).filter((n) => land[n]).length <= 1) next[i] = 0;
      }
      land = next;
    }
    const reached = new Uint8Array(size);
    let mainland = [];
    for (let i = 0; i < size; i++) {
      if (!land[i] || reached[i]) continue;
      const body = [i];
      reached[i] = 1;
      for (let q = 0; q < body.length; q++) {
        for (const n of neighboursOf(body[q])) if (land[n] && !reached[n]) {
          reached[n] = 1;
          body.push(n);
        }
      }
      if (body.length > mainland.length) mainland = body;
    }
    land.fill(0);
    const landCells = mainland.slice().sort((a, b) => a - b);
    for (const i of landCells) land[i] = 1;

    // Grow territories from random seeds, preferring cells that touch the
    // young territory twice so shapes stay compact.
    const cellOwner = new Int16Array(size).fill(-1);
    const regions = [];
    const average = landCells.length / wanted;
    const touches = (cell, id) => neighboursOf(cell).filter((n) => land[n] && cellOwner[n] === id).length;
    for (const seed of rng.shuffle(landCells)) {
      if (cellOwner[seed] !== -1) continue;
      const id = regions.length;
      const target = Math.max(4, Math.round(average * (0.75 + rng.next() * 0.5)));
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
      regions.push(cells);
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

    // Hand orphaned parts and undersized territories to the neighbour they
    // share the longest border with.
    const rehome = (cells) => {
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
      let best = 0;
      for (const [other, count] of tally) if (count > best) {
        target = other;
        best = count;
      }
      if (target < 0) return false;
      for (const cell of cells) cellOwner[cell] = target;
      return true;
    };
    for (let guard = 0; guard < 200; guard++) {
      const groups = new Map();
      for (const cell of landCells) {
        const id = cellOwner[cell];
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(cell);
      }
      let changed = false;
      for (const cells of groups.values()) {
        const inside = new Set(cells);
        const parts = connectedParts(cells, (cell) => neighboursOf(cell).filter((n) => inside.has(n)));
        if (parts.length > 1) {
          for (const part of parts.slice(1)) rehome(part);
          changed = true;
        } else if (cells.length < MIN_TERRITORY && rehome(cells)) {
          changed = true;
        }
      }
      if (!changed) break;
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
  for (let n = 1; n <= MAX_DICE; n++) {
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

  class Game {
    constructor(map, options) {
      const o = options || {};
      const count = Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, o.players || 7));
      this.map = map;
      this.territories = map.territories;
      this.rng = o.rng || new RNG();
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

      // Territories are dealt round-robin, then everyone gets two more rounds
      // of dice so each territory starts with about three.
      this.rng.shuffle(range(this.territories.length)).forEach((t, i) => {
        this.owner[t] = i % count;
        this.dice[t] = 1;
      });
      for (let round = 0; round < 2; round++) {
        for (const player of this.players) {
          const mine = this.territoriesOf(player.id);
          for (let k = 0; k < mine.length; k++) {
            const room = this.territoriesOf(player.id).filter((t) => this.dice[t] < MAX_DICE);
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

    /** Moves one banked die onto a random territory that still has room. */
    placeDie() {
      const p = this.players[this.current];
      if (p.stock <= 0) return -1;
      const room = this.territoriesOf(this.current).filter((t) => this.dice[t] < MAX_DICE);
      if (!room.length) return -1;
      const t = this.rng.pick(room);
      this.dice[t] += 1;
      p.stock -= 1;
      p.dice += 1;
      return t;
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
  }

  return {
    MAX_DICE, STOCK_MAX, MIN_PLAYERS, MAX_PLAYERS, MIN_TERRITORY,
    MAP_COLS, MAP_ROWS, MAP_TERRITORIES, SQRT3, DIRS, CORNERS,
    RNG, Game, generateMap, winProbability, connectedParts,
  };
});
