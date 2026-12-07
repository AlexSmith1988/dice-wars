/* Dice Wars — the computer player. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DW = Object.assign(root.DW || {}, factory());
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * The classic computer player: never attacks with fewer dice and, once one
   * player runs away with the game, everyone piles onto that player.
   * Returns { from, to } or null to end the turn.
   */
  function classic(game, player, rng) {
    const leader = game.leader(0.4);
    const options = [];
    for (const from of game.territoriesOf(player)) {
      const attack = game.dice[from];
      if (attack < 2) continue;
      for (const to of game.territories[from].neighbours) {
        const enemy = game.owner[to];
        if (enemy === player) continue;
        if (leader >= 0 && player !== leader && enemy !== leader) continue;
        const defend = game.dice[to];
        if (defend > attack) continue;
        // An even fight leans towards the defender, so it is a gamble unless
        // the leader is involved; take it nine times in ten.
        if (defend === attack && player !== leader && enemy !== leader && rng.next() >= 0.9) continue;
        options.push({ from, to });
      }
    }
    return options.length ? rng.pick(options) : null;
  }

  /**
   * The pair for the next throw when `player` takes the rest of the island:
   * the throw along their frontier that needs the fewest dice added first, so
   * that the attacker has at least two and as many as it attacks. Whoever is
   * left of the enemy has a frontier with you, so there always is such a pair.
   */
  function sweep(game, player) {
    let best = null;
    for (const from of game.territoriesOf(player)) {
      for (const to of game.territories[from].neighbours) {
        if (game.owner[to] === player) continue;
        const need = Math.max(0, Math.max(2, game.dice[to]) - game.dice[from]);
        if (!best || need < best.need || (need === best.need && game.dice[to] < game.dice[best.to])) best = { from, to, need };
      }
    }
    return best;
  }

  return { ai: { classic, sweep } };
});
