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

/** Five territories in a row, 0-1-2-3-4, for hand-built positions. */
function lineGame(players = 2) {
  const territories = [0, 1, 2, 3, 4].map((id) => ({
    id, cells: [id], centre: id,
    neighbours: [id - 1, id + 1].filter((n) => n >= 0 && n < 5),
  }));
  return new DW.Game({ territories }, { players, rng: new DW.RNG(11), human: 0 });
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

test('the more territories an island is cut into, the smaller they are', () => {
  const sizes = (wanted) => {
    const cells = maps(40, { territories: wanted }).flatMap((map) => map.territories.map((territory) => territory.cells.length));
    return { mean: average(cells), largest: Math.max(...cells), smallest: Math.min(...cells) };
  };
  const few = sizes(DW.MAP_MIN_TERRITORIES);
  const usual = sizes(DW.MAP_TERRITORIES);
  const many = sizes(DW.MAP_MAX_TERRITORIES);
  assert.ok(few.mean > usual.mean * 1.5 && usual.mean > many.mean * 1.3, `mean cells ${few.mean}, ${usual.mean}, ${many.mean}`);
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

test('win probabilities match brute force', () => {
  // exact totals for n dice, by enumeration
  const totals = [[1]];
  for (let n = 1; n <= DW.MAX_DICE; n++) {
    const next = new Array(6 * n + 1).fill(0);
    for (let s = 0; s < totals[n - 1].length; s++) {
      for (let face = 1; face <= 6; face++) next[s + face] += totals[n - 1][s] / 6;
    }
    totals.push(next);
  }
  for (let attack = 1; attack <= DW.MAX_DICE; attack++) {
    for (let defend = 1; defend <= DW.MAX_DICE; defend++) {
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
        assert.ok(game.dice[t] >= 1 && game.dice[t] <= DW.MAX_DICE);
      }
      assert.deepEqual(game.order.slice().sort(), game.players.map((p) => p.id), 'turn order is a permutation');
      assert.equal(game.players[0].isHuman, true);
    }
  }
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

test('reinforcement dice respect the stack limit and the bank of 64', () => {
  const full = DW.MAX_DICE;
  const game = lineGame();
  arrange(game, [0, 0, 0, 0, 1], [full, full - 1, 1, 1]);
  playAs(game, 0);
  game.players[0].stock = 62;
  assert.deepEqual(game.startSupply(), { player: 0, gain: 2, stock: 64 }, 'the bank stops at 64');

  const room = 1 + 2 * (full - 1);                         // a die short of full, and two single dice
  let placed = 0;
  for (let at = game.placeDie(); at >= 0; at = game.placeDie()) {
    assert.notEqual(at, 0, 'a full territory gets nothing');
    assert.ok(game.dice[at] <= full, 'dice never exceed the limit');
    placed += 1;
  }
  assert.equal(placed, room, 'only the room that exists gets filled');
  assert.equal(game.players[0].stock, 64 - room);
  assert.equal(game.players[0].dice, 2 * full + 1 + room, 'the player\'s total follows');
});

test('a territory holds up to twelve dice', () => {
  assert.equal(DW.MAX_DICE, 12);
  const game = lineGame();
  arrange(game, [0, 0, 1, 1, 1], [1, 1, 1, 1, 1]);
  playAs(game, 0);
  game.players[0].stock = 64;
  while (game.placeDie() >= 0) { /* fill what can be filled */ }
  assert.deepEqual([game.dice[0], game.dice[1]], [12, 12]);
  assert.equal(game.players[0].stock, 64 - 22);
  // The odds are worked out for stacks this tall: twelve against eleven is a
  // two-to-one-on fight, level stacks lean to the defender, and twelve beat one outright.
  const win = DW.winProbability;
  assert.ok(win(12, 11) > 0.6 && win(12, 11) < 0.7, `12 against 11: ${win(12, 11)}`);
  assert.ok(win(12, 12) < 0.5 && win(11, 12) < win(12, 12), 'ties go to the defender');
  assert.ok(win(12, 1) > 0.9999, `12 against 1: ${win(12, 1)}`);
  assert.ok(win(1, 12) < 0.0001, `1 against 12: ${win(1, 12)}`);
});

test('reinforcements land only on the current player\'s territories', () => {
  const game = new DW.Game(maps(1)[0], { players: 3, rng: new DW.RNG(5), human: -1 });
  playAs(game, 2);
  game.startSupply();
  const mine = new Set(game.territoriesOf(2));
  for (let at = game.placeDie(); at >= 0; at = game.placeDie()) assert.ok(mine.has(at));
});

test('turns pass to the next player still in the game', () => {
  const game = lineGame(3);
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
  const three = lineGame(3);
  arrange(three, [0, 0, 1, 2, 2], [3, 4, 1, 2, 2]);
  playAs(three, 0);
  const result = three.applyAttack(1, 2, [2, 2, 2, 2], [1]);
  assert.deepEqual(result.eliminated, [1]);
  assert.equal(three.players[1].alive, false);
  assert.equal(three.winner, -1, 'two players are still in');
  assert.deepEqual(three.components(0), [[0, 1, 2]]);
  three.endTurn();
  assert.equal(three.current, 2, 'the knocked-out player is skipped');

  const two = lineGame(2);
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
  const game = lineGame(3);
  arrange(game, [0, 0, 1, 2, 2], [8, 8, 2, 3, 3]);
  assert.equal(game.leader(0.4), 0);
  assert.equal(game.leader(0.7), -1, 'nobody holds that much');
  arrange(game, [0, 0, 1, 2, 2], [3, 3, 3, 3, 3]);
  assert.equal(game.leader(0.4), -1, 'exactly 40% is not more than 40%');
});
