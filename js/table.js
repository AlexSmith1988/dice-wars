/* Dice Wars — the side panel: the throw on show, and the log of the throws before it. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./render.js'));
  else root.DW = Object.assign(root.DW || {}, factory(root.DW));
})(typeof self !== 'undefined' ? self : this, function (DW) {
  'use strict';

  const t = DW.t;
  const dot = (player) => '<i class="dot" style="--color:' + DW.SKINS[player].fill + '" aria-hidden="true"></i>';

  // Two packs of four fit side by side along a row of a side's dice, whether or
  // not a throw needs them; further packs take further rows below. The panel
  // always keeps every row the game's stack limit could call for, so that the
  // board above it never moves.
  const diceSize = (width) => Math.min(16, (width - 8) / (DW.PACK_WIDTH * 2 + 1.6));
  const rowHeight = (a) => DW.PACK_HEIGHT * a + 2;
  const rowsFor = (maxDice) => Math.ceil(Math.ceil(maxDice / 4) / 2);

  class Table {
    /**
     * `parts` are the panel's elements: `box`, `verdict`, the log's `list` and
     * `empty` note, and `sides`, one for each side of a throw, with its `el`,
     * `role`, `who`, `total` and `dice` canvas. `name` names a player, and
     * `density` tells the pixel density to draw dice at.
     */
    constructor(parts, name, density) {
      this.box = parts.box;
      this.verdict = parts.verdict;
      this.list = parts.list;
      this.empty = parts.empty;
      this.sides = parts.sides;
      this.name = name;
      this.density = density;
      this.rows = 1;                // rows of packs the panel keeps room for
    }

    /** The stack limit decides how tall a throw can be, and so how much room the panel keeps. */
    setStackLimit(maxDice) {
      this.rows = rowsFor(maxDice);
      for (const side of this.sides) {
        const { width, a } = this.measure(side.dice);
        side.dice.style.height = (this.rows * rowHeight(a) + 2) + 'px';
      }
    }

    /** A side's dice canvas: how wide it is, and the half-width of one die drawn on it. */
    measure(el) {
      const width = el.clientWidth || 160;
      return { width, a: diceSize(width) };
    }

    /** Shows a throw, or, given null, that there is none: who threw, in what role, and how it settled, once it has. */
    show(battle) {
      this.box.classList.toggle('is-empty', !battle);
      if (!battle) return;
      const sides = [[0, battle.attacker, battle.attackSum, 'battle.attack'], [1, battle.defender, battle.defendSum, 'battle.defend']];
      for (const [index, player, sum, role] of sides) {
        const side = this.sides[index];
        const won = battle.success === (index === 0);
        side.role.textContent = t(role);
        side.who.textContent = this.name(player);
        side.el.style.setProperty('--color', DW.SKINS[player].fill);
        side.total.textContent = battle.settled ? String(sum) : '';
        side.total.classList.toggle('is-winner', battle.settled && won);
      }
      this.verdict.textContent = battle.settled ? battle.verdict : '';
      this.verdict.classList.toggle('is-won', battle.settled && battle.success);
      this.verdict.classList.toggle('is-lost', battle.settled && !battle.success);
    }

    /** Paints the dice of a throw: packs of four, two to a row, tumbling until they settle one after another. */
    draw(battle, now) {
      const scale = this.density();
      for (const [index, rolls, player] of [[0, battle.attackRolls, battle.attacker], [1, battle.defendRolls, battle.defender]]) {
        const el = this.sides[index].dice;
        const { width, a } = this.measure(el);
        const height = this.rows * rowHeight(a) + 2;
        if (el.width !== Math.round(width * scale) || el.height !== Math.round(height * scale)) {
          el.width = Math.round(width * scale);
          el.height = Math.round(height * scale);
        }
        const ctx = el.getContext('2d');
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.clearRect(0, 0, width, height);

        const packs = Math.ceil(rolls.length / 4);
        const packWidth = DW.PACK_WIDTH * a;
        const gap = 1.6 * a;
        const elapsed = Math.max(0, now - battle.start);
        const progress = Math.min(1, elapsed / battle.rollMs);
        const spin = Math.floor(elapsed / 70);
        const used = Math.ceil(packs / 2);                    // rows of two packs this throw needs
        const top = (this.rows - used) * rowHeight(a) / 2;    // a shorter throw sits in the middle of the room
        for (let p = 0; p < packs; p++) {
          const row = Math.floor(p / 2);                     // two packs to a row, read from the top
          const across = Math.min(2, packs - row * 2);       // packs in this row
          const left = (width - (across * packWidth + (across - 1) * gap)) / 2 + (p % 2) * (packWidth + gap);
          const ground = top + 2 + (DW.PACK_HEIGHT / 2 - 0.5) * a + row * rowHeight(a);
          const faces = rolls.slice(p * 4, p * 4 + 4).map((final, k) => {
            const settle = 0.4 + 0.55 * (p * 4 + k + 1) / rolls.length;
            return battle.settled || progress >= settle ? final : 1 + ((k * 7 + spin * (3 + k)) % 6);
          });
          DW.drawPack(ctx, left + packWidth / 2, ground, a, faces, DW.SKINS[player], scale);
        }
      }
    }

    /** The log, newest throw first, rebuilt from what has been remembered. Your own throws stand out. */
    renderLog(entries, me) {
      const list = this.list;
      const scrolled = list.scrollTop;
      list.innerHTML = '';
      for (const entry of entries) {
        const item = document.createElement('li');
        item.className = 'log__item' + (entry.attacker === me || entry.defender === me ? ' is-yours' : '');
        item.innerHTML =
          '<span class="log__who">' + dot(entry.attacker) + '<b class="log__from"></b>' +
          '<span class="log__arrow" aria-hidden="true">→</span>' + dot(entry.defender) + '<b class="log__to"></b></span>' +
          '<span class="log__score"><b class="log__attack"></b>:<b class="log__defend"></b></span>' +
          '<span class="log__tail"></span>';
        item.querySelector('.log__from').textContent = this.name(entry.attacker);
        item.querySelector('.log__to').textContent = this.name(entry.defender);
        item.querySelector('.log__attack').textContent = entry.attackSum;
        item.querySelector('.log__attack').className = entry.success ? 'log__attack is-winner' : 'log__attack is-loser';
        item.querySelector('.log__defend').textContent = entry.defendSum;
        item.querySelector('.log__defend').className = entry.success ? 'log__defend is-loser' : 'log__defend is-winner';
        const tail = item.querySelector('.log__tail');
        tail.textContent = t('log.dice', { attack: entry.attack, defend: entry.defend }) + ' · ';
        const word = document.createElement('b');
        word.className = entry.success ? 'is-won' : 'is-lost';
        word.textContent = t(entry.success ? 'log.taken' : 'log.held');
        tail.appendChild(word);
        list.appendChild(item);
      }
      this.empty.hidden = entries.length > 0;
      list.scrollTop = scrolled;
    }
  }

  return { Table };
});
