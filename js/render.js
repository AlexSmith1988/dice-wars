/* Dice Wars — canvas drawing: the island, dice stacks, highlights and the battle overlay. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.DW = Object.assign(root.DW || {}, factory(root.DW));
})(typeof self !== 'undefined' ? self : this, function (DW) {
  'use strict';

  const SQRT3 = DW.SQRT3;
  const CORNERS = DW.CORNERS;
  const DIRS = DW.DIRS;
  const FONT = 'system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  const COLORS = ['#8f6fd8', '#f0a23a', '#46b37b', '#e86a9c', '#4ea8e8', '#e9c845', '#e0554f', '#a4c23c'];

  const channel = (hex, at) => parseInt(hex.slice(at, at + 2), 16);

  /** Blends a colour towards black (amount < 0) or white (amount > 0). */
  function mix(hex, amount) {
    const target = amount < 0 ? 0 : 255;
    const k = Math.abs(amount);
    return 'rgb(' + [1, 3, 5].map((at) => Math.round(channel(hex, at) + (target - channel(hex, at)) * k)).join(',') + ')';
  }

  const SKINS = COLORS.map((hex) => ({
    fill: hex,
    rim: mix(hex, -0.5),
    face: mix(hex, 0.8),
    side: mix(hex, -0.25),
    pip: mix(hex, -0.6),
    ink: (0.299 * channel(hex, 1) + 0.587 * channel(hex, 3) + 0.114 * channel(hex, 5)) / 255 > 0.6 ? '#14202b' : '#ffffff',
  }));

  // Pip positions for each die face on a 3x3 grid (0 = top left, 8 = bottom right).
  const PIPS = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /** A die seen from slightly above: x and y are the top-left of its face. */
  function drawDie(ctx, x, y, size, skin, face) {
    const depth = size * 0.26;
    roundRect(ctx, x, y, size, size + depth, size * 0.22);
    ctx.fillStyle = skin.side;
    ctx.fill();
    roundRect(ctx, x, y, size, size, size * 0.22);
    ctx.fillStyle = skin.face;
    ctx.fill();
    if (!face) return;
    ctx.fillStyle = skin.pip;
    const radius = size * 0.085;
    for (const at of PIPS[face]) {
      ctx.beginPath();
      ctx.arc(x + size * (0.5 + ((at % 3) - 1) * 0.25), y + size * (0.5 + (Math.floor(at / 3) - 1) * 0.25), radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Rounds axial hexagon coordinates to the nearest cell. */
  function hexRound(x, z) {
    const y = -x - z;
    let rx = Math.round(x);
    let ry = Math.round(y);
    let rz = Math.round(z);
    const dx = Math.abs(rx - x);
    const dy = Math.abs(ry - y);
    const dz = Math.abs(rz - z);
    if (dx > dy && dx > dz) rx = -ry - rz;
    else if (dy > dz) ry = -rx - rz;
    else rz = -rx - ry;
    return [rx, rz];
  }

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.terrain = document.createElement('canvas');
      this.game = null;
      this.stacks = [];            // where each dice stack was last drawn, for hit testing
      this.w = 0;
      this.h = 0;
      this.dpr = 1;
    }

    setGame(game) {
      this.game = game;
      this.stacks.length = 0;     // cached hit boxes belonged to the old map
      this.landCells = [];
      for (let cell = 0; cell < game.map.size; cell++) if (game.map.land[cell]) this.landCells.push(cell);
      this.w = 0;                  // force a relayout
      this.resize();
    }

    /** Redraws the cached island. Call when territories change hands. */
    invalidate() {
      if (this.game) this.paintTerrain();
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      if (w === this.w && h === this.h && dpr === this.dpr) return;
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      for (const layer of [this.canvas, this.terrain]) {
        layer.width = Math.round(w * dpr);
        layer.height = Math.round(h * dpr);
      }
      if (this.game) {
        this.layout();
        this.paintTerrain();
      }
    }

    layout() {
      const { map } = this.game;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const cell of this.landCells) {
        minX = Math.min(minX, map.xy[cell * 2]);
        maxX = Math.max(maxX, map.xy[cell * 2]);
        minY = Math.min(minY, map.xy[cell * 2 + 1]);
        maxY = Math.max(maxY, map.xy[cell * 2 + 1]);
      }
      const margin = Math.max(10, Math.min(this.w, this.h) * 0.04);
      const boxW = maxX - minX + SQRT3;                 // hexagon-size units
      const boxH = maxY - minY + 2 + 4.6;               // extra head room for tall dice stacks
      const s = Math.min((this.w - margin * 2) / boxW, (this.h - margin * 2) / boxH, 34);
      this.s = s;
      this.centres = new Float64Array(map.size * 2);
      for (let cell = 0; cell < map.size; cell++) {
        this.centres[cell * 2] = this.w / 2 - s * (minX + maxX) / 2 + s * map.xy[cell * 2];
        this.centres[cell * 2 + 1] = this.h / 2 - s * (minY + maxY) / 2 + s * map.xy[cell * 2 + 1];
      }
      this.die = Math.max(7, Math.min(44, s * SQRT3 * 0.92));
      this.rim = Math.max(1.4, Math.min(3.4, s * 0.16));
      this.stacks.length = 0;     // everything moves when the scale changes
    }

    corner(cell, k, grow) {
      return [this.centres[cell * 2] + this.s * grow * CORNERS[k][0], this.centres[cell * 2 + 1] + this.s * grow * CORNERS[k][1]];
    }

    /** Adds the hexagons of `cells` to the current path. */
    traceCells(ctx, cells) {
      for (const cell of cells) {
        const [x, y] = this.corner(cell, 0, 1.02);
        ctx.moveTo(x, y);
        for (let k = 1; k < 6; k++) {
          const [cx, cy] = this.corner(cell, k, 1.02);
          ctx.lineTo(cx, cy);
        }
        ctx.closePath();
      }
    }

    /**
     * Adds a territory's outline to the current path: one segment for every
     * hexagon edge that looks out of the territory. Pass null for the whole coast.
     */
    traceBorder(ctx, id) {
      const { map } = this.game;
      const edges = (cell, outside) => {
        for (let k = 0; k < 6; k++) {
          const n = map.nbr[cell * 6 + k];
          if (!outside(n)) continue;
          const [a, b] = DIRS[k].edge;
          const [ax, ay] = this.corner(cell, a, 1);
          const [bx, by] = this.corner(cell, b, 1);
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
        }
      };
      if (id == null) {
        for (const cell of this.landCells) edges(cell, (n) => n < 0 || !map.land[n]);
      } else {
        for (const cell of this.game.territories[id].cells) edges(cell, (n) => n < 0 || map.cellOwner[n] !== id);
      }
    }

    outline(ctx, id, colour, width, dash) {
      ctx.save();
      ctx.beginPath();
      this.traceBorder(ctx, id);
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      if (dash) ctx.setLineDash(dash);
      ctx.stroke();
      ctx.restore();
    }

    /** The island without dice or highlights, cached until ownership changes. */
    paintTerrain() {
      const ctx = this.terrain.getContext('2d');
      const { w, h, game } = this;
      if (!game) return;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      const sea = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.8);
      sea.addColorStop(0, '#14344e');
      sea.addColorStop(1, '#0a1a28');
      ctx.fillStyle = sea;
      ctx.fillRect(0, 0, w, h);

      ctx.save();
      ctx.beginPath();
      this.traceCells(ctx, this.landCells);
      ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
      ctx.shadowBlur = this.s;
      ctx.shadowOffsetY = this.s * 0.3;
      ctx.fillStyle = '#08141f';
      ctx.fill();
      ctx.restore();

      for (const territory of game.territories) {
        ctx.beginPath();
        this.traceCells(ctx, territory.cells);
        ctx.fillStyle = SKINS[game.owner[territory.id]].fill;
        ctx.fill();
      }

      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      this.traceBorder(ctx, null);
      ctx.strokeStyle = 'rgba(5, 14, 22, 0.95)';
      ctx.lineWidth = this.rim * 1.8;
      ctx.stroke();
      ctx.restore();

      // Each territory's rim is clipped to its own shape so both sides of a
      // shared border keep their own colour.
      for (const territory of game.territories) {
        ctx.save();
        ctx.beginPath();
        this.traceCells(ctx, territory.cells);
        ctx.clip();
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();
        this.traceBorder(ctx, territory.id);
        ctx.strokeStyle = SKINS[game.owner[territory.id]].rim;
        ctx.lineWidth = this.rim * 2;
        ctx.stroke();
        ctx.restore();
      }
    }

    drawStack(ctx, id, now, pops) {
      const { game } = this;
      const count = game.dice[id];
      const cell = game.territories[id].centre;
      const x = this.centres[cell * 2];
      const y = this.centres[cell * 2 + 1];
      const full = this.die;
      const step = full * 0.42;
      const depth = full * 0.26;
      let size = full;
      const born = pops[id];
      if (born != null) {                       // a freshly placed die pops in
        const age = (now - born) / 240;
        if (age >= 0 && age < 1) size *= 1 + 0.28 * Math.sin(Math.PI * age);
      }
      const height = (count - 1) * step + size + depth;
      const bottom = y + height / 2;
      const skin = SKINS[game.owner[id]];

      ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
      ctx.beginPath();
      ctx.ellipse(x, bottom + size * 0.05, size * 0.64, size * 0.2, 0, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < count; i++) {
        drawDie(ctx, x - size / 2, bottom - depth - size - i * step, size, skin, i === count - 1 ? Math.min(6, count) : 0);
      }

      // When the dice get tiny, spell the count out.
      if (size < 17) {
        const radius = Math.max(6, size * 0.44);
        const bx = x + size * 0.66;
        const by = bottom - size * 0.14;
        ctx.fillStyle = 'rgba(8, 18, 28, 0.9)';
        ctx.beginPath();
        ctx.arc(bx, by, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold ' + Math.round(radius * 1.35) + 'px ' + FONT;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(count, bx, by + 0.5);
      }
      this.stacks.push({ id, x: x - size / 2, y: bottom - height, w: size, h: height });
    }

    /** One frame: island, highlights, dice, and the battle overlay if there is one. */
    draw(view, now, battle) {
      const ctx = this.ctx;
      const { game, w, h } = this;
      if (!game) return;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.drawImage(this.terrain, 0, 0, w, h);
      this.stacks.length = 0;

      const pulse = 0.5 + 0.5 * Math.sin(now / 170);
      if (view.hover >= 0) {
        ctx.beginPath();
        this.traceCells(ctx, game.territories[view.hover].cells);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.fill();
      }
      if (view.focus) {
        this.outline(ctx, view.focus.from, '#ffffff', this.rim * 1.5);
        this.outline(ctx, view.focus.to, '#ff6b57', this.rim * 1.5);
      }
      if (view.selected >= 0) this.outline(ctx, view.selected, 'rgba(255,255,255,' + (0.75 + 0.25 * pulse).toFixed(3) + ')', this.rim * 1.6);
      for (const id of view.targets) {
        this.outline(ctx, id, 'rgba(255,210,74,' + (0.65 + 0.35 * pulse).toFixed(3) + ')', this.rim * 1.8, [this.s * 0.4, this.s * 0.28]);
      }

      for (const territory of game.territories) this.drawStack(ctx, territory.id, now, view.pops);
      if (battle) this.drawBattle(ctx, battle, now);
    }

    drawBattle(ctx, battle, now) {
      const { w, h } = this;
      // A frame's timestamp can be a touch earlier than the moment the battle
      // started, so never let the clock run backwards.
      const elapsed = Math.max(0, now - battle.start);
      const progress = Math.min(1, elapsed / battle.rollMs);
      const appear = Math.min(1, elapsed / 160);
      ctx.fillStyle = 'rgba(4, 10, 17, ' + (0.74 * appear).toFixed(3) + ')';
      ctx.fillRect(0, 0, w, h);

      const pw = Math.min(620, w - 24);
      const ph = Math.min(220, h - 24);
      const px = (w - pw) / 2;
      const py = (h - ph) / 2;
      ctx.save();
      ctx.globalAlpha = appear;
      ctx.translate(0, (1 - appear) * 14);
      roundRect(ctx, px, py, pw, ph, 18);
      ctx.fillStyle = '#12232f';
      ctx.fill();
      ctx.strokeStyle = '#2a4a61';
      ctx.lineWidth = 1;
      ctx.stroke();

      const die = Math.max(12, Math.min(46, (pw / 2 - 48) / 8, (ph - 122) / 1.26));
      const step = die + 6;
      const rowY = py + 36;
      const sides = [
        { rolls: battle.attackRolls, skin: SKINS[battle.attacker], total: battle.attackSum, cx: px + pw * 0.27 },
        { rolls: battle.defendRolls, skin: SKINS[battle.defender], total: battle.defendSum, cx: px + pw * 0.73 },
      ];
      sides.forEach((side, i) => {
        ctx.font = 'bold 13px ' + FONT;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = side.skin.fill;
        ctx.fillText(battle.labels[i], side.cx, py + 24);
        const left = side.cx - (side.rolls.length * step - 6) / 2;
        side.rolls.forEach((final, k) => {
          const settle = 0.4 + 0.55 * (k + 1) / side.rolls.length;    // dice stop one after another
          const spin = Math.floor(elapsed / 70);
          const face = progress < settle ? 1 + ((k * 7 + spin * (3 + k)) % 6) : final;
          drawDie(ctx, left + k * step, rowY, die, side.skin, face);
        });
        if (progress < 1) return;
        const won = battle.success ? i === 0 : i === 1;
        ctx.font = 'bold ' + Math.round(die * 0.95) + 'px ' + FONT;
        ctx.textBaseline = 'middle';
        ctx.fillStyle = won ? '#ffd24a' : '#dfe8ef';
        ctx.fillText(side.total, side.cx, py + ph - 62);
      });

      if (progress >= 1) {
        ctx.font = 'bold 17px ' + FONT;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = battle.success ? '#7be3a0' : '#ff9a8a';
        ctx.fillText(battle.verdict, px + pw / 2, py + ph - 24);
      }
      ctx.restore();
    }

    /** Which territory (dice stack included) is under a point, in canvas pixels. */
    territoryAt(px, py) {
      const game = this.game;
      if (!game) return -1;
      const { map } = game;
      for (let i = this.stacks.length - 1; i >= 0; i--) {
        const box = this.stacks[i];
        if (px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h) return box.id;
      }
      const [q, r] = hexRound((SQRT3 / 3 * (px - this.centres[0]) - (py - this.centres[1]) / 3) / this.s, (2 / 3 * (py - this.centres[1])) / this.s);
      const col = q + (r - (r & 1)) / 2;
      const row = r;
      if (col < 0 || row < 0 || col >= map.cols || row >= map.rows) return -1;
      const cell = row * map.cols + col;
      return map.land[cell] ? map.cellOwner[cell] : -1;
    }
  }

  return { Renderer, SKINS, COLORS };
});
