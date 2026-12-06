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
