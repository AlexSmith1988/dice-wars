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

/** Asserts everything that must hold for any generated map. */
function checkMap(map) {
  const { territories } = map;
  const claimed = new Uint8Array(map.size);
  const fewest = DW.leastCells(map.land.reduce((total, value) => total + value, 0), territories.length);
  for (const territory of territories) {
    const inside = new Set(territory.cells);
    for (const cell of territory.cells) {
      assert.ok(map.land[cell] === 1, `cell ${cell} is not land`);
      assert.ok(map.cellOwner[cell] === territory.id, `cell ${cell} is not mapped to its territory`);
      assert.ok(claimed[cell] === 0, `cell ${cell} belongs to two territories`);
      claimed[cell] = 1;
    }
    assert.ok(territory.cells.length >= fewest, `territory is big enough: ${territory.cells.length} of ${fewest}`);
    const parts = DW.connectedParts(territory.cells, (cell) => neighbouringCells(map, cell).filter((n) => inside.has(n)));
    assert.ok(parts.length === 1, 'territory is in one piece');
    assert.ok(inside.has(territory.centre), 'dice sit inside the territory');
    assert.ok(territory.neighbours.length > 0, 'territory borders something');
    assert.deepEqual(territory.neighbours, [...new Set(territory.neighbours)].sort((a, b) => a - b), 'neighbours are sorted and unique');
    for (const other of territory.neighbours) {
      assert.ok(other !== territory.id, 'territory does not border itself');
      assert.ok(territories[other].neighbours.includes(territory.id), 'borders go both ways');
      const shares = territory.cells.some((cell) => neighbouringCells(map, cell).some((n) => map.cellOwner[n] === other));
      assert.ok(shares, 'listed neighbours really share a border');
    }
  }
  for (let cell = 0; cell < map.size; cell++) {
    assert.ok(Boolean(claimed[cell]) === Boolean(map.land[cell]), `land cell ${cell} is fully parcelled out`);
  }
  const island = DW.connectedParts(territories.map((t) => t.id), (id) => territories[id].neighbours);
  assert.ok(island.length === 1, 'every territory can reach every other');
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

test('maps have exactly the requested number of territories', () => {
  // From the smallest island that can be chosen to the largest, in steps.
  for (let wanted = DW.MAP_MIN_TERRITORIES; wanted <= DW.MAP_MAX_TERRITORIES; wanted += 3) {
    const sample = maps(60, { territories: wanted });
    for (const map of sample) {
      assert.equal(map.territories.length, wanted, `${wanted} territories asked for`);
      checkMap(map);
    }
  }
  for (const wanted of [DW.MAP_MIN_TERRITORIES, DW.MAP_TERRITORIES, DW.MAP_MAX_TERRITORIES]) {
    assert.equal(DW.generateMap(new DW.RNG(1), { territories: wanted }).territories.length, wanted);
  }
  assert.equal(DW.generateMap(new DW.RNG(2)).territories.length, DW.MAP_TERRITORIES, 'the usual number by default');
});

test('an island too large for the usual grid grows with the number of territories, and a territory has four times the room', () => {
  for (const [wanted, cols, rows] of [[10, 28, 20], [50, 28, 20], [60, 37, 26], [75, 51, 37], [100, 79, 57]]) {
    for (const terrain of [1, 3, 5]) {
      const map = DW.generateMap(new DW.RNG(11), { territories: wanted, terrain });
      assert.deepEqual([map.cols, map.rows], [cols, rows], `${wanted} territories, terrain ${terrain}: the grid`);
    }
  }
  const own = DW.generateMap(new DW.RNG(3), { cols: 12, rows: 9, territories: 10 });
  assert.deepEqual([own.cols, own.rows], [12, 9], 'a grid of its own is kept as it is');
  // Up to the crowded island the territories get smaller as there are more of them; beyond it the
  // island grows faster, so that a territory of the largest island has four times the room.
  for (const terrain of [1, 2, 3, 4, 5]) {
    const room = (wanted) => average(maps(20, { territories: wanted, terrain }).flatMap((map) => map.territories.map((territory) => territory.cells.length)));
    assert.ok(room(100) > room(50) * 3, `terrain ${terrain}: ${room(100).toFixed(1)} cells a territory against ${room(50).toFixed(1)}`);
  }
});

test('the more territories an island is cut into, the smaller they are, until the island itself grows', () => {
  const sizes = (wanted) => {
    const cells = maps(40, { territories: wanted }).flatMap((map) => map.territories.map((territory) => territory.cells.length));
    return { mean: average(cells), largest: Math.max(...cells), smallest: Math.min(...cells) };
  };
  const few = sizes(DW.MAP_MIN_TERRITORIES);
  const usual = sizes(DW.MAP_TERRITORIES);
  const crowded = sizes(50);
  const many = sizes(DW.MAP_MAX_TERRITORIES);
  assert.ok(few.mean > usual.mean * 1.5 && usual.mean > crowded.mean * 1.3, `mean cells ${few.mean}, ${usual.mean}, ${crowded.mean}`);
  // Past fifty the island grows faster than the count, so that a territory of the largest island has
  // four times the room: enough for a full tower of dice and its number to stand on their own ground.
  assert.ok(many.mean > crowded.mean * 3, `mean cells ${crowded.mean} on the crowded island, ${many.mean} on the largest`);
  assert.ok(many.smallest >= 3 && many.largest <= many.mean * 2.5, `from ${many.smallest} to ${many.largest} cells`);
  assert.ok(few.largest <= few.mean * 2.5, `the largest of a few is ${few.largest} cells`);
});

test('a seed reproduces the same map', () => {
  const first = DW.generateMap(new DW.RNG(42));
  const again = DW.generateMap(new DW.RNG(42));
  assert.deepEqual(Array.from(first.cellOwner), Array.from(again.cellOwner));
  assert.deepEqual(first.territories, again.territories);
  assert.notDeepEqual(Array.from(first.cellOwner), Array.from(DW.generateMap(new DW.RNG(43)).cellOwner));
});

test('maps generate on other grid sizes', () => {
  checkMap(DW.generateMap(new DW.RNG(3), { cols: 12, rows: 9, territories: 10 }));
  checkMap(DW.generateMap(new DW.RNG(4), { cols: 40, rows: 14, territories: 40 }));
  for (const seed of [5, 6, 7, 8]) checkMap(DW.generateMap(new DW.RNG(seed), { cols: 12, rows: 9, territories: 10 }));
  for (const seed of [9, 10, 11, 12]) checkMap(DW.generateMap(new DW.RNG(seed), { cols: 40, rows: 14, territories: 40 }));
});

test('islands take many shapes: lakes, arms, narrow necks', () => {
  const sample = maps(300);
  const waters = sample.map((map) => lakes(map));
  const share = (test) => waters.filter(test).length / sample.length;
  assert.ok(share((own) => own.length > 0) > 0.55, 'most islands have a lake');
  assert.ok(share((own) => own.length === 0) > 0.1, 'but plenty have none');
  assert.ok(share((own) => own[0] >= 12) > 0.3, 'and many a sizeable one');
  assert.ok(average(sample.map((map) => thinCells(map, 1))) > 0.2, 'narrow necks and spits, thin enough to end in a single cell');
  assert.ok(average(sample.map((map) => thinCells(map, 2))) > 2.5, 'and a fair share of thin coast');
});

test('whatever its shape, an island is much the same size and takes the same room', () => {
  const sample = maps(300);
  const areas = sample.map((map) => map.land.reduce((total, value) => total + value, 0));
  assert.ok(average(areas) > 250 && average(areas) < 310, `mean area ${average(areas)}`);
  assert.ok(Math.min(...areas) >= 230, `smallest ${Math.min(...areas)}`);
  assert.ok(Math.max(...areas) <= 350, `largest ${Math.max(...areas)}`);
  // Every island fits inside an ellipse this much smaller than the grid, counted from its centre.
  const across = DW.ISLAND_REACH.x * DW.SQRT3 * (DW.MAP_COLS - 0.5);
  const tall = DW.ISLAND_REACH.y * 1.5 * (DW.MAP_ROWS - 1);
  for (const map of sample) {
    const xs = [];
    const ys = [];
    for (let cell = 0; cell < map.size; cell++) if (map.land[cell]) {
      xs.push(map.xy[cell * 2]);
      ys.push(map.xy[cell * 2 + 1]);
    }
    assert.ok(Math.max(...xs) - Math.min(...xs) <= across + 0.01, `an island ${Math.max(...xs) - Math.min(...xs)} units across`);
    assert.ok(Math.max(...ys) - Math.min(...ys) <= tall + 0.01, `an island ${Math.max(...ys) - Math.min(...ys)} units tall`);
  }
});

// ---- terrain ----

/** What an island is made of: its area; the share of it on the coast, with water for a neighbour; the share of it one or two cells thin; and how deep it reaches. */
function shape(map) {
  const depth = new Int16Array(map.size).fill(-1);
  const queue = [];
  let land = 0, coast = 0, thin = 0;
  for (let cell = 0; cell < map.size; cell++) {
    if (!map.land[cell]) {
      depth[cell] = 0;
      queue.push(cell);
      continue;
    }
    land++;
    const around = neighbouringCells(map, cell).filter((n) => map.land[n]).length;
    if (around < 6) coast++;
    if (around <= 2) thin++;
  }
  for (let q = 0; q < queue.length; q++) {
    for (const n of neighbouringCells(map, queue[q])) if (depth[n] < 0) {
      depth[n] = depth[queue[q]] + 1;
      queue.push(n);
    }
  }
  return { land, coast: coast / land, thin: thin / land, deep: Math.max(...depth) };
}

test('terrain runs on a scale from 1 to 5, and is 3 unless chosen', () => {
  assert.deepEqual([DW.TERRAIN_MIN, DW.TERRAIN_DEFAULT, DW.TERRAIN_MAX], [1, 3, 5]);
  const at = (terrain) => DW.generateMap(new DW.RNG(77), { terrain });
  const same = (a, b) => {
    assert.deepEqual(a.territories, b.territories);
    assert.deepEqual(Array.from(a.cellOwner), Array.from(b.cellOwner));
  };
  same(at(undefined), at(3));
  same(at('2'), at(2));
  same(at(0), at(1));
  same(at(9), at(5));
  same(at('nonsense'), at(3));
  assert.notDeepEqual(Array.from(at(2).cellOwner), Array.from(at(3).cellOwner), 'and a level is a shape of its own');
});

test('an island of any terrain is well-formed, whatever its size', () => {
  for (const terrain of [1, 2, 3, 4, 5]) {
    for (const wanted of [DW.MAP_MIN_TERRITORIES, DW.MAP_TERRITORIES, DW.MAP_MAX_TERRITORIES]) {
      for (const map of maps(30, { territories: wanted, terrain })) {
        assert.equal(map.territories.length, wanted, `${wanted} territories asked for at terrain ${terrain}`);
        checkMap(map);
      }
    }
    for (const grid of [{ cols: 12, rows: 9, territories: 10 }, { cols: 40, rows: 14, territories: 40 }]) {
      for (const seed of [5, 6, 7, 8]) {
        const map = DW.generateMap(new DW.RNG(seed), Object.assign({ terrain }, grid));
        assert.equal(map.territories.length, grid.territories);
        checkMap(map);
      }
    }
  }
});

test('the land is more broken up at every step up the terrain scale', () => {
  const levels = [1, 2, 3, 4, 5];
  const islands = levels.map((terrain) => maps(120, { terrain }));
  const made = islands.map((level) => level.map(shape));
  const mean = (read) => made.map((level) => average(level.map(read)));
  const lakesOf = islands.map((level) => level.map((map) => lakes(map).length));
  const [blob, , , ragged, maze] = made;
  // One solid mass at 1: never a lake, little over a fifth of the land on the coast, and land a good way in from the shore.
  assert.ok(lakesOf[0].every((count) => count === 0), 'no enclosed water at 1');
  assert.ok(average(blob.map((s) => s.coast)) < 0.24, 'a plain coast at 1');
  assert.ok(Math.max(...blob.map((s) => s.coast)) < 0.27, 'on every island');
  assert.ok(average(blob.map((s) => s.deep)) > 7, 'and land a good way in from the shore');
  // A network of narrow corridors at 5: most of the land is coast, much of it a cell or two wide, lagoons on every island, and nowhere far from water.
  assert.ok(average(maze.map((s) => s.coast)) > 0.75, 'mostly coast at 5');
  assert.ok(average(maze.map((s) => s.thin)) > 0.07, 'narrow corridors at 5');
  assert.ok(average(maze.map((s) => s.thin)) > 20 * average(blob.map((s) => s.thin)), 'where at 1 there is next to none');
  assert.ok(Math.min(...lakesOf[4]) >= 3, 'lagoons on every island at 5');
  assert.ok(average(maze.map((s) => s.deep)) < 3.5, 'and nowhere far from water');
  assert.ok(average(ragged.map((s) => s.coast)) > 0.4 && average(lakesOf[3]) > 2, 'a ragged coast with lagoons at 4');
  // Every step takes it further: more coast, less land, less depth.
  const coasts = mean((s) => s.coast);
  const areas = mean((s) => s.land);
  const depths = mean((s) => s.deep);
  for (let level = 1; level < levels.length; level++) {
    assert.ok(coasts[level] > coasts[level - 1] + 0.02, `coast: ${coasts.map((c) => c.toFixed(2)).join(' < ')}`);
    assert.ok(areas[level] < areas[level - 1], `land: ${areas.map((a) => a.toFixed(0)).join(' > ')}`);
    assert.ok(depths[level] < depths[level - 1], `depth: ${depths.map((d) => d.toFixed(1)).join(' > ')}`);
  }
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
  for (const terrain of [1, 2, 3, 4, 5]) {
    for (const placement of [1, 2, 3]) {
      for (const wanted of [DW.MAP_MIN_TERRITORIES, DW.MAP_TERRITORIES, DW.MAP_MAX_TERRITORIES]) {
        for (const map of maps(2, { territories: wanted, terrain })) {
          for (let players = DW.MIN_PLAYERS; players <= DW.MAX_PLAYERS; players++) {
            const game = new DW.Game(map, { players, placement, rng: new DW.RNG(players * 10 + placement) });
            const notes = `terrain ${terrain}, placement ${placement}, ${wanted} territories, ${players} players`;
            // Every player's id stands on as many territories as they are counted with: none is left to nobody.
            assert.deepEqual(Array.from(game.owner).sort(), game.players.flatMap((p) => Array(p.territories).fill(p.id)), notes);
            const shares = holdings(game).map((own) => own.count);
            assert.ok(Math.max(...shares) - Math.min(...shares) <= 1, `${notes}: ${shares.join(',')} territories`);
          }
        }
      }
    }
  }
});

test('at placement 1 every player starts in one connected piece', () => {
  for (const terrain of [1, 2, 3, 4, 5]) {
    for (const map of maps(6, { terrain })) {
      for (const players of [2, 4, 7, 8]) {
        const game = new DW.Game(map, { players, placement: 1, rng: new DW.RNG(players) });
        for (const { count, pieces } of holdings(game)) {
          assert.ok(count >= 1 && pieces === 1, `${players} players at terrain ${terrain}: ${count} territories in ${pieces} pieces`);
        }
      }
    }
  }
});

test('at placement 2 every player starts in pieces apart, and at 3 no two of their territories touch', () => {
  // Two or three territories to a piece: on a usual island seven players get two pieces each, four players three, all apart.
  // With three players a pair of pieces now and then has to touch, with two a share being half the map more often, least
  // of all on a maze of corridors.
  for (const terrain of [1, 3, 5]) {
    for (const map of maps(6, { terrain })) {
      for (const [players, pieces, least] of terrain === 5 ? [[7, 2, 2], [4, 3, 3], [3, 4, 3], [2, 6, 2]] : [[7, 2, 2], [4, 3, 3], [3, 4, 3]]) {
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
