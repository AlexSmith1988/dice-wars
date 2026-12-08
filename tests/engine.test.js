'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const DW = require('../js/engine.js');

const neighbouringCells = (map, cell) => {
  const out = [];
  for (let k = 0; k < 6; k++) {
    const n = map.nbr[cell * 6 + k];
    if (n >= 0) out.push(n);
  }
  return out;
};

/** How many cells a territory lies across, and how many rows it lies down. */
function roomOf(map, territory) {
  let west = Infinity;
  let east = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const cell of territory.cells) {
    const col = cell % map.cols;
    const row = Math.floor(cell / map.cols);
    west = Math.min(west, col);
    east = Math.max(east, col);
    top = Math.min(top, row);
    bottom = Math.max(bottom, row);
  }
  return [east - west + 1, bottom - top + 1];
}

/** Asserts everything that must hold for any generated map. */
function checkMap(map) {
  const { territories } = map;
  const claimed = new Uint8Array(map.size);
  territories.forEach((territory, id) => {
    assert.equal(territory.id, id, 'territories are numbered from the first');
    const inside = new Set(territory.cells);
    assert.equal(territory.cells.length, DW.TERRITORY_CELLS, `territory ${id} is of ${DW.TERRITORY_CELLS} cells`);
    for (const cell of territory.cells) {
      assert.ok(map.land[cell] === 1, `cell ${cell} is not land`);
      assert.ok(map.cellOwner[cell] === territory.id, `cell ${cell} is not mapped to its territory`);
      assert.ok(claimed[cell] === 0, `cell ${cell} belongs to two territories`);
      claimed[cell] = 1;
    }
    const room = roomOf(map, territory);
    assert.ok(room[0] <= DW.TERRITORY_ACROSS && room[1] <= DW.TERRITORY_ACROSS, `territory ${id} lies within ${DW.TERRITORY_ACROSS} cells either way: ${room.join(' by ')}`);
    const parts = DW.connectedParts(territory.cells, (cell) => neighbouringCells(map, cell).filter((n) => inside.has(n)));
    assert.ok(parts.length === 1, 'territory is in one piece');
    assert.ok(inside.has(territory.centre), 'dice sit inside the territory');
    if (territories.length > 1) assert.ok(territory.neighbours.length > 0, 'territory borders something');
    assert.deepEqual(territory.neighbours, [...new Set(territory.neighbours)].sort((a, b) => a - b), 'neighbours are sorted and unique');
    for (const other of territory.neighbours) {
      assert.ok(other !== territory.id, 'territory does not border itself');
      assert.ok(territories[other].neighbours.includes(territory.id), 'borders go both ways');
      const shares = territory.cells.some((cell) => neighbouringCells(map, cell).some((n) => map.cellOwner[n] === other));
      assert.ok(shares, 'listed neighbours really share a border');
    }
  });
  const firsts = territories.map((territory) => Math.min(...territory.cells));
  assert.deepEqual(firsts, firsts.slice().sort((a, b) => a - b), 'numbered from the top-left corner of the island');
  for (let cell = 0; cell < map.size; cell++) {
    assert.ok(Boolean(claimed[cell]) === Boolean(map.land[cell]), `land cell ${cell} is fully parcelled out`);
  }
  if (territories.length > 1) {
    const island = DW.connectedParts(territories.map((t) => t.id), (id) => territories[id].neighbours);
    assert.ok(island.length === 1, 'every territory can reach every other');
  }
  // The grid hugs the island, with nothing but sea along every edge of it.
  for (let col = 0; col < map.cols; col++) assert.ok(!map.land[col] && !map.land[map.size - map.cols + col], 'sea above and below the island');
  for (let row = 0; row < map.rows; row++) assert.ok(!map.land[row * map.cols] && !map.land[row * map.cols + map.cols - 1], 'sea on either side of the island');
}

/** The lakes of a map, largest first: stretches of sea that the ocean round the grid cannot reach. */
function lakes(map) {
  const sea = new Set();
  const queue = [];
  for (let cell = 0; cell < map.size; cell++) {
    const edge = cell < map.cols || cell >= map.size - map.cols || cell % map.cols === 0 || cell % map.cols === map.cols - 1;
    if (edge && !map.land[cell]) {
      sea.add(cell);
      queue.push(cell);
    }
  }
  for (let q = 0; q < queue.length; q++) {
    for (const n of neighbouringCells(map, queue[q])) if (!map.land[n] && !sea.has(n)) {
      sea.add(n);
      queue.push(n);
    }
  }
  const out = [];
  for (let cell = 0; cell < map.size; cell++) {
    if (map.land[cell] || sea.has(cell)) continue;
    const lake = [cell];
    sea.add(cell);
    for (let q = 0; q < lake.length; q++) {
      for (const n of neighbouringCells(map, lake[q])) if (!map.land[n] && !sea.has(n)) {
        sea.add(n);
        lake.push(n);
      }
    }
    out.push(lake.length);
  }
  return out.sort((a, b) => b - a);
}

/** Land cells with at most `most` land neighbours: the thin parts of an island. */
function thinCells(map, most) {
  let thin = 0;
  for (let cell = 0; cell < map.size; cell++) {
    if (map.land[cell] && neighbouringCells(map, cell).filter((n) => map.land[n]).length <= most) thin++;
  }
  return thin;
}

const maps = (count, options) => Array.from({ length: count }, (_, seed) => DW.generateMap(new DW.RNG(seed + 1), options));
const average = (numbers) => numbers.reduce((a, b) => a + b, 0) / numbers.length;

/** Five territories in a row, 0-1-2-3-4, for hand-built positions, on a game dealt with whatever `options` are given. */
function lineGame(options = {}) {
  const territories = [0, 1, 2, 3, 4].map((id) => ({
    id, cells: [id], centre: id,
    neighbours: [id - 1, id + 1].filter((n) => n >= 0 && n < 5),
  }));
  return new DW.Game({ territories }, Object.assign({ players: 2, rng: new DW.RNG(11), human: 0 }, options));
}

/** Overwrites the position: `owner[t]` holds territory t with `dice[t]` dice. */
function arrange(game, owner, dice) {
  owner.forEach((player, t) => {
    game.owner[t] = player;
    game.dice[t] = dice[t];
  });
  game.players.forEach((p) => game.refresh(p.id));
}

const playAs = (game, player) => {
  game.turn = game.order.indexOf(player);
};

test('generated maps are well-formed', () => {
  for (const map of maps(150)) checkMap(map);
});

test('every territory is of sixteen cells within six of them across, on every terrain and whatever the number of them', () => {
  // From the smallest island that can be chosen to the largest, in steps.
  for (const terrain of [1, 2, 3]) {
    for (let wanted = DW.MAP_MIN_TERRITORIES; wanted <= DW.MAP_MAX_TERRITORIES; wanted += 3) {
      for (const map of maps(30, { territories: wanted, terrain })) {
        assert.equal(map.territories.length, wanted, `${wanted} territories asked for at terrain ${terrain}`);
        checkMap(map);
        assert.equal(map.land.reduce((total, value) => total + value, 0), DW.TERRITORY_CELLS * wanted, 'the island is made of its territories, to the cell');
      }
    }
  }
  for (const wanted of [DW.MAP_MIN_TERRITORIES, DW.MAP_TERRITORIES, DW.MAP_MAX_TERRITORIES]) {
    assert.equal(DW.generateMap(new DW.RNG(1), { territories: wanted }).territories.length, wanted);
  }
  assert.equal(DW.generateMap(new DW.RNG(2)).territories.length, DW.MAP_TERRITORIES, 'the usual number by default');
});

test('an island grows with the number of its territories, and a territory takes the same room on every island', () => {
  const sizes = (terrain, wanted) => {
    const sample = maps(40, { territories: wanted, terrain });
    const rooms = sample.flatMap((map) => map.territories.map((territory) => Math.max(...roomOf(map, territory))));
    return { room: average(rooms), grid: average(sample.map((map) => map.cols * map.rows)) };
  };
  for (const terrain of [1, 2, 3]) {
    const few = sizes(terrain, DW.MAP_MIN_TERRITORIES);
    const usual = sizes(terrain, DW.MAP_TERRITORIES);
    const many = sizes(terrain, DW.MAP_MAX_TERRITORIES);
    assert.ok(usual.grid > few.grid * 1.8 && many.grid > usual.grid * 3, `terrain ${terrain}: the island grows with the number of territories, ${few.grid.toFixed(0)}, ${usual.grid.toFixed(0)} and ${many.grid.toFixed(0)} cells of grid`);
    assert.ok(Math.abs(few.room - usual.room) < 0.1 && Math.abs(many.room - usual.room) < 0.1, `terrain ${terrain}: a territory is as wide on a small island as on a large one, ${few.room.toFixed(2)}, ${usual.room.toFixed(2)} and ${many.room.toFixed(2)} cells`);
  }
});

test('a seed reproduces the same map', () => {
  const first = DW.generateMap(new DW.RNG(42));
  const again = DW.generateMap(new DW.RNG(42));
  assert.deepEqual(Array.from(first.cellOwner), Array.from(again.cellOwner));
  assert.deepEqual(first.territories, again.territories);
  assert.notDeepEqual(Array.from(first.cellOwner), Array.from(DW.generateMap(new DW.RNG(43)).cellOwner));
});

test('maps generate on a grid of tiles of its own', () => {
  for (const seed of [3, 5, 6, 7, 8]) checkMap(DW.generateMap(new DW.RNG(seed), { cols: 5, rows: 4, territories: 10 }));
  for (const seed of [4, 9, 10, 11, 12]) checkMap(DW.generateMap(new DW.RNG(seed), { cols: 9, rows: 7, territories: 27 }));
  assert.equal(DW.generateMap(new DW.RNG(3), { cols: 9, rows: 7, territories: 27 }).territories.length, 27, 'with room for as many as asked for');
  // A grid with not the room for so many holds as many as it can, every one whole.
  for (const terrain of [1, 2, 3]) {
    for (const seed of [5, 6, 7]) {
      const map = DW.generateMap(new DW.RNG(seed), { cols: 2, rows: 2, territories: 20, terrain });
      assert.ok(map.territories.length >= 1 && map.territories.length <= 4, `${map.territories.length} territories on a grid of four tiles`);
      checkMap(map);
    }
  }
});

test('islands take many shapes: lakes, bays and peninsulas', () => {
  const sample = maps(300);
  const waters = sample.map((map) => lakes(map));
  const share = (test) => waters.filter(test).length / sample.length;
  assert.ok(share((own) => own.length > 0) > 0.25, 'many an island has a lake');
  assert.ok(share((own) => own.length === 0) > 0.25, 'and many have none');
  assert.ok(share((own) => own[0] >= 2 * DW.TERRITORY_CELLS) > 0.02, 'and some a lake two territories could float on');
  assert.equal(new Set(sample.map((map) => Array.from(map.cellOwner).join(','))).size, sample.length, 'no two islands are the same');
  // Nothing sticks out by one edge: every cell of land has at least two cells of land beside it.
  for (const map of sample) assert.equal(thinCells(map, 1), 0, 'no land a single cell wide');
});

test('whatever its shape, an island of a size takes about the same room', () => {
  const widths = [];
  const heights = [];
  for (const map of maps(300)) {
    let east = 0;
    let south = 0;
    for (let cell = 0; cell < map.size; cell++) {
      if (!map.land[cell]) continue;
      east = Math.max(east, cell % map.cols);
      south = Math.max(south, Math.floor(cell / map.cols));
    }
    widths.push(east + 1);
    heights.push(south + 1);
  }
  assert.ok(Math.min(...widths) > average(widths) * 0.65 && Math.max(...widths) < average(widths) * 1.35, `an island is ${Math.min(...widths)} to ${Math.max(...widths)} cells across, ${average(widths).toFixed(1)} on average`);
  assert.ok(Math.min(...heights) > average(heights) * 0.65 && Math.max(...heights) < average(heights) * 1.35, `and ${Math.min(...heights)} to ${Math.max(...heights)} rows down, ${average(heights).toFixed(1)} on average`);
});

// ---- terrain ----

/** What an island is made of: its area; the share of it on the coast, with water for a neighbour; the share of it one or two cells thin; and how many territories a territory borders. */
function shape(map) {
  let land = 0, coast = 0, thin = 0;
  for (let cell = 0; cell < map.size; cell++) {
    if (!map.land[cell]) continue;
    land++;
    const around = neighbouringCells(map, cell).filter((n) => map.land[n]).length;
    if (around < 6) coast++;
    if (around <= 2) thin++;
  }
  return { land, coast: coast / land, thin: thin / land, borders: average(map.territories.map((territory) => territory.neighbours.length)) };
}

/** Of a map's territories, the share with at most `most` neighbours. */
const borderedBy = (map, most) => map.territories.filter((territory) => territory.neighbours.length <= most).length / map.territories.length;

test('terrain runs on a scale from 1 to 3, and is 2 unless chosen', () => {
  assert.deepEqual([DW.TERRAIN_MIN, DW.TERRAIN_DEFAULT, DW.TERRAIN_MAX], [1, 2, 3]);
  const at = (terrain) => DW.generateMap(new DW.RNG(77), { terrain });
  const same = (a, b) => {
    assert.deepEqual(a.territories, b.territories);
    assert.deepEqual(Array.from(a.cellOwner), Array.from(b.cellOwner));
  };
  same(at(undefined), at(2));
  same(at('2'), at(2));
  same(at(0), at(1));
  same(at(9), at(3));
  same(at('nonsense'), at(2));
  assert.notDeepEqual(Array.from(at(1).cellOwner), Array.from(at(2).cellOwner), 'and a level is a shape of its own');
});

test('an island of any terrain is well-formed, whatever its size', () => {
  for (const terrain of [1, 2, 3]) {
    for (const wanted of [DW.MAP_MIN_TERRITORIES, DW.MAP_TERRITORIES, DW.MAP_MAX_TERRITORIES]) {
      for (const map of maps(30, { territories: wanted, terrain })) {
        assert.equal(map.territories.length, wanted, `${wanted} territories asked for at terrain ${terrain}`);
        checkMap(map);
      }
    }
    for (const grid of [{ cols: 5, rows: 4, territories: 10 }, { cols: 9, rows: 7, territories: 27 }]) {
      for (const seed of [5, 6, 7, 8]) {
        const map = DW.generateMap(new DW.RNG(seed), Object.assign({ terrain }, grid));
        assert.equal(map.territories.length, grid.territories);
        checkMap(map);
      }
    }
  }
});

test('the land is far more broken up at every step up the terrain scale: a solid mass, ragged ground, a maze', () => {
  const levels = [1, 2, 3];
  const islands = levels.map((terrain) => maps(120, { terrain }));
  const made = islands.map((level) => level.map(shape));
  const mean = (read) => made.map((level) => average(level.map(read)));
  const lakesOf = islands.map((level) => level.map((map) => lakes(map).length));
  const withLake = lakesOf.map((level) => level.filter((count) => count > 0).length / level.length);
  const [blob, ragged, maze] = made;
  // One solid mass at 1: never a lake, and little of the land by the water.
  assert.ok(lakesOf[0].every((count) => count === 0), 'no enclosed water at 1');
  assert.ok(average(blob.map((s) => s.coast)) < 0.25, 'a plain coast at 1');
  assert.ok(Math.max(...blob.map((s) => s.coast)) < 0.28, 'on every island');
  // Every step takes a deal more of the land to the water, and leaves a territory with fewer neighbours.
  const coasts = mean((s) => s.coast);
  const borders = mean((s) => s.borders);
  assert.ok(coasts[1] > coasts[0] + 0.05, `coast: ${coasts.map((c) => c.toFixed(3)).join(' < ')}`);
  assert.ok(coasts[2] > coasts[1] + 0.2, `coast: ${coasts.map((c) => c.toFixed(3)).join(' < ')}`);
  assert.ok(borders[1] < borders[0] - 0.25, `neighbours a territory has: ${borders.map((c) => c.toFixed(2)).join(' > ')}`);
  assert.ok(borders[2] < borders[1] - 1, `neighbours a territory has: ${borders.map((c) => c.toFixed(2)).join(' > ')}`);
  // Ragged ground at 2: chambers and corridors, with water shut in on many an island.
  assert.ok(withLake[1] > 0.2, `islands with a lake: ${withLake.map((share) => share.toFixed(2)).join(', ')}`);
  // A maze at 3: mostly coast, and water on nearly every island.
  assert.ok(average(maze.map((s) => s.coast)) > 0.55, 'mostly coast at 3');
  assert.ok(withLake[2] > 0.9, `islands with a lake: ${withLake.map((share) => share.toFixed(2)).join(', ')}`);
});

test('a maze is corridors one territory wide between walls of water, with dead ends and rings', () => {
  const ringsOf = (map) => map.territories.reduce((total, territory) => total + territory.neighbours.length, 0) / 2 - map.territories.length + 1;
  const islands = maps(120, { terrain: 3 });
  // A crossing of corridors has three ways out, a stretch two: no territory has more neighbours, so no wall is breached.
  for (const map of islands) assert.ok(map.territories.every((territory) => territory.neighbours.length <= 3), 'every territory has three neighbours at most');
  // At every size that can be chosen, the walls hold: on a grid of tiles too tight for the maze to be grown as intended,
  // it is carried on corridor by corridor rather than filled in.
  for (let wanted = DW.MAP_MIN_TERRITORIES; wanted <= DW.MAP_MAX_TERRITORIES; wanted++) {
    for (const map of maps(6, { terrain: 3, territories: wanted })) {
      checkMap(map);
      assert.ok(map.territories.every((territory) => territory.neighbours.length <= 3), `${wanted} territories: every territory has three neighbours at most`);
    }
  }
  const few = islands.map((map) => borderedBy(map, 2));
  const dead = islands.map((map) => borderedBy(map, 1));
  const rings = islands.map(ringsOf);
  assert.ok(average(few) > 0.55, `most territories lie along a corridor, with two neighbours or fewer: ${average(few).toFixed(2)}`);
  assert.ok(average(dead) > 0.06 && average(dead) < 0.25, `a good share of them are dead ends, and no more: ${average(dead).toFixed(3)}`);
  assert.ok(rings.filter((count) => count > 0).length > islands.length * 0.85, `most islands have a ring: ${rings.filter((count) => count > 0).length} of ${islands.length}`);
  assert.ok(rings.filter((count) => count >= 3).length > islands.length * 0.6, `and many an island several: ${rings.filter((count) => count >= 3).length} of ${islands.length}`);
  // A small maze is mostly one winding way; a large one is a network.
  const small = maps(120, { terrain: 3, territories: DW.MAP_MIN_TERRITORIES });
  assert.ok(average(small.map((map) => borderedBy(map, 1))) > 0.08, 'dead ends galore on a small maze');
  const large = maps(30, { terrain: 3, territories: DW.MAP_MAX_TERRITORIES });
  assert.ok(Math.min(...large.map(ringsOf)) >= 5, `a large maze has rings: ${large.map(ringsOf).join(', ')}`);
});


test('win probabilities match brute force', () => {
  // exact totals for n dice, by enumeration
  const totals = [[1]];
  for (let n = 1; n <= DW.STACK_MAX; n++) {
    const next = new Array(6 * n + 1).fill(0);
    for (let s = 0; s < totals[n - 1].length; s++) {
      for (let face = 1; face <= 6; face++) next[s + face] += totals[n - 1][s] / 6;
    }
    totals.push(next);
  }
  for (let attack = 1; attack <= DW.STACK_MAX; attack++) {
    for (let defend = 1; defend <= DW.STACK_MAX; defend++) {
      let expected = 0;
      for (let a = attack; a <= 6 * attack; a++) {
        for (let d = defend; d <= Math.min(a - 1, 6 * defend); d++) expected += totals[attack][a] * totals[defend][d];
      }
      assert.ok(Math.abs(DW.winProbability(attack, defend) - expected) < 1e-12, `${attack} v ${defend}`);
    }
  }
  assert.ok(Math.abs(DW.winProbability(1, 1) - 15 / 36) < 1e-12, 'an even fight of one die each wins 15 times in 36');
  assert.ok(DW.winProbability(8, 1) > 0.999, 'eight dice barely ever lose to one');
});

test('the odds are worked out for the tallest stacks a game may allow', () => {
  const win = DW.winProbability;
  for (const tall of [DW.STACK_DEFAULT, 12, DW.STACK_MAX]) {
    // A stack one die taller is a two-to-one-on fight, level stacks lean to the defender, and a tall stack beats one die outright.
    assert.ok(win(tall, tall - 1) > 0.58 && win(tall, tall - 1) < 0.72, `${tall} against ${tall - 1}: ${win(tall, tall - 1)}`);
    assert.ok(win(tall, tall) < 0.5 && win(tall - 1, tall) < win(tall, tall), 'ties go to the defender');
    assert.ok(win(tall, 1) > 0.9999, `${tall} against 1: ${win(tall, 1)}`);
    assert.ok(win(1, tall) < 0.0001, `1 against ${tall}: ${win(1, tall)}`);
  }
});

test('a new game deals territories and dice fairly', () => {
  for (let players = DW.MIN_PLAYERS; players <= DW.MAX_PLAYERS; players++) {
    for (const map of maps(5)) {
      const game = new DW.Game(map, { players, rng: new DW.RNG(players) });
      const counts = game.players.map((p) => p.territories);
      assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, 'territories differ by at most one');
      for (const p of game.players) {
        assert.equal(p.dice, 3 * p.territories, 'three dice per territory on average');
        assert.equal(p.alive, true);
        assert.ok(p.income >= 1);
      }
      for (let t = 0; t < game.territories.length; t++) {
        assert.ok(game.owner[t] >= 0 && game.owner[t] < players);
        assert.ok(game.dice[t] >= 1 && game.dice[t] <= game.maxDice);
      }
      assert.deepEqual(game.order.slice().sort(), game.players.map((p) => p.id), 'turn order is a permutation');
      assert.equal(game.players[0].isHuman, true);
    }
  }
});

// ---- placement ----

/** For each player, how many territories they hold and in how many separate pieces these lie. */
function holdings(game) {
  return game.players.map((p) => {
    const mine = new Set(game.territoriesOf(p.id));
    const parts = DW.connectedParts(Array.from(mine), (t) => game.territories[t].neighbours.filter((n) => mine.has(n)));
    return { count: mine.size, pieces: parts.length };
  });
}

test('placement runs on a scale from 1 to 3, and is 3 unless chosen', () => {
  assert.deepEqual([DW.PLACEMENT_MIN, DW.PLACEMENT_DEFAULT, DW.PLACEMENT_MAX], [1, 3, 3]);
  const map = DW.generateMap(new DW.RNG(5));
  const dealt = (placement) => Array.from(new DW.Game(map, { players: 7, placement, rng: new DW.RNG(9) }).owner);
  assert.deepEqual(dealt(undefined), dealt(3));
  assert.deepEqual(dealt(0), dealt(1));
  assert.deepEqual(dealt(7), dealt(3));
  assert.deepEqual(dealt('2'), dealt(2));
  assert.notDeepEqual(dealt(1), dealt(3));
});

test('every territory is dealt, and the shares are even, at every placement, terrain and number of players', () => {
  for (const terrain of [1, 2, 3]) {
    for (const placement of [1, 2, 3]) {
      for (const wanted of [DW.MAP_MIN_TERRITORIES, DW.MAP_TERRITORIES, DW.MAP_MAX_TERRITORIES]) {
        for (const map of maps(2, { territories: wanted, terrain })) {
          for (let players = DW.MIN_PLAYERS; players <= DW.MAX_PLAYERS; players++) {
            const game = new DW.Game(map, { players, placement, rng: new DW.RNG(players * 10 + placement) });
            const notes = `terrain ${terrain}, placement ${placement}, ${wanted} territories, ${players} players`;
            // Every player's id stands on as many territories as they are counted with: none is left to nobody.
            assert.deepEqual(Array.from(game.owner).sort(), game.players.flatMap((p) => Array(p.territories).fill(p.id)), notes);
            const shares = holdings(game).map((own) => own.count);
            // On a maze with no even deal of one piece each, a share of three or more is kept whole, two territories short at most.
            const most = terrain === 3 && placement === 1 && Math.floor(wanted / players) >= 3 ? 2 : 1;
            assert.ok(Math.max(...shares) - Math.min(...shares) <= most, `${notes}: ${shares.join(',')} territories`);
          }
        }
      }
    }
  }
});

test('at placement 1 every player starts in one connected piece, but on a map that has no such deal even', () => {
  for (const terrain of [1, 2]) {
    for (const map of maps(6, { terrain })) {
      for (const players of [2, 4, 7, 8]) {
        const game = new DW.Game(map, { players, placement: 1, rng: new DW.RNG(players) });
        for (const { count, pieces } of holdings(game)) {
          assert.ok(count >= 1 && pieces === 1, `${players} players at terrain ${terrain}: ${count} territories in ${pieces} pieces`);
        }
      }
    }
  }
  // A maze is cut by walls of water: now and then no deal of one piece each comes out even, and every player then starts
  // in as few pieces as let it.
  for (const wanted of [DW.MAP_MIN_TERRITORIES, DW.MAP_TERRITORIES, DW.MAP_MAX_TERRITORIES]) {
    const deals = [];
    for (const map of maps(12, { terrain: 3, territories: wanted })) {
      for (const players of [2, 4, 7, 8]) deals.push({ players, own: holdings(new DW.Game(map, { players, placement: 1, rng: new DW.RNG(players) })) });
    }
    const whole = deals.filter((deal) => deal.own.every((own) => own.pieces === 1)).length;
    assert.ok(whole > deals.length * 0.85, `most deals on a maze of ${wanted} territories are of one piece each: ${whole} of ${deals.length}`);
    for (const { players, own } of deals) {
      const shares = own.map((piece) => piece.count);
      const notes = `${players} players on a maze of ${wanted} territories: ${shares.join(',')} territories in ${own.map((piece) => piece.pieces).join(',')} pieces`;
      assert.ok(own.every((piece) => piece.count >= 1), `every player has a territory: ${notes}`);
      // Even shares; or where a share is three or more to begin with, one piece each though two territories apart.
      assert.ok(Math.max(...shares) - Math.min(...shares) <= 1 || (Math.floor(wanted / players) >= 3 && own.every((piece) => piece.pieces === 1)), `even shares, or one piece each: ${notes}`);
    }
  }
});

test('at placement 2 every player starts in pieces apart, and at 3 no two of their territories touch', () => {
  // Two or three territories to a piece: on a usual island seven players get two pieces each, four players three, all apart.
  // With three players a pair of pieces now and then has to touch, or two pieces have to make do, with two a share being
  // half the map more often, least of all on a maze of corridors.
  for (const terrain of [1, 2, 3]) {
    for (const map of maps(6, { terrain })) {
      for (const [players, pieces, least] of terrain === 3 ? [[7, 2, 2], [4, 3, 3], [3, 4, 2], [2, 6, 2]] : [[7, 2, 2], [4, 3, 3], [3, 4, 2]]) {
        const game = new DW.Game(map, { players, placement: 2, rng: new DW.RNG(players + terrain) });
        for (const { count, pieces: lie } of holdings(game)) {
          assert.ok(least <= lie && lie <= pieces, `${players} players at terrain ${terrain}: ${count} territories in ${lie} pieces`);
          if (players >= 4) assert.equal(lie, pieces, `${players} players at terrain ${terrain}: ${count} territories in ${lie} pieces`);
        }
      }
      const scattered = new DW.Game(map, { players: 7, placement: 3, rng: new DW.RNG(3 + terrain) });
      for (const { count, pieces } of holdings(scattered)) assert.equal(pieces, count, 'scattered one by one');
    }
  }
});

test('a map is cut into as many connected pieces as asked for, as even as the shape allows', () => {
  const cut = (lists, parts) => {
    const groups = DW.splitEvenly(lists, parts, new DW.RNG(4));
    assert.equal(groups.length, parts, `${parts} pieces`);
    assert.deepEqual(groups.flat().sort((a, b) => a - b), lists.map((_, at) => at), 'every territory once');
    for (const group of groups) {
      assert.ok(group.length >= 1, 'a piece is not empty');
      assert.equal(DW.connectedParts(group, (cell) => lists[cell].filter((n) => group.includes(n))).length, 1, `in one piece: ${group}`);
    }
    return groups.map((group) => group.length).sort((a, b) => b - a);
  };
  const line = (n) => Array.from({ length: n }, (_, at) => [at - 1, at + 1].filter((other) => other >= 0 && other < n));
  const ring = (n) => Array.from({ length: n }, (_, at) => [(at + n - 1) % n, (at + 1) % n]);
  const grid = [];
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) grid.push([[row - 1, col], [row + 1, col], [row, col - 1], [row, col + 1]].filter(([r, c]) => r >= 0 && r < 4 && c >= 0 && c < 4).map(([r, c]) => r * 4 + c));
  }
  const comb = line(9).map((list, at) => list.concat(at % 2 === 1 ? [9 + (at - 1) / 2] : []));   // a spine with a tooth on every other cell
  for (const tooth of [1, 3, 5, 7]) comb.push([tooth]);
  const star = [[1, 2, 3, 4], [0], [0], [0], [0]];          // a hub with four leaves, each joined only to it
  assert.deepEqual(cut(line(7), 3), [3, 2, 2]);
  assert.deepEqual(cut(ring(6), 3), [2, 2, 2]);
  assert.deepEqual(cut(ring(9), 4), [3, 2, 2, 2]);
  assert.deepEqual(cut(grid, 2), [8, 8]);
  assert.deepEqual(cut(grid, 5), [4, 3, 3, 3, 3]);
  assert.deepEqual(cut(comb, 3), [5, 4, 4]);
  assert.deepEqual(cut(comb, 4), [4, 3, 3, 3]);
  // The leaves of a star lie together only through the hub: the rest is one piece round it, or leaves on their own.
  assert.deepEqual(cut(star, 2), [4, 1]);
  assert.deepEqual(cut(star, 3), [3, 1, 1]);
  // A maze: a way winding through the map, with dead ends off it, and another way round. The dead ends cannot all be
  // cut off whole, so the shares come within two.
  const winding = line(15);
  const off = (from, length) => {
    let at = from;
    for (let i = 0; i < length; i++) {
      const tooth = winding.length;
      winding.push([at]);
      winding[at].push(tooth);
      at = tooth;
    }
    return at;                                                  // the dead end
  };
  off(2, 1); off(6, 2); off(11, 2);
  assert.equal(winding.length, 20);
  assert.deepEqual(cut(winding, 2), [10, 10]);
  assert.deepEqual(cut(winding, 3), [7, 7, 6]);
  assert.deepEqual(cut(winding, 4), [6, 6, 4, 4]);
  const end = off(8, 4);
  winding[end].push(12); winding[12].push(end);                 // the dead end comes out on the far side: a ring
  assert.equal(winding.length, 24);
  assert.deepEqual(cut(winding, 3), [9, 8, 7]);
  assert.deepEqual(cut(winding, 5), [5, 5, 5, 5, 4]);
  // More pieces than territories: one each, as cut.
  assert.deepEqual(DW.splitEvenly(line(3), 5, new DW.RNG(4)), [[0], [1], [2]]);
});

test('the stack limit is the game\'s to choose, from 2 to 16, and 8 unless chosen', () => {
  const map = maps(1)[0];
  const limitOf = (options) => new DW.Game(map, Object.assign({ rng: new DW.RNG(1) }, options)).maxDice;
  assert.equal(limitOf({}), DW.STACK_DEFAULT);
  assert.equal(DW.STACK_DEFAULT, 8);
  assert.equal(limitOf({ maxDice: 2 }), DW.STACK_MIN);
  assert.equal(limitOf({ maxDice: 16 }), DW.STACK_MAX);
  assert.equal(limitOf({ maxDice: 1 }), DW.STACK_MIN, 'no lower');
  assert.equal(limitOf({ maxDice: 99 }), DW.STACK_MAX, 'no higher');
  assert.equal(limitOf({ maxDice: 12.9 }), 12, 'whole numbers only');
  assert.equal(limitOf({ maxDice: 'a dozen' }), DW.STACK_DEFAULT, 'nonsense counts as no choice');
});

test('reinforcements respect whichever stack limit the game has', () => {
  for (const maxDice of [DW.STACK_MIN, 5, 8, 12, DW.STACK_MAX]) {
    const game = lineGame({ maxDice });
    const full = game.maxDice;
    arrange(game, [0, 0, 0, 0, 1], [full, full - 1, 1, 1]);
    playAs(game, 0);
    game.players[0].stock = 62;
    assert.deepEqual(game.startSupply(), { player: 0, gain: 2, stock: 64 }, 'the bank stops at 64');

    const room = 1 + 2 * (full - 1);                       // a die short of full, and two single dice
    let placed = 0;
    for (let at = game.placeDie(); at >= 0; at = game.placeDie()) {
      assert.notEqual(at, 0, 'a full territory gets nothing');
      assert.ok(game.dice[at] <= full, 'dice never exceed the limit');
      placed += 1;
    }
    assert.equal(placed, room, 'only the room that exists gets filled');
    assert.equal(game.players[0].stock, 64 - room);
    assert.equal(game.players[0].dice, 2 * full + 1 + room, 'the player\'s total follows');
  }
});

test('the starting dice run from a die each to full stacks, on a scale of five', () => {
  const map = maps(1)[0];
  /** What a game starts with, for a level of the scale and a stack limit: the dice on each territory, and how many rounds dealt them. */
  const opening = (start, maxDice) => {
    const game = new DW.Game(map, { players: 5, rng: new DW.RNG(7), start, maxDice });
    return { game, dice: Array.from(game.dice), rounds: DW.openingRounds(start, maxDice) };
  };
  // Each round deals a player one die per territory, set down at random among
  // them: the player's total is exact, where the dice land is luck. The fourth
  // level deals as many rounds as fill the stacks to about half.
  assert.deepEqual([1, 2, 3, 4].map((level) => DW.openingRounds(level, 8)), [0, 1, 2, 3]);
  assert.deepEqual([1, 2, 3, 4].map((level) => DW.openingRounds(level, 16)), [0, 1, 2, 7]);
  for (const [level, name] of [[1, 'minimal'], [2, 'small'], [3, 'medium'], [4, 'many']]) {
    for (const maxDice of [8, 16]) {
      const { game, dice } = opening(level, maxDice);
      const share = level === 4 ? maxDice / 2 : level;
      assert.ok(dice.every((n) => n >= 1 && n <= maxDice), `${name}: within the limit`);
      if (level > 1) assert.ok(Math.max(...dice) > share, `${name}: where several dice landed, a stack stands taller than the average`);
      for (const player of game.players) assert.equal(player.dice, share * player.territories, `${name}: ${share} dice a territory on average, limit ${maxDice}`);
    }
  }
  assert.ok(opening(1, 8).dice.every((n) => n === 1), 'minimal: a die on each, and no more');
  // Full stacks from the first moment, whatever the limit; nothing more can land on them.
  for (const maxDice of [DW.STACK_MIN, 8, 12, DW.STACK_MAX]) {
    const { game, dice, rounds } = opening(DW.START_MAX, maxDice);
    assert.equal(rounds, 0);
    assert.ok(dice.every((n) => n === maxDice), `full stacks of ${maxDice}`);
    assert.equal(game.players[0].dice, maxDice * game.players[0].territories);
    game.players[game.current].stock = 64;
    assert.equal(game.placeDie(), -1, 'a full territory has no room');
  }
  // A low limit cuts the dealing short: the stack is never overstepped on the way up.
  for (const maxDice of [DW.STACK_MIN, 3, 4]) {
    for (let level = DW.START_MIN; level <= DW.START_MAX; level++) {
      assert.ok(opening(level, maxDice).dice.every((n) => n >= 1 && n <= maxDice), `limit ${maxDice}, level ${level}`);
    }
  }
  // Out of choice, the scale stays on its five points; with no choice it stands in the middle.
  assert.deepEqual(opening(0, 8).dice, opening(DW.START_MIN, 8).dice);
  assert.deepEqual(opening(9, 8).dice, opening(DW.START_MAX, 8).dice);
  const usual = new DW.Game(map, { players: 5, rng: new DW.RNG(7) });
  assert.equal(DW.START_DEFAULT, 3);
  assert.equal(usual.players[0].dice, DW.START_DEFAULT * usual.players[0].territories, 'medium unless chosen');
});

test('attacks follow the dice: the defender wins ties', () => {
  const game = lineGame();
  arrange(game, [0, 0, 0, 1, 1], [3, 1, 5, 3, 2]);
  playAs(game, 0);

  const before = { owner: Array.from(game.owner), dice: Array.from(game.dice) };
  const preview = game.previewAttack(2, 3);
  assert.deepEqual({ owner: Array.from(game.owner), dice: Array.from(game.dice) }, before, 'previewing changes nothing');
  assert.equal(preview.attackRolls.length, 5);
  assert.equal(preview.defendRolls.length, 3);
  assert.equal(preview.success, preview.attackSum > preview.defendSum);

  const drawn = game.applyAttack(2, 3, [2, 2, 2, 2, 2], [3, 3, 4]);
  assert.equal(drawn.success, false, 'a tie is not a win');
  assert.equal(game.owner[3], 1, 'the defender keeps its territory');
  assert.equal(game.dice[3], 3, 'the defender loses no dice');
  assert.equal(game.dice[2], 1, 'the attacker is left with one die');

  arrange(game, [0, 0, 0, 1, 1], [3, 1, 5, 3, 2]);
  const won = game.applyAttack(2, 3, [6, 6, 6, 6, 6], [1, 1, 1]);
  assert.equal(won.success, true);
  assert.equal(game.owner[3], 0, 'the territory changes hands');
  assert.equal(game.dice[3], 4, 'all attacking dice but one move in');
  assert.equal(game.dice[2], 1);
  assert.equal(game.players[0].income, 4, 'the captured territory joins the largest group');
  assert.deepEqual(won.eliminated, []);
});

test('illegal attacks are refused', () => {
  const game = lineGame();
  arrange(game, [0, 0, 0, 1, 1], [3, 1, 5, 3, 2]);
  playAs(game, 0);
  assert.equal(game.canAttack(0, 3), false, 'territories that do not touch');
  assert.equal(game.canAttack(1, 0), false, 'one die cannot attack');
  assert.equal(game.canAttack(2, 1), false, 'own territory');
  assert.equal(game.canAttack(2, 2), false, 'the territory itself');
  assert.equal(game.canAttack(3, 2), false, 'someone else\'s turn');
  assert.equal(game.canAttack(2, 99), false, 'no such territory');
  assert.equal(game.canAttack(2, 3), true);
  assert.throws(() => game.applyAttack(0, 3, [1, 1, 1], [1]), /illegal attack/);
});

test('reinforcements come from the largest connected group', () => {
  const game = lineGame();
  arrange(game, [0, 1, 0, 1, 1], [1, 1, 1, 1, 1]);
  playAs(game, 0);
  assert.equal(game.players[0].income, 1, 'two cut-off territories count as two groups of one');
  assert.deepEqual(game.startSupply(), { player: 0, gain: 1, stock: 1 });

  arrange(game, [0, 0, 0, 1, 1], [1, 1, 1, 1, 1]);
  assert.equal(game.players[0].income, 3);
  assert.deepEqual(game.startSupply(), { player: 0, gain: 3, stock: 4 });
});

test('reinforcements land only on the current player\'s territories', () => {
  const game = new DW.Game(maps(1)[0], { players: 3, rng: new DW.RNG(5), human: -1 });
  playAs(game, 2);
  game.startSupply();
  const mine = new Set(game.territoriesOf(2));
  for (let at = game.placeDie(); at >= 0; at = game.placeDie()) assert.ok(mine.has(at));
});

test('turns pass to the next player still in the game', () => {
  const game = lineGame({ players: 3 });
  const seen = [];
  for (let i = 0; i < 6; i++) {
    seen.push(game.current);
    game.endTurn();
  }
  assert.equal(new Set(seen.slice(0, 3)).size, 3, 'everyone plays once per round');
  assert.deepEqual(seen.slice(3), seen.slice(0, 3));
  assert.equal(game.turnCount, 6);

  game.players[seen[1]].alive = false;        // knocked out
  const next = [];
  for (let i = 0; i < 4; i++) {
    game.endTurn();
    next.push(game.current);
  }
  assert.ok(!next.includes(seen[1]), 'knocked-out players are skipped');
});

test('losing the last territory knocks a player out; the survivor wins', () => {
  const three = lineGame({ players: 3 });
  arrange(three, [0, 0, 1, 2, 2], [3, 4, 1, 2, 2]);
  playAs(three, 0);
  const result = three.applyAttack(1, 2, [2, 2, 2, 2], [1]);
  assert.deepEqual(result.eliminated, [1]);
  assert.equal(three.players[1].alive, false);
  assert.equal(three.winner, -1, 'two players are still in');
  assert.deepEqual(three.components(0), [[0, 1, 2]]);
  three.endTurn();
  assert.equal(three.current, 2, 'the knocked-out player is skipped');

  const two = lineGame({ players: 2 });
  arrange(two, [0, 0, 1, 0, 0], [2, 4, 1, 2, 2]);
  playAs(two, 0);
  const finish = two.applyAttack(1, 2, [3, 3, 3, 3], [1]);
  assert.equal(finish.success, true);
  assert.equal(two.winner, 0);
  assert.equal(two.canAttack(2, 3), false, 'nothing moves once the game is over');
  const turn = two.turn;
  two.endTurn();
  assert.equal(two.turn, turn, 'the turn does not advance after a win');
});

test('the leader is whoever holds more than the given share of all dice', () => {
  const game = lineGame({ players: 3 });
  arrange(game, [0, 0, 1, 2, 2], [8, 8, 2, 3, 3]);
  assert.equal(game.leader(0.4), 0);
  assert.equal(game.leader(0.7), -1, 'nobody holds that much');
  arrange(game, [0, 0, 1, 2, 2], [3, 3, 3, 3, 3]);
  assert.equal(game.leader(0.4), -1, 'exactly 40% is not more than 40%');
});

test('you overwhelm the island with a share of its territories and as much of all the dice, exactly', () => {
  const game = lineGame({ players: 3 });
  arrange(game, [0, 0, 0, 1, 2], [2, 2, 2, 2, 2]);           // three of five territories, six of ten dice
  assert.equal(game.dominates(0, 3, 5), true, 'three fifths of both, exactly');
  assert.equal(game.dominates(0, 1, 2), true, 'and so most of both');
  assert.equal(game.dominates(0, 2, 3), false, 'but three of five territories is under two thirds');
  assert.equal(game.dominates(1, 3, 5), false, 'whoever holds one territory of five overwhelms nothing');
  arrange(game, [0, 0, 0, 1, 2], [4, 4, 4, 2, 1]);           // the same territories, twelve of fifteen dice
  assert.equal(game.dominates(0, 3, 5), true);
  assert.equal(game.dominates(0, 2, 3), false, 'however much of the dice, three of five territories is under two thirds');
  arrange(game, [0, 0, 1, 1, 1], [8, 8, 1, 1, 1]);           // the dice, but two of five territories
  assert.equal(game.dominates(0, 1, 2), false, 'the dice alone do not do');

  // Exactly two thirds of 27 territories and of 27 dice, which is as far as the offer reaches.
  const big = new DW.Game(maps(1, { territories: 27 })[0], { players: 2, rng: new DW.RNG(1), human: 0 });
  big.owner.fill(1);
  big.dice.fill(1);
  for (let t = 0; t < 18; t++) big.owner[t] = 0;
  big.players.forEach((p) => big.refresh(p.id));
  assert.equal(big.dominates(0, 2, 3), true, 'eighteen of twenty-seven is two thirds, to the last die');
  big.owner[17] = 1;
  big.players.forEach((p) => big.refresh(p.id));
  assert.equal(big.dominates(0, 2, 3), false, 'seventeen is one short');
});

test('a die can be asked for a territory of yours, if it has room', () => {
  const game = lineGame({ players: 2 });
  arrange(game, [0, 0, 0, 1, 1], [1, 1, 8, 2, 2]);
  playAs(game, 0);
  game.startSupply();                                   // three territories in one group: three dice banked
  assert.equal(game.placeDie(2), -1, 'a full stack has no room, and the die stays in the bank');
  assert.equal(game.placeDie(3), -1, "nor does an enemy's");
  assert.equal(game.placeDie(99), -1, 'nor a territory that is not');
  assert.equal(game.players[0].stock, 3);
  assert.equal(game.placeDie(1), 1);
  assert.deepEqual([game.dice[1], game.players[0].stock, game.players[0].dice], [2, 2, 11]);
  assert.equal(game.placeDie(1), 1);
  assert.equal(game.placeDie(1), 1, 'the whole bank may go onto the one territory');
  assert.equal(game.placeDie(1), -1, 'nothing left in the bank');
  assert.equal(game.placeDie(), -1, 'whoever asks');
});
