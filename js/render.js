/* Dice Wars — canvas drawing: the island, the dice standing on it and the highlights. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.DW = Object.assign(root.DW || {}, factory(root.DW));
})(typeof self !== 'undefined' ? self : this, function (DW) {
  'use strict';

  const SQRT3 = DW.SQRT3;
  const CORNERS = DW.CORNERS;
  const DIRS = DW.DIRS;
  const MAP_TERRITORIES = DW.MAP_TERRITORIES;   // how many territories an island has unless another number is chosen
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
    top: mix(hex, 0.82),            // the lit top face of a die
    left: mix(hex, 0.42),
    leftShade: mix(hex, 0.16),
    right: mix(hex, -0.2),
    rightShade: mix(hex, -0.46),
    pip: mix(hex, -0.62),
    ink: (0.299 * channel(hex, 1) + 0.587 * channel(hex, 3) + 0.114 * channel(hex, 5)) / 255 > 0.6 ? '#14202b' : '#ffffff',
  }));

  // Pip positions for each die face on a 3x3 grid (0 = top left, 8 = bottom right).
  const PIPS = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
  // The values on the two side faces a viewer sees when a die shows `top` on top.
  const SIDES = [null, [2, 3], [6, 3], [2, 6], [2, 1], [1, 3], [5, 3]];

  // A pack of up to four dice set out on the ground. Each list is in drawing order,
  // furthest first, as steps of (K * a, K * a / 2) along the two edges of the top face.
  const K = 1.3;
  const PACKS = [[[0, 0]], [[-1, 0], [1, 0]], [[-1, 0], [1, 0], [0, 0.5]], [[0, -0.5], [-1, 0], [1, 0], [0, 0.5]]];
  const PACK_WIDTH = 2 * (K + 1);      // in units of `a`, the half-width of one die
  const PACK_HEIGHT = K + 2;            // from the top corner of the far die to the bottom of the near one
  const DIE_SPAN = 1.46;                // how many hexagon widths a pack of four spans on the board
  // How far a tower reaches above, and its number tag below, the centre of its
  // hexagon, in units of `a`. Above, that is one pack for every four dice, each
  // resting on the one below.
  const TOP_PACK = K / 2 + 0.5 - 0.2;
  const BELOW = K / 2 + 1.5 + 0.2;
  // Hexagon-size units allotted beyond the land, either way, for the dice and
  // their tags when a full tower is three packs tall, and how much a further
  // pack takes: `a` is a little over half the hexagon size.
  const SPAN = 1.75;
  const SPAN_A_PACK = 0.55;
  // How far the island may be enlarged on the board: to six times a fit of the whole of it. How far it may be
  // shrunk is each island's own (`least`): to the whole of it, and on an island smaller than the board no
  // further than keeps its territories the size they are on every island.
  const ZOOM_MOST = 6;
// On a touch screen the island opens filling the board it is given, as far as
// this much larger than a fit of the whole island, and no further than keeps
// every die and number tag on the board.
const FILL_MOST = 1.3;

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  const trace = (ctx, points) => {
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    ctx.closePath();
  };

  /**
   * Paints one die seen from above and in front, so that its top face and the two
   * side faces towards the viewer all show, each with its own pips. (cx, cy) is
   * the centre of the top face and `a` half the die's width.
   */
  function paintCube(ctx, cx, cy, a, skin, top) {
    const h = a;                                     // a cube's side faces are as tall as half its width
    const L = [cx - a, cy];
    const B = [cx, cy - a / 2];
    const R = [cx + a, cy];
    const F = [cx, cy + a / 2];
    const Fl = [cx, cy + a / 2 + h];
    const Ll = [cx - a, cy + h];
    const Rl = [cx + a, cy + h];
    const sideFill = (from, to) => {
      const gradient = ctx.createLinearGradient(0, cy, 0, cy + a / 2 + h);
      gradient.addColorStop(0, from);
      gradient.addColorStop(1, to);
      return gradient;
    };

    trace(ctx, [L, F, Fl, Ll]);
    ctx.fillStyle = sideFill(skin.left, skin.leftShade);
    ctx.fill();
    trace(ctx, [F, R, Rl, Fl]);
    ctx.fillStyle = sideFill(skin.right, skin.rightShade);
    ctx.fill();
    trace(ctx, [B, R, F, L]);
    ctx.fillStyle = skin.top;
    ctx.fill();

    // Pips are circles lying on their face, so they draw as squashed ellipses.
    ctx.fillStyle = skin.pip;
    const r = a * 0.115;
    const col = (i) => ((i % 3) - 1) * 0.27;
    const row = (i) => (Math.floor(i / 3) - 1) * 0.27;
    const sides = SIDES[top] || [0, 0];
    for (const i of PIPS[top] || []) {
      ctx.beginPath();
      ctx.ellipse(cx + (col(i) - row(i)) * a, cy + (col(i) + row(i)) * a / 2, r * 1.264, r * 0.632, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const i of PIPS[sides[0]] || []) {
      const p = 0.5 + col(i);
      ctx.beginPath();
      ctx.ellipse(L[0] + p * a, L[1] + p * a / 2 + (0.5 + row(i)) * h, r * 1.203, r * 0.744, 58.3 * Math.PI / 180, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const i of PIPS[sides[1]] || []) {
      const p = 0.5 + col(i);
      ctx.beginPath();
      ctx.ellipse(F[0] + p * a, F[1] - p * a / 2 + (0.5 + row(i)) * h, r * 1.203, r * 0.744, 121.7 * Math.PI / 180, 0, Math.PI * 2);
      ctx.fill();
    }

    // Edges: light where the top face meets the sky, dark where faces meet.
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(0.6, a * 0.07);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.beginPath();
    ctx.moveTo(L[0], L[1]);
    ctx.lineTo(B[0], B[1]);
    ctx.lineTo(R[0], R[1]);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.32)';
    trace(ctx, [L, F, R]);
    ctx.stroke();
    trace(ctx, [L, F, Fl, Ll]);
    ctx.stroke();
    trace(ctx, [F, R, Rl, Fl]);
    ctx.stroke();
  }

  const cubeCache = new Map();

  /**
   * The sprites painted at a resolution, in a cache that keeps to the last two
   * resolutions asked for: as the island is enlarged, dice and tags are painted
   * again at the size they are shown at, and the ones before are let go.
   */
  function spritesAt(cache, scale) {
    let sprites = cache.get(scale);
    if (!sprites) {
      if (cache.size >= 2) cache.delete(cache.keys().next().value);
      sprites = new Map();
      cache.set(scale, sprites);
    }
    return sprites;
  }

  /** Draws one die with its top face centred on (x, y). Dice are painted once and reused, at the size they are shown at. */
  function drawCube(ctx, x, y, a, skin, top, scale, art) {
    const size = art || a;
    const sprites = spritesAt(cubeCache, scale);
    const key = skin.fill + '|' + top + '|' + Math.round(size * 4);
    let sprite = sprites.get(key);
    if (!sprite) {
      const px = Math.round(size * 4) / 4;
      const side = px * 2 + 2;
      sprite = document.createElement('canvas');
      sprite.width = Math.ceil(side * scale);
      sprite.height = Math.ceil(side * scale);
      const paint = sprite.getContext('2d');
      paint.scale(scale, scale);
      paintCube(paint, px + 1, px / 2 + 1, px, skin, top);
      sprites.set(key, sprite);
    }
    const side = a * 2 + 2;
    ctx.drawImage(sprite, x - a - 1, y - a / 2 - 1, side, side);
  }

  /**
   * Draws one to four dice as a pack on the ground around (cx, cy), the centre of
   * the pack's footprint, lifting them by `rise` pixels. `faces` holds the value
   * each die shows on top. Where each die was drawn is appended to `out`.
   */
  function drawPack(ctx, cx, cy, a, faces, skin, scale, rise = 0, art, out) {
    const step = K * a;
    const slots = PACKS[faces.length - 1];
    for (let i = 0; i < slots.length; i++) {
      const x = cx + slots[i][0] * step;
      const y = cy + slots[i][1] * step - rise;
      if (out) out.push([x, y, a]);
      drawCube(ctx, x, y, a, skin, faces[i] || 0, scale, art);
    }
  }

  /** Whether a point lies on a die whose top face is centred at (cx, cy): on that face or on the two below it. */
  function onDie(px, py, cx, cy, a) {
    const dx = Math.abs(px - cx);
    if (dx > a) return false;
    const dy = py - cy;
    if (dx / a + Math.abs(dy) / (a / 2) <= 1) return true;        // top face
    return dy >= (a - dx) / 2 && dy <= (a - dx) / 2 + a;          // the side faces towards the viewer
  }

  const tagCache = new Map();

  /** How many dice a tower holds, on a dark tag with a rim in the owner's colour. */
  function drawTag(ctx, x, y, text, rim, font, scale) {
    const sprites = spritesAt(tagCache, scale);
    const key = text + '|' + rim + '|' + font;
    let tag = sprites.get(key);
    if (!tag) {
      const weight = '700 ' + font + 'px ' + FONT;
      const probe = document.createElement('canvas').getContext('2d');
      probe.font = weight;
      const w = Math.ceil((probe.measureText(text).width || font * 0.6) + font * 0.8);
      const h = Math.round(font * 1.2) + 3;
      const sprite = document.createElement('canvas');
      sprite.width = Math.ceil(w * scale);
      sprite.height = Math.ceil(h * scale);
      const paint = sprite.getContext('2d');
      paint.scale(scale, scale);
      roundRect(paint, 0.5, 0.5, w - 1, h - 1, (h - 1) / 2);
      paint.fillStyle = 'rgba(6, 16, 26, 0.88)';
      paint.fill();
      paint.lineWidth = 1;
      paint.strokeStyle = rim;
      paint.stroke();
      paint.fillStyle = '#ffffff';
      paint.font = weight;
      paint.textAlign = 'center';
      paint.textBaseline = 'middle';
      paint.fillText(text, w / 2, h / 2 + 0.5);
      tag = { sprite, w, h };
      sprites.set(key, tag);
    }
    ctx.drawImage(tag.sprite, x - tag.w / 2, y, tag.w, tag.h);
    return tag;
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
      this.stacks = [];            // where each dice tower was last drawn, for hit testing
      this.w = 0;
      this.h = 0;
      this.dpr = 1;
      this.cover = 0;              // height hidden behind a menu sheet, for the island to keep clear of
      this.covered = -1;
      this.aside = 0;              // width hidden behind a sheet at the side of the board
      this.asided = -1;
      this.a = 6;                  // half the width of one die on this board
      this.font = 11;              // size of the number tags
      this.keepClear = null;       // a patch of the board the island stays out of: where the score is
      this.paintOrder = [];
      this.packs = 3;              // packs in the game's tallest possible tower
      this.above = 2 + TOP_PACK;   // how far it reaches above its hexagon's centre, in units of `a`
      this.span = SPAN;            // and the room kept beyond the land for it and its tags
      this.cx = 0;                 // the centre of the part of the board not hidden behind a sheet,
      this.cy = 0;                 // about which the island is fitted and then enlarged
      this.zoom = 1;               // how much larger than the fit the island is shown
      this.panX = 0;               // and how far it is moved from the middle, in board pixels
      this.panY = 0;
      this.frame = [0, 0, 0, 0];   // the fitted island's extent, dice and tags included
      this.fillZoom = 1;           // how large the island would be to fill the board in one direction at least
      this.fill = false;           // to open on the island filling the board, as on a touch screen
      this.native = 1;             // how much larger than a fit of it the island is drawn for its hexagons to be the size they keep on every island
      this.least = 1;              // the least zoom allowed: the whole island, a small one no smaller than at its own size
      this.dirty = false;          // the island wants repainting at the view in hand
    }

    setGame(game) {
      this.game = game;
      this.stacks.length = 0;     // cached hit boxes belonged to the old map
      this.landCells = [];
      for (let cell = 0; cell < game.map.size; cell++) if (game.map.land[cell]) this.landCells.push(cell);
      // A full tower has a pack for every four dice the game lets a territory hold.
      this.packs = Math.ceil(game.maxDice / 4);
      this.above = this.packs - 1 + TOP_PACK;
      this.span = SPAN + (this.packs - 3) * SPAN_A_PACK;
      // Towers further down the board are drawn later, so they overlap the ones behind them.
      const cellOf = (territory) => territory.centre;
      this.paintOrder = game.territories.slice().sort((p, q) => cellOf(p) - cellOf(q));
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
      // Even on a low-density screen the board is drawn at twice the resolution:
      // the dice are small and their pips need it.
      const dpr = Math.min(3, Math.max(2, window.devicePixelRatio || 1));
      if (w === this.w && h === this.h && dpr === this.dpr && this.cover === this.covered && this.aside === this.asided) return;
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      this.covered = this.cover;
      this.asided = this.aside;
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
      const boxH = maxY - minY + 2 * this.span;       // and room around the land for the dice and their number tags
      const wide = this.w - this.aside;                 // the part of the board not hidden behind a menu
      const room = Math.max(80, this.h - this.cover);
      this.cx = wide / 2;                               // the island is fitted about the middle of what is left
      this.cy = room / 2;
      this.zoom = 1;                                    // and laid out as it is when it fits
      this.panX = 0;
      this.panY = 0;
      this.margin = margin;
      this.centres = new Float64Array(map.size * 2);
      const place = (s) => {
        this.s = s;
        // A pack of four is appreciably wider than the hexagon its tower stands
        // on: territories hold several hexagons, so there is land to spare around it.
        // The least a die or its number is drawn at holds on the board as the
        // island opens, not on the island fitted whole: one with more territories
        // than usual opens enlarged, and is not drawn coarser for that.
        this.a = Math.max(3.1 / this.native, s * SQRT3 * DIE_SPAN / PACK_WIDTH);
        this.font = Math.max(9.5 / this.native, Math.min(14 / this.native, s * 0.62));
        // A tower reaches further below its hexagon than above it, since its
        // number tag sits in front of the dice: the island is raised by the
        // difference, so that the tags stay on the board.
        const span = this.span;
        const sag = Math.max(0, (BELOW * this.a + 2 + this.tagHeight() + 3) - span * s);
        for (let cell = 0; cell < map.size; cell++) {
          this.centres[cell * 2] = this.cx - s * (minX + maxX) / 2 + s * map.xy[cell * 2];
          this.centres[cell * 2 + 1] = (room - sag) / 2 - s * (minY + maxY) / 2 + s * map.xy[cell * 2 + 1];
        }
      };
      const across = (wide - margin * 2) / boxW;       // the size the island would be to lie across the board
      const down = (room - margin * 2) / boxH;          // and to lie down it
      const fitted = Math.max(2, Math.min(across, down, 34));
      // Every territory of every island is of the same number of cells, so an island's land takes about
      // the room of the square root of the number of its territories. A hexagon is as large as where an
      // island of the usual number of territories of the same kind fits the board, and keeps that size
      // on every island: one with fewer territories lies whole on the board with sea about it, one with
      // more reaches beyond the board, to be moved about. Neither is drawn to fit.
      const k = Math.sqrt(MAP_TERRITORIES / Math.max(1, this.game.territories.length));
      const usual = Math.max(2, Math.min((wide - margin * 2) / ((boxW - SQRT3) * k + SQRT3), (room - margin * 2) / ((boxH - 2 * this.span) * k + 2 * this.span), 34));
      this.native = usual / fitted;
      this.least = Math.min(1, this.native);
      const tooLarge = this.native > 1;
      let s = fitted;
      // Should the island, dice and all, reach under the score in the board's
      // corner, it comes down out of its way, as it opens rather than fitted
      // whole. Where the number tags would then leave the board, the island
      // shrinks until there is room; should none turn up, it comes down as far
      // as the tags allow and no further. An island too large for the board has
      // no room to make that way: it is not shrunk.
      this.zoom = this.native;
      const comeDown = (by) => {
        for (let cell = 0; cell < map.size; cell++) this.centres[cell * 2 + 1] += by / this.zoom;
      };
      for (let attempt = 0; attempt < 12; attempt++) {
        place(s);
        const push = this.underScore();
        if (push <= 0) break;
        const bottom = this.lowestTag();
        if (push <= (room - margin) - bottom) {
          comeDown(push);
          break;
        }
        if (attempt === 11 || tooLarge) {
          comeDown(Math.min(push, room - 2 - bottom));
          break;
        }
        const short = push - ((room - margin) - bottom);    // how much too far down that would be
        s = Math.max(2, s * (room - margin * 2 - short * 2) / (room - margin * 2));
      }
      this.rim = Math.max(1.4, Math.min(3.4, s * 0.16));
      this.stacks.length = 0;     // everything moves when the scale changes
      // The island's extent, dice and tags included: what has to stay in reach when the map is moved.
      const towers = new Set(map.territories.map((territory) => territory.centre));
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const cell of this.landCells) {
        const x = this.centres[cell * 2];
        const y = this.centres[cell * 2 + 1];
        const tower = towers.has(cell);
        const reach = Math.max(SQRT3 / 2 * s, tower ? (K + 1) * this.a : 0);
        x0 = Math.min(x0, x - reach);
        x1 = Math.max(x1, x + reach);
        y0 = Math.min(y0, y - s - (tower ? this.above * this.a : 0));
        y1 = Math.max(y1, y + s, tower ? y + BELOW * this.a + 2 + this.tagHeight() : y);
      }
      this.frame = [x0, y0, x1, y1];
      // How much larger the island would be to fill the board in one direction
      // at least, as far as the whole of it, dice and tags included, still lies
      // between the board's margins.
      this.fillZoom = Math.max(1, Math.min(FILL_MOST, Math.max(across, down) / fitted, (room - margin * 2) / Math.max(1, y1 - y0)));
      this.home();
    }

    /**
     * A point of the fitted island as it stands on the board: enlarged about
     * the middle of the free board, then moved by the pan.
     */
    onBoard(x, y) {
      return [(x - this.cx) * this.zoom + this.cx + this.panX, (y - this.cy) * this.zoom + this.cy + this.panY];
    }

    /** The other way round: a point of the board, on the fitted island. */
    offBoard(px, py) {
      return [(px - this.cx - this.panX) / this.zoom + this.cx, (py - this.cy - this.panY) / this.zoom + this.cy];
    }

    /** The transform that shows the fitted island as the board has it, for a context working in board pixels. */
    lens() {
      const { dpr, zoom, cx, cy, panX, panY } = this;
      return [dpr * zoom, 0, 0, dpr * zoom, dpr * (cx + panX - cx * zoom), dpr * (cy + panY - cy * zoom)];
    }

    /**
     * The view the board opens on: the island at the size its hexagons keep on
     * every island, whole where that leaves it smaller than the board and
     * reaching beyond the board where it does not; or on a touch screen in
     * play, as much of the board as it can fill. It comes down out from under
     * the score as far as the room below it allows, down to the board's edge.
     */
    home() {
      this.zoom = this.fill ? Math.max(this.native, this.fillZoom) : this.native;
      this.panX = 0;
      this.panY = Math.max(0, Math.min(this.underScore(), (this.h - this.cover - 2) - this.lowestTag()));
      this.settle();
    }

    /** Shows the island enlarged `zoom` times and moved by (panX, panY), as far as the board allows. */
    look(zoom, panX, panY) {
      this.zoom = Math.min(ZOOM_MOST, Math.max(this.least, zoom));
      this.panX = panX;
      this.panY = panY;
      this.settle();
    }

    /** Enlarges the island `factor` times more about a point of the board. Returns whether it could. */
    zoomBy(factor, px, py) {
      const zoom = Math.min(ZOOM_MOST, Math.max(this.least, this.zoom * factor));
      if (zoom === this.zoom) return false;
      const k = zoom / this.zoom;
      this.panX = px - this.cx - (px - this.cx - this.panX) * k;
      this.panY = py - this.cy - (py - this.cy - this.panY) * k;
      this.zoom = zoom;
      this.settle();
      return true;
    }

    /** Moves the island on the board. */
    moveBy(dx, dy) {
      this.look(this.zoom, this.panX + dx, this.panY + dy);
    }

    /**
     * Keeps the island from being moved out of reach: an island smaller than
     * the board stays on it whole, a larger one keeps a third of the smaller
     * of the two in view either way. The island is repainted at the next frame.
     */
    settle() {
      const slide = (from, to, span) => {
        const size = to - from;
        const least = Math.min(span, size) / 3;
        const low = size <= span ? 0 : least - size;
        const high = size <= span ? span - size : span - least;
        return from < low ? low - from : from > high ? high - from : 0;
      };
      const [x0, y0, x1, y1] = this.frame;
      const [left, top] = this.onBoard(x0, y0);
      const [right, bottom] = this.onBoard(x1, y1);
      this.panX += slide(left, right, this.w - this.aside);
      this.panY += slide(top, bottom, this.h - this.cover);
      this.dirty = true;
    }

    /**
     * The island as it stands on the board: the size a hexagon is drawn at,
     * and where the centre of the map's first cell lies.
     */
    pose() {
      const [x, y] = this.onBoard(this.centres[0], this.centres[1]);
      return { size: this.s * this.zoom, x, y };
    }

    /** Shows the island as `pose` has it, as far as the limits on enlarging allow. */
    adopt(pose) {
      const zoom = Math.min(ZOOM_MOST, Math.max(this.least, pose.size / this.s));
      this.look(zoom, pose.x - (this.centres[0] - this.cx) * zoom - this.cx, pose.y - (this.centres[1] - this.cy) * zoom - this.cy);
    }

    /**
     * A patch of the board, in CSS pixels, that the island is kept clear of:
     * the score in its corner. The island stays where the player has put it, as
     * long as the board and the room hidden behind a sheet are as they were.
     */
    keepClearOf(box) {
      const same = (a, b) => Boolean(a) === Boolean(b) && (!a || ['left', 'top', 'right', 'bottom'].every((side) => a[side] === b[side]));
      if (same(this.keepClear, box)) return;
      const kept = this.game && this.cover === this.covered && this.aside === this.asided ? this.pose() : null;
      this.keepClear = box;
      this.w = 0;                 // forces a fresh layout, which may fit the island a little differently
      this.resize();
      if (kept) this.adopt(kept);   // so the island is brought back to where it stood
    }

    tagHeight() {
      return Math.round(this.font * 1.2) + 3;
    }

    /** Where the lowest number tag ends on the board: it has to stay on it. */
    lowestTag() {
      let bottom = 0;
      for (const territory of this.game.territories) {
        const [, y] = this.onBoard(this.centres[territory.centre * 2], this.centres[territory.centre * 2 + 1]);
        bottom = Math.max(bottom, y + (BELOW * this.a + 2 + this.tagHeight()) * this.zoom);
      }
      return bottom;
    }

    /**
     * How far the island has to come down for its land, and the tallest tower
     * that may stand on it, to clear the patch kept clear; 0 if they already do.
     */
    underScore() {
      const box = this.keepClear;
      if (!box) return 0;
      const { a } = this;
      const s = this.s * this.zoom;
      const centres = new Set(this.game.territories.map((territory) => territory.centre));
      let push = 0;
      for (const cell of this.landCells) {
        const [x, y] = this.onBoard(this.centres[cell * 2], this.centres[cell * 2 + 1]);
        if (x + SQRT3 / 2 * s <= box.left || x - SQRT3 / 2 * s >= box.right || y + s <= box.top) continue;
        const top = y - s - (centres.has(cell) ? this.above * a * this.zoom : 0);
        push = Math.max(push, box.bottom + 4 - top);
      }
      return push;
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

    /**
     * The island without dice or highlights, cached until ownership changes
     * or the view does. It is painted at the view in hand, so that it stays
     * sharp however far the island is enlarged.
     */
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

      ctx.setTransform(...this.lens());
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
      this.dirty = false;
    }

    /**
     * One territory's dice: packs of four, the second and third resting on the
     * ones below, with the count on a tag in front. A freshly placed die pops in.
     */
    drawTower(ctx, territory, now, pops) {
      const { game } = this;
      const id = territory.id;
      const count = game.dice[id];
      const cell = territory.centre;
      // However far the island is shrunk to be seen whole, a die is never drawn
      // smaller than it need be, nor its number.
      const base = Math.max(this.a, 3.1 / this.zoom);
      const font = Math.max(this.font, 9.5 / this.zoom);
      let a = base;
      const born = pops[id];
      if (born != null) {
        const age = (now - born) / 240;
        if (age >= 0 && age < 1) a *= 1 + 0.3 * Math.sin(Math.PI * age);
      }
      const x = this.centres[cell * 2];
      const y = this.centres[cell * 2 + 1] + base * 0.2;
      const skin = SKINS[game.owner[id]];
      const shown = Math.min(6, count);
      // Dice are painted at the size they are seen at, in steps of a quarter of the enlargement, so that few are painted.
      const scale = this.dpr * Math.ceil(this.zoom * 4) / 4;
      const cubes = [];             // [x, y, half-width] of every die, for hit testing
      for (let left = count, rise = 0; left > 0; left -= 4, rise += a) {
        drawPack(ctx, x, y, a, new Array(Math.min(4, left)).fill(shown), skin, scale, rise, base, cubes);
      }

      const front = y + (K / 2 + 1.5) * base;          // the bottom corner of the nearest die
      const half = (K + 1) * a;
      const top = y - (Math.ceil(count / 4) - 1 + K / 2 + 0.5) * a;
      this.stacks.push({
        id,
        x: x - half,
        y: top,
        w: half * 2,
        h: front + 2 - top,
        cubes,
        label: { x, y: front + 2, text: String(count), rim: skin.rim, font, scale },   // its number, drawn once every tower's dice are
        tag: null,
      });
    }

    /** One frame: island, highlights and dice, as the board has the island. */
    draw(view, now) {
      const ctx = this.ctx;
      const { game, w, h } = this;
      if (!game) return;
      if (this.dirty) this.paintTerrain();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.drawImage(this.terrain, 0, 0, w, h);
      this.stacks.length = 0;
      ctx.setTransform(...this.lens());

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

      for (const territory of this.paintOrder) this.drawTower(ctx, territory, now, view.pops);
      // Every number is drawn once every tower's dice are, so that none of them
      // is hidden behind a tower standing in front of it.
      for (const tower of this.stacks) {
        const label = tower.label;
        const tag = drawTag(ctx, label.x, label.y, label.text, label.rim, label.font, label.scale);
        tower.tag = { x: label.x - tag.w / 2, y: label.y, w: tag.w, h: tag.h };
        tower.h = label.y + tag.h - tower.y;
      }
    }

    /** Which territory (dice and number tag included) is under a point of the board, in board pixels. */
    territoryAt(px, py) {
      const game = this.game;
      if (!game) return -1;
      const { map } = game;
      const [px0, py0] = this.offBoard(px, py);        // the point, on the fitted island, where dice and cells are laid out
      px = px0;
      py = py0;
      for (let i = this.stacks.length - 1; i >= 0; i--) {
        const tag = this.stacks[i].tag;                 // the numbers lie over every tower, so they answer first
        if (px >= tag.x && px <= tag.x + tag.w && py >= tag.y && py <= tag.y + tag.h) return this.stacks[i].id;
      }
      for (let i = this.stacks.length - 1; i >= 0; i--) {
        const tower = this.stacks[i];                   // then the dice, towers drawn later being nearer
        if (px < tower.x || px > tower.x + tower.w || py < tower.y || py > tower.y + tower.h) continue;
        if (tower.cubes.some((die) => onDie(px, py, die[0], die[1], die[2]))) return tower.id;
      }
      const [q, r] = hexRound((SQRT3 / 3 * (px - this.centres[0]) - (py - this.centres[1]) / 3) / this.s, (2 / 3 * (py - this.centres[1])) / this.s);
      const col = q + (r - (r & 1)) / 2;
      const row = r;
      if (col < 0 || row < 0 || col >= map.cols || row >= map.rows) return -1;
      const cell = row * map.cols + col;
      return map.land[cell] ? map.cellOwner[cell] : -1;
    }
  }

  return { Renderer, SKINS, COLORS, drawPack, PACK_WIDTH, PACK_HEIGHT };
});
