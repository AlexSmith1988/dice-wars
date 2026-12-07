'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const DW = require('../js/engine.js');
const ai = require('../js/ai.js').ai;

/** Plays a whole game with the classic computer player and returns it finished. */
function play(game, rng, onMove) {
  let moves = 0;
  while (game.winner < 0) {
    for (;;) {
      if (game.winner >= 0) break;
      const move = onMove ? onMove(ai.classic(game, game.current, rng)) : ai.classic(game, game.current, rng);
      if (!move) break;
      assert.ok(game.canAttack(move.from, move.to), `illegal move ${move.from} -> ${move.to}`);
      game.attack(move.from, move.to);
      assert.ok(++moves < 50000, 'the game stalls');
    }
    if (game.winner >= 0) break;
    game.startSupply();
    while (game.placeDie() >= 0) { /* spend the whole bank */ }
    game.endTurn();
  }
  return game;
}

test('computer games always finish with a winner', () => {
  for (let players = DW.MIN_PLAYERS; players <= DW.MAX_PLAYERS; players++) {
    for (let seed = 0; seed < 12; seed++) {
      const rng = new DW.RNG(seed * 31 + players);
      const game = new DW.Game(DW.generateMap(rng), { players, rng, human: -1 });
      play(game, rng);
      const living = game.players.filter((p) => p.alive);
      assert.equal(living.length, 1, `${players} players, seed ${seed}: one player is left`);
      assert.equal(game.winner, living[0].id);
      for (let t = 0; t < game.territories.length; t++) assert.equal(game.owner[t], game.winner);
    }
  }
});

test('the computer player never attacks with fewer dice', () => {
  const rng = new DW.RNG(5);
  const game = new DW.Game(DW.generateMap(rng), { players: 7, rng, human: -1 });
  let attacks = 0;
  play(game, rng, (move) => {
    if (move) {
      const player = game.current;
      assert.ok(game.owner[move.from] === player && game.owner[move.to] !== player, 'attacks go from own to foreign territory');
      assert.ok(game.dice[move.from] >= 2, 'attacks need at least two dice');
      assert.ok(game.dice[move.to] <= game.dice[move.from], 'never attacks uphill');
      attacks += 1;
    }
    return move;
  });
  assert.ok(attacks > 50, 'the game had enough attacks to be a real check');
});

test('everyone piles onto a runaway leader', () => {
  const territories = [0, 1, 2, 3, 4, 5].map((id) => ({
    id, cells: [id], centre: id,
    neighbours: [id - 1, id + 1].filter((n) => n >= 0 && n < 6),
  }));
  const rng = new DW.RNG(3);
  const game = new DW.Game({ territories }, { players: 3, rng, human: -1 });
  // purple (0) runs away with the game; orange (1) could hit either purple or green (2)
  [0, 0, 1, 2, 2, 2].forEach((owner, t) => {
    game.owner[t] = owner;
    game.dice[t] = [8, 8, 8, 3, 2, 2][t];
  });
  game.players.forEach((p) => game.refresh(p.id));
  assert.equal(game.leader(0.4), 0);
  game.turn = game.order.indexOf(1);
  for (let i = 0; i < 100; i++) assert.deepEqual(ai.classic(game, 1, rng), { from: 2, to: 1 });

  // with no runaway leader, orange is free to pick on green instead
  [3, 3, 4, 3, 1, 1].forEach((dice, t) => { game.dice[t] = dice; });
  game.players.forEach((p) => game.refresh(p.id));
  assert.equal(game.leader(0.4), -1);
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const move = ai.classic(game, 1, rng);
    seen.add(move.to);
  }
  assert.deepEqual(Array.from(seen).sort(), [1, 3]);
});


test('the sweep names the throw along your frontier that needs the fewest dice added first', () => {
  // You hold 0 and 1; orange holds 2, green 3; every pair of territories touches.
  const territories = [0, 1, 2, 3].map((id) => ({ id, cells: [id], centre: id, neighbours: [0, 1, 2, 3].filter((n) => n !== id) }));
  const game = new DW.Game({ territories }, { players: 3, rng: new DW.RNG(3), human: -1 });
  const lay = (dice) => {
    [0, 0, 1, 2].forEach((owner, t) => { game.owner[t] = owner; game.dice[t] = dice[t]; });
    game.players.forEach((p) => game.refresh(p.id));
  };
  lay([6, 3, 2, 4]);
  assert.deepEqual(ai.sweep(game, 0), { from: 0, to: 2, need: 0 }, 'your largest stack needs nothing added to go for the weaker neighbour');
  lay([1, 3, 2, 4]);
  assert.deepEqual(ai.sweep(game, 0), { from: 1, to: 2, need: 0 }, 'a stack of yours that can attack as it stands');
  lay([1, 1, 2, 4]);
  assert.deepEqual(ai.sweep(game, 0), { from: 0, to: 2, need: 1 }, 'nothing can attack as it stands: a second die is the least that makes a throw');
  lay([1, 1, 4, 6]);
  assert.deepEqual(ai.sweep(game, 0), { from: 0, to: 2, need: 3 }, 'and a stack is raised to match what it attacks');
  assert.deepEqual(ai.sweep(game, 1), { from: 2, to: 0, need: 0 }, "orange, with four dice, goes for your weakest and needs nothing");
  game.owner.fill(0);
  game.players.forEach((p) => game.refresh(p.id));
  assert.equal(ai.sweep(game, 0), null, 'with the island yours there is nothing left to take');
});

test('on any map, the sweep finds the frontier throw that needs the fewest dice, and that never wants more than the stack limit leaves room for', () => {
  let checked = 0;
  for (let seed = 0; seed < 30; seed++) {
    const rng = new DW.RNG(seed * 7 + 1);
    const maxDice = 2 + (seed % 15);
    const game = new DW.Game(DW.generateMap(rng, { territories: 50 }), { players: 8, rng, human: -1, maxDice, start: 1 + (seed % 5) });
    for (let turn = 0; turn < 12; turn++) {                        // a dozen turns of play, for positions unlike a fresh deal
      for (;;) {
        const move = ai.classic(game, game.current, rng);
        if (!move || game.winner >= 0) break;
        game.attack(move.from, move.to);
      }
      if (game.winner >= 0) break;
      game.startSupply();
      while (game.placeDie() >= 0) { /* spend the whole bank */ }
      game.endTurn();
    }
    for (const player of game.players) {
      if (!player.alive) continue;
      let best = null;
      for (const from of game.territoriesOf(player.id)) {
        for (const to of game.territories[from].neighbours) {
          if (game.owner[to] === player.id) continue;
          const need = Math.max(0, Math.max(2, game.dice[to]) - game.dice[from]);
          if (!best || need < best.need || (need === best.need && game.dice[to] < game.dice[best.to])) best = { from, to, need };
        }
      }
      const pair = ai.sweep(game, player.id);
      assert.deepEqual(pair, best, `seed ${seed}, player ${player.id}`);
      if (!pair) continue;
      checked++;
      assert.ok(game.dice[pair.from] + pair.need >= 2 && game.dice[pair.from] + pair.need >= game.dice[pair.to], 'two dice at least, and as many as it attacks');
      assert.ok(game.dice[pair.from] + pair.need <= maxDice, 'and never more than a territory may hold');
    }
  }
  assert.ok(checked > 100, `enough frontiers were looked at: ${checked}`);
});

test('a sweep from a dominant position always finishes the game, throw by throw', () => {
  const games = [];
  for (let seed = 0; seed < 60; seed++) {
    const rng = new DW.RNG(seed * 13 + 5);
    const game = new DW.Game(DW.generateMap(rng, { territories: 10 + (seed % 41) }), { players: 2 + (seed % 7), rng, human: -1, maxDice: 2 + (seed % 15), start: 1 + (seed % 5) });
    // Play on until somebody holds two thirds of the territories and of the dice on their turn.
    let dominant = -1;
    while (game.winner < 0 && dominant < 0) {
      if (game.dominates(game.current, 2, 3)) dominant = game.current;
      else {
        const move = ai.classic(game, game.current, rng);
        if (move) game.attack(move.from, move.to);
        else {
          game.startSupply();
          while (game.placeDie() >= 0) { /* spend the whole bank */ }
          game.endTurn();
        }
      }
    }
    if (dominant < 0) continue;                                     // the game ended without anybody getting that far
    const mine = game.territoriesOf(dominant).length;
    const tally = { left: game.territories.length - mine, callUps: 0, added: 0, thrownAgain: 0 };
    for (let throws = 0; game.winner < 0; throws++) {
      assert.ok(throws <= tally.left, `seed ${seed}: the sweep is going round in circles`);
      const pair = ai.sweep(game, dominant);
      for (let i = 0; i < pair.need; i++) {                         // as the page does: from the reserve, or from a turn's reinforcements
        let at = game.placeDie(pair.from);
        if (at < 0) {
          game.startSupply();
          tally.callUps++;
          at = game.placeDie(pair.from);
          assert.ok(at >= 0, `seed ${seed}: reinforcements arrived, but the die had nowhere to go`);
        }
        tally.added++;
      }
      let roll;
      do roll = game.previewAttack(pair.from, pair.to); while (!roll.success && ++tally.thrownAgain < 1000);   // a throw that cannot be lost
      assert.ok(roll.success, `seed ${seed}: a fair throw is won within a thousand tries`);
      game.applyAttack(pair.from, pair.to, roll.attackRolls, roll.defendRolls);
    }
    assert.equal(game.winner, dominant, `seed ${seed}: the island is yours`);
    for (let t = 0; t < game.territories.length; t++) assert.equal(game.owner[t], dominant);
    games.push(tally);
  }
  assert.ok(games.length >= 40, `enough positions got that far: ${games.length}`);
  const most = (key) => Math.max(...games.map((tally) => tally[key]));
  assert.ok(most('callUps') <= 4, `a few turns' reinforcements at most: ${most('callUps')}`);
  assert.ok(most('added') <= 2 * 50, 'and never a flood of dice');
});
