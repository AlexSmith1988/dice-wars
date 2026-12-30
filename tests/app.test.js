'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const COLOURS = ['purple', 'orange', 'green', 'pink', 'blue', 'yellow', 'red', 'lime'];
const LOG_MAX = 300;              // throws the log keeps

/** A box on the page, with the edges a real DOMRect also carries. */
function rect(box) {
  return { left: box.left, top: box.top, right: box.left + box.width, bottom: box.top + box.height, width: box.width, height: box.height };
}

/** A copy fit for strict comparison: game objects come from the page's realm, with prototypes of its own. */
const plain = (value) => JSON.parse(JSON.stringify(value));

/** A canvas 2D context that accepts any call, so drawing code can run headlessly. */
function fakeContext() {
  const gradient = { addColorStop() {} };
  return new Proxy({}, {
    get(target, key) {
      if (key in target) return target[key];
      return () => gradient;
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  });
}

/** Just enough of a DOM element for what the game scripts touch. */
class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.handlers = {};
    this.dataset = {};
    this.attributes = {};
    this.hidden = false;
    this.disabled = false;
    this.title = '';
    this.width = 0;
    this.height = 0;
    this.style = { setProperty() {} };
    this.classes = new Set();
    this.classList = {
      add: (name) => this.classes.add(name),
      remove: (name) => this.classes.delete(name),
      contains: (name) => this.classes.has(name),
      toggle: (name, on) => (on ? this.classes.add(name) : this.classes.delete(name)),
    };
    this.scrollTop = 0;
    this.text = '';
    this.found = new Map();
  }
  get className() { return Array.from(this.classes).join(' '); }
  set className(value) { this.classes = new Set(String(value).split(/\s+/).filter(Boolean)); }
  get textContent() { return this.text; }
  set textContent(value) { this.text = String(value); this.children = []; }
  set innerHTML(value) { this.children = []; this.text = ''; this.markup = String(value); }
  get innerHTML() { return ''; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
  addEventListener(type, handler) { (this.handlers[type] || (this.handlers[type] = [])).push(handler); }
  dispatch(type, event) {
    for (const handler of this.handlers[type] || []) handler(Object.assign({ preventDefault() {} }, event));
  }
  appendChild(child) { this.children.push(child); return child; }
  querySelector(selector) { return this.query(selector)[0]; }
  querySelectorAll(selector) { return this.query(selector); }
  query(selector) {
    if (!this.found.has(selector)) {
      const count = selector === '.player__stat' || selector === '.player__stat b' ? 2 : 1;
      this.found.set(selector, Array.from({ length: count }, () => new FakeElement('b')));
    }
    return this.found.get(selector);
  }
  getBoundingClientRect() { return this.rect || rect({ left: 0, top: 0, width: 1000, height: 700 }); }
  focus() {}
  setPointerCapture() {}
  getContext() { return this.context2d || (this.context2d = fakeContext()); }
}

/**
 * Runs the page's scripts, in the order index.html lists them, inside a bare
 * fake page with a fake clock, and hands back controls for driving the game.
 */
function boot(options = {}) {
  const frames = [];
  const timers = new Map();
  const clock = { now: 0, nextId: 1 };
  const setTimer = (fn, ms) => {
    const id = clock.nextId++;
    timers.set(id, { fn, at: clock.now + ms });
    return id;
  };
  const clearTimer = (id) => { timers.delete(id); };

  const earliest = () => Array.from(timers.entries()).sort((a, b) => a[1].at - b[1].at)[0];
  const fire = ([id, timer]) => { timers.delete(id); clock.now = timer.at; timer.fn(); };

  const stored = options.stored || {};                 // what earlier visits left in the browser's storage
  const saved = new Map();                             // what this visit writes there
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  // What the markup hides (as `aria-hidden` does not) starts hidden on the fake page too.
  const hiddenAtStart = new Set();
  for (const [, , attributes] of html.matchAll(/<([a-z0-9]+)((?:\s[^>]*)?)>/gi)) {
    const id = /\bid="([^"]+)"/.exec(attributes);
    if (id && /(^|\s)hidden(?=[\s=>/]|$)/.test(attributes)) hiddenAtStart.add(id[1]);
  }
  const elements = new Map();
  const document = {
    title: '',
    documentElement: { lang: '' },
    getElementById(id) {
      if (!elements.has(id)) {
        const el = new FakeElement(id === 'board' ? 'canvas' : 'div');
        el.hidden = hiddenAtStart.has(id);
        elements.set(id, el);
      }
      return elements.get(id);
    },
    createElement: (tag) => new FakeElement(tag),
    querySelector: () => new FakeElement('meta'),
    querySelectorAll: () => [],
    addEventListener() {},
  };

  const sandbox = {
    console, document,
    setTimeout: setTimer,
    clearTimeout: clearTimer,
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    performance: { now: () => clock.now },
    navigator: { language: options.language || 'en-US' },
    localStorage: {
      getItem: (key) => (Object.hasOwn(stored, key) ? stored[key] : null),
      setItem: (key, value) => saved.set(key, value),
    },
    matchMedia: (query) => ({ matches: query === '(pointer: coarse)' ? options.touch === true : options.reducedMotion === true }),
    ResizeObserver: class { observe() {} },
    addEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  const context = vm.createContext(sandbox);

  // Where the board and the menu panel sit on the page: a desktop by default,
  // with the menu in a column beside the board. `touch` is a screen one taps.
  const boardBox = options.board || { left: 0, top: 0, width: 1008, height: 720 };
  document.getElementById('board').rect = rect(boardBox);
  document.getElementById('menu-panel').rect = rect(options.panel || { left: 1020, top: 0, width: 272, height: 720 });
  if (options.score) {                                          // the score, laid out in the board's corner
    const badge = document.getElementById('score-badge');
    badge.offsetWidth = options.score.width;
    badge.rect = rect({ left: 10, top: boardBox.top + 10, ...options.score });
  }

  const scripts = Array.from(html.matchAll(/<script src="([^"]+)"><\/script>/g), (match) => match[1]);
  assert.ok(scripts.length >= 2, 'index.html lists the game scripts');
  for (const file of scripts) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file });
  }

  return {
    context,
    clock,
    saved,
    el: (id) => document.getElementById(id),
    timers,
    /** Runs every pending timer in order, however far the clock has to move. */
    runUntilIdle(limit = 24 * 60 * 60 * 1000) {
      while (timers.size) {
        const next = earliest();
        assert.ok(next[1].at < limit, 'the game keeps making progress');
        fire(next);
      }
    },
    /** Runs the timers that fall due within the next `ms`, e.g. mid-animation. */
    advance(ms) {
      const until = clock.now + ms;
      for (let next = earliest(); next && next[1].at <= until; next = earliest()) fire(next);
      clock.now = until;
    },
    /** Paints one animation frame, optionally stamped a little in the past. */
    draw(at = clock.now) { for (const fn of frames.splice(0)) fn(at); },
  };
}

const game = (app) => app.context.diceWars.app.game;

/** The three speed buttons in the top bar, and which of them is in force. */
const speedButtons = (app) => app.el('speed').children;
const pressedSpeed = (app) => speedButtons(app).findIndex((button) => button.getAttribute('aria-pressed') === 'true');

/** A slider moved to a value, as a finger or a mouse would leave it. */
function slide(app, id, value) {
  app.el(id).value = String(value);
  app.el(id).dispatch('input');
}

/** What the throw panel shows for each side: who, in what role, and their total once the dice have settled. */
function captions(app) {
  return ['attack', 'defence'].map((side) => {
    const el = app.el('throw-' + side);
    return {
      role: el.querySelector('.throw__role').textContent,
      who: el.querySelector('.throw__who').textContent,
      total: el.querySelector('.throw__total').textContent,
    };
  });
}

/** What the log lists, top to bottom. */
function logRows(app) {
  return app.el('log-list').children.map((item) => {
    const text = (selector) => item.querySelector(selector).textContent;
    return {
      yours: item.classList.contains('is-yours'),
      from: text('.log__from'),
      to: text('.log__to'),
      attack: text('.log__attack'),
      defend: text('.log__defend'),
      tail: text('.log__tail'),
      word: item.querySelector('.log__tail').children[0].textContent,
    };
  });
}

/** The log row for a remembered throw. You are player 0; the others are named after their colours. */
function rowFor(entry, t) {
  const name = (id) => (id === 0 ? t('you') : t('color.' + COLOURS[id]));
  return {
    yours: entry.attacker === 0 || entry.defender === 0,
    from: name(entry.attacker),
    to: name(entry.defender),
    attack: String(entry.attackSum),
    defend: String(entry.defendSum),
    tail: t('log.dice', { attack: entry.attack, defend: entry.defend }) + ' · ',
    word: t(entry.success ? 'log.taken' : 'log.held'),
  };
}

/** Notes down every throw as it reaches the log, oldest first, to check the order the log lists them in. */
function followLog(app) {
  const log = app.context.diceWars.app.log;
  const order = [];
  const unshift = log.unshift;
  log.unshift = function (entry) { order.push(entry); return unshift.call(this, entry); };
  return order;
}

/** Starts games until the human gets a turn: a seven-player opening can, rarely, wipe the player out first. */
function startIntoHumanTurn(app) {
  for (let tries = 0; tries < 20; tries++) {
    app.el(tries ? 'result-again' : 'start').dispatch('click');
    app.runUntilIdle();
    if (app.context.diceWars.app.phase === 'human') return;
  }
  assert.fail('never got a turn');
}

/**
 * Plays on until it is the human's turn and an attack can be made by clicking
 * both territories. About once in a thousand games the player survives the
 * opening with a single die, has nothing to attack with and is wiped out before
 * the next turn: then another game is started and the search goes on.
 */
function humanTurnWithAttack(app) {
  for (let tries = 0; tries < 60; tries++) {
    app.runUntilIdle();
    const { context } = app;
    const state = context.diceWars;
    if (state.app.phase === 'over') {
      startIntoHumanTurn(app);                                   // knocked out: a new game, and carry on
      continue;
    }
    assert.equal(state.app.phase, 'human', 'the game comes to rest on your turn');
    const at = (id) => {
      const cell = game(app).territories[id].centre;
      return { clientX: state.renderer.centres[cell * 2], clientY: state.renderer.centres[cell * 2 + 1] };
    };
    app.draw();
    for (const from of game(app).territoriesOf(game(app).current)) {
      if (game(app).dice[from] < 2) continue;
      const to = game(app).territories[from].neighbours.find((n) => game(app).canAttack(from, n));
      if (to == null) continue;
      const fromPoint = at(from);
      const toPoint = at(to);
      // A taller tower next door can be drawn over the spot.
      if (state.renderer.territoryAt(fromPoint.clientX, fromPoint.clientY) !== from) continue;
      if (state.renderer.territoryAt(toPoint.clientX, toPoint.clientY) !== to) continue;
      return { from, to, fromPoint, toPoint };
    }
    app.el('end-turn').dispatch('click');                      // nothing to attack: pass
  }
  assert.fail('never got a usable turn');
}

/** Attacks a neighbour by clicking both territories and lets the dice roll and settle. */
function throwOnce(app) {
  const plan = humanTurnWithAttack(app);
  const board = app.el('board');
  board.dispatch('pointerdown', plan.fromPoint);
  board.dispatch('pointerdown', plan.toPoint);
  const battle = app.context.diceWars.app.battle;
  app.runUntilIdle();
  return { ...plan, battle };
}

/**
 * Lays the game out one throw from a win, on your turn: you hold every territory
 * but one, which an enemy holds with a single die, and your territory next door
 * holds a full stack. Returns the two territories' spots on the board, for clicking.
 */
function oneThrowFromWinning(app) {
  startIntoHumanTurn(app);
  const state = app.context.diceWars;
  const g = game(app);
  const me = g.current;
  const at = (id) => {
    const cell = g.territories[id].centre;
    return { clientX: state.renderer.centres[cell * 2], clientY: state.renderer.centres[cell * 2 + 1] };
  };
  const borders = [];                                               // enemy territories next to one of yours
  for (const from of g.territoriesOf(me)) {
    for (const to of g.territories[from].neighbours) if (g.owner[to] !== me) borders.push({ from, to, foe: g.owner[to] });
  }
  for (const { from, to, foe } of borders) {
    g.owner.fill(me);
    g.owner[to] = foe;
    g.dice.fill(1);
    g.dice[from] = g.maxDice;
    for (const player of g.players) g.refresh(player.id);
    state.renderer.invalidate();
    app.draw();                                                     // the towers are drawn, and with them their hit boxes
    const fromPoint = at(from);
    const toPoint = at(to);
    // A taller tower next door can be drawn over the spot.
    if (state.renderer.territoryAt(fromPoint.clientX, fromPoint.clientY) !== from) continue;
    if (state.renderer.territoryAt(toPoint.clientX, toPoint.clientY) !== to) continue;
    return { from, to, fromPoint, toPoint };
  }
  assert.fail('no enemy territory can be clicked next to one of yours');
}

test('the page boots to the menu', () => {
  const app = boot();
  const { diceWars } = app.context;
  assert.equal(diceWars.app.phase, 'menu');
  assert.equal(app.el('menu-overlay').hidden, false);
  assert.equal(app.el('side').classList.contains('is-menu'), true, 'the menu stands in the side panel');
  assert.equal(app.el('app').classList.contains('is-start'), true, 'it is the start screen, not a pause menu');
  assert.equal(app.el('menu-overlay').getAttribute('aria-modal'), 'false', 'docked beside the board, it is no dialog over the page');
  assert.equal(app.el('start').textContent, 'Start game');
  assert.equal(app.el('players-choice').children.length, 8 - 2 + 1, 'player count choices 2 to 8');
  assert.equal(app.el('players').children.length, 7 + 1, 'a chip per player plus the legend');
  assert.equal(game(app).players.length, 7, 'seven players by default');
  assert.equal(game(app).territories.length, diceWars.DW.MAP_TERRITORIES, 'and an island cut into the usual number of territories');
  assert.doesNotThrow(() => app.draw(), 'the board paints');
  assert.equal(app.timers.size, 0, 'nothing runs behind the menu');
  assert.equal(app.context.document.title, 'Dice Wars');
  // The score, in the board's corner, labelled and on show from the first moment.
  const badge = app.el('score-badge');
  assert.equal(badge.hidden, false);
  assert.equal(app.el('score-total').textContent, '0');
  assert.ok(!app.el('players').children[0].markup.includes('player__score'), 'and it is no longer on your chip');
  // The island-size slider.
  assert.equal(app.el('size').min, String(diceWars.DW.MAP_MIN_TERRITORIES));
  assert.equal(app.el('size').max, String(diceWars.DW.MAP_MAX_TERRITORIES));
  assert.equal(app.el('size').value, String(diceWars.DW.MAP_TERRITORIES));
  assert.equal(app.el('size-value').textContent, '27 territories');
  // The max-dice slider and the starting-dice scale.
  assert.deepEqual([app.el('stack').min, app.el('stack').max, app.el('stack').value], ['2', '16', '8']);
  assert.equal(app.el('stack-value').textContent, '8');
  assert.equal(game(app).maxDice, 8);
  assert.deepEqual([app.el('opening').min, app.el('opening').max, app.el('opening').value], ['1', '5', '3']);
  assert.equal(app.el('opening-value').textContent, 'Medium');
  // The terrain and the placement scales.
  assert.deepEqual([app.el('terrain').min, app.el('terrain').max, app.el('terrain').value], ['1', '3', '2']);
  assert.equal(app.el('terrain-value').textContent, 'Ragged');
  assert.deepEqual([app.el('placement').min, app.el('placement').max, app.el('placement').value], ['1', '3', '3']);
  assert.equal(app.el('placement-value').textContent, 'Scattered');
  // Three speeds in the top bar, the first in force.
  assert.equal(Array.from(speedButtons(app), (button) => button.textContent).join('|'), 'Normal|Fast|Fastest');
  assert.equal(pressedSpeed(app), 0);
  // The fireworks wait on a canvas of their own, inside the result screen (over its
  // backdrop, behind its panel), until a game is won.
  const page = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(page, /<div class="overlay" id="result-overlay"[^>]*>\s*<canvas class="fireworks" id="fireworks" aria-hidden="true" hidden><\/canvas>/);
  assert.equal(Array.from(page.matchAll(/id="fireworks"/g)).length, 1, 'and there is the one canvas');
  assert.equal(diceWars.fireworks.running, false);
  // The window that offers the rest of the island waits hidden until you hold two thirds of it.
  assert.equal(app.el('offer-overlay').hidden, true);
});

test('the interface follows the browser language and the toggle', () => {
  const russian = boot({ language: 'ru-RU' });
  assert.equal(russian.context.diceWars.DW.lang, 'ru');
  assert.equal(russian.context.document.title, 'Цифровая империя');
  assert.equal(russian.context.document.documentElement.lang, 'ru');

  russian.el('lang').dispatch('click');
  assert.equal(russian.context.diceWars.DW.lang, 'en');
  assert.equal(russian.el('lang').textContent, 'RU', 'the button offers the other language');
});

test('the start screen offers both languages, each named in its own words', () => {
  const saved = new Map();
  const app = boot();
  const { diceWars } = app.context;
  app.context.localStorage.setItem = (key, value) => saved.set(key, value);
  const buttons = app.el('lang-choice').children;
  const pressed = () => buttons.map((button) => button.getAttribute('aria-pressed'));
  assert.deepEqual(buttons.map((button) => button.textContent), ['English', 'Русский']);
  assert.deepEqual(pressed(), ['true', 'false']);

  buttons[1].dispatch('click');
  assert.equal(diceWars.DW.lang, 'ru');
  assert.equal(app.context.document.title, 'Цифровая империя');
  assert.deepEqual(pressed(), ['false', 'true']);
  assert.equal(saved.get('dicewars:lang'), '"ru"');

  app.el('lang').dispatch('click');                               // the top bar button stays in step
  assert.deepEqual(pressed(), ['true', 'false']);
});

test('a whole game plays out to the result screen, then starts over', () => {
  const app = boot();
  const { diceWars } = app.context;
  app.el('start').dispatch('click');
  assert.notEqual(diceWars.app.phase, 'menu');
  assert.equal(app.el('menu-overlay').hidden, true);
  assert.equal(app.el('side').classList.contains('is-menu'), false, 'the side panel is back in play');
  const order = followLog(app);                                   // every throw as it happens

  let rounds = 0;
  while (diceWars.app.phase !== 'over') {
    app.runUntilIdle();
    app.draw();
    if (diceWars.app.phase === 'human') {
      assert.equal(app.el('end-turn').disabled, false, 'End turn is clickable on your turn');
      app.el('end-turn').dispatch('click');                   // never attack: just pass
    }
    assert.ok(++rounds < 400, 'the game ends');
  }
  assert.equal(app.el('result-overlay').hidden, false);
  assert.ok(app.el('result-title').textContent.length > 0);
  if (!app.el('result-watch').hidden) {                       // knocked out: watch the rest
    assert.equal(app.el('result-title').textContent, 'You have been eliminated');
    app.el('result-watch').dispatch('click');
    assert.notEqual(diceWars.app.phase, 'over');
    app.runUntilIdle();
    assert.equal(diceWars.app.phase, 'over');
  }
  assert.ok(game(app).turnCount > 7, 'several rounds were played');
  assert.equal(game(app).winner >= 0, true, 'a winner is declared');
  assert.equal(game(app).players.filter((p) => p.alive).length, 1);
  assert.equal(diceWars.fireworks.running, false, 'passing every turn wins nothing: no fireworks');

  // Every throw of the game is in the log, the last one right at the top,
  // and no more of them than the log keeps.
  const log = diceWars.app.log;
  assert.ok(order.length >= game(app).players.length - 1, 'whoever was knocked out lost their last territory to a throw');
  assert.equal(log.length, Math.min(LOG_MAX, order.length));
  assert.deepEqual(plain(log), plain(order.slice(-LOG_MAX).reverse()), 'newest first');
  for (const entry of log) {
    assert.ok(entry.attack >= 1 && entry.attack <= game(app).maxDice && entry.defend >= 1 && entry.defend <= game(app).maxDice, 'a territory holds from one die up to the stack limit');
    assert.ok(entry.attackSum >= entry.attack && entry.attackSum <= entry.attack * 6, 'the score is the sum of the dice');
    assert.ok(entry.defendSum >= entry.defend && entry.defendSum <= entry.defend * 6);
    assert.equal(entry.success, entry.attackSum > entry.defendSum, 'the attacker has to score higher');
  }
  assert.deepEqual(plain(logRows(app)), plain(log.map((entry) => rowFor(entry, diceWars.DW.t))));

  const played = game(app).map;
  app.el('result-again').dispatch('click');
  assert.equal(game(app).turnCount, 0, 'a fresh game begins');
  assert.notEqual(game(app).map, played, 'on a new island');
  assert.equal(app.el('result-overlay').hidden, true);
  assert.equal(diceWars.app.log.length, 0, 'with an empty log');
  assert.equal(app.el('throw').classList.contains('is-empty'), true, 'and nothing on show');
  app.runUntilIdle();
  assert.ok(diceWars.app.phase === 'human' || game(app).turnCount > 0, 'and it is under way');   // even if the opening wiped the player out
});

test('Menu on the result screen leads back to the start screen', () => {
  const app = boot();
  const { diceWars } = app.context;
  app.el('start').dispatch('click');
  while (diceWars.app.phase !== 'over') {                         // pass every turn until the game sorts itself out
    app.runUntilIdle();
    if (diceWars.app.phase === 'human') app.el('end-turn').dispatch('click');
  }
  app.el('result-menu').dispatch('click');
  assert.equal(diceWars.app.phase, 'menu');
  assert.equal(app.el('menu-overlay').hidden, false);
  assert.equal(app.el('result-overlay').hidden, true);
  assert.equal(app.el('resume').hidden, true, 'there is no game to go back to');
  assert.equal(app.el('start').textContent, 'Start game');
  assert.equal(game(app).turnCount, 0, 'a fresh island is dealt behind the start screen');
  assert.equal(app.el('log-list').children.length, 0, 'and the log is cleared');
});

test('clicking the map selects a territory and fights its neighbour', () => {
  const app = boot();
  const { diceWars } = app.context;
  startIntoHumanTurn(app);
  const plan = humanTurnWithAttack(app);
  const board = app.el('board');
  const before = { owner: game(app).owner[plan.to], dice: Array.from(game(app).dice) };

  board.dispatch('pointerdown', plan.fromPoint);
  assert.equal(diceWars.view.selected, plan.from, 'the territory is selected');
  assert.ok(diceWars.view.targets.includes(plan.to), 'the enemy next door is a target');
  assert.equal(app.el('status').textContent, 'Now pick a highlighted enemy territory, or end your turn.');

  board.dispatch('pointerdown', plan.toPoint);
  assert.equal(diceWars.app.phase, 'battle');
  assert.equal(app.el('status').textContent, 'You attack ' + app.context.diceWars.DW.t('color.' + COLOURS[before.owner]));
  assert.equal(game(app).dice[plan.from], before.dice[plan.from], 'nothing changes until the dice settle');
  app.advance(400);
  assert.doesNotThrow(() => app.draw(), 'the throw panel paints mid-roll');
  assert.doesNotThrow(() => app.draw(app.clock.now - 600), 'even with a frame stamped before the battle began');
  assert.ok(diceWars.app.battle, 'the battle is on screen');
  app.advance(1300);
  assert.doesNotThrow(() => app.draw(), 'and again once the dice have settled');

  app.runUntilIdle();
  assert.equal(diceWars.app.battle, null);
  assert.equal(game(app).dice[plan.from], 1, 'the attacking territory is left with one die');
  const captured = game(app).owner[plan.to] === game(app).players.find((p) => p.isHuman).id;
  assert.ok(captured
    ? game(app).dice[plan.to] === before.dice[plan.from] - 1
    : game(app).owner[plan.to] === before.owner && game(app).dice[plan.to] === before.dice[plan.to]);
  assert.notEqual(diceWars.app.phase, 'battle');
});

test('every die and number tag on the board answers with the territory it stands on', () => {
  const app = boot();
  const { diceWars } = app.context;
  startIntoHumanTurn(app);
  app.draw();
  const { stacks } = diceWars.renderer;
  // A tower drawn later lies in front; where it covers a point, that point is no longer the tower's own.
  const coveredLater = (index, x, y) => stacks.slice(index + 1)
    .some((other) => x >= other.x && x <= other.x + other.w && y >= other.y && y <= other.y + other.h);
  let dice = 0;
  let tags = 0;
  for (const [index, tower] of stacks.entries()) {
    for (const [x, y] of tower.cubes) {                           // the centre of each die's top face
      if (coveredLater(index, x, y)) continue;
      assert.equal(diceWars.renderer.territoryAt(x, y), tower.id, 'a visible die');
      dice++;
    }
    const { tag } = tower;
    const x = tag.x + tag.w / 2;
    const y = tag.y + tag.h / 2;
    if (coveredLater(index, x, y)) continue;
    assert.equal(diceWars.renderer.territoryAt(x, y), tower.id, 'the number tag in front of it');
    tags++;
  }
  assert.ok(dice >= game(app).territories.length, 'the dice of every territory are on the board');
  assert.ok(tags >= game(app).territories.length / 2, 'and so are most of the tags');
});

test('clicks that make no sense are refused without changing anything', () => {
  const app = boot();
  const { diceWars } = app.context;
  startIntoHumanTurn(app);
  const human = game(app).players.find((p) => p.isHuman).id;
  const at = (id) => {
    const cell = game(app).territories[id].centre;
    return { clientX: diceWars.renderer.centres[cell * 2], clientY: diceWars.renderer.centres[cell * 2 + 1] };
  };
  const board = app.el('board');
  const foreign = game(app).territories.find((t) => game(app).owner[t.id] !== human);
  board.dispatch('pointerdown', at(foreign.id));
  assert.equal(diceWars.view.selected, -1, 'cannot pick someone else\'s territory');
  assert.equal(app.el('status').textContent, 'Pick one of your own territories.');
  board.dispatch('pointerdown', { clientX: 2, clientY: 2 });          // open sea
  assert.equal(diceWars.view.selected, -1);

  const plan = humanTurnWithAttack(app);
  board.dispatch('pointerdown', { ...plan.fromPoint, button: 3 });
  assert.equal(diceWars.view.selected, -1, 'a button other than the left one picks nothing');
  board.dispatch('pointerdown', plan.fromPoint);
  assert.equal(diceWars.view.selected, plan.from, 'the left button picks the territory');
  // A territory of yours with a single die is no target either, and says why.
  const g = game(app);
  const spot = (id) => {
    const cell = g.territories[id].centre;
    return { clientX: diceWars.renderer.centres[cell * 2], clientY: diceWars.renderer.centres[cell * 2 + 1] };
  };
  let weak = -1;
  for (const id of g.territoriesOf(human)) {
    if (id === plan.from) continue;
    g.dice[id] = 1;
    g.refresh(human);
    app.draw();
    const p = spot(id);
    if (diceWars.renderer.territoryAt(p.clientX, p.clientY) === id) { weak = id; break; }
  }
  assert.ok(weak >= 0, 'a territory of yours with a single die to click');
  board.dispatch('pointerdown', spot(weak));
  assert.equal(diceWars.view.selected, -1, 'it cannot be picked as a new attacker');
  assert.equal(app.el('status').textContent, 'A territory needs at least 2 dice to attack.');
});

test('the dice roll in the side panel, and the settled throw goes into the log', () => {
  const app = boot();
  const { diceWars } = app.context;
  const t = diceWars.DW.t;
  assert.equal(app.el('throw').classList.contains('is-empty'), true, 'nothing to show on the start screen');
  assert.equal(app.el('log-empty').hidden, false, 'and the log is empty');
  startIntoHumanTurn(app);
  const plan = humanTurnWithAttack(app);
  const board = app.el('board');
  const panel = app.el('throw');
  const log = diceWars.app.log;                                   // so far whatever the computer players have thrown
  const before = Array.from(log);
  const defender = game(app).owner[plan.to];
  const strength = { attack: game(app).dice[plan.from], defend: game(app).dice[plan.to] };
  const defenderName = t('color.' + COLOURS[defender]);

  board.dispatch('pointerdown', plan.fromPoint);
  board.dispatch('pointerdown', plan.toPoint);
  assert.equal(panel.classList.contains('is-empty'), false, 'the throw takes the panel');
  assert.deepEqual(captions(app), [
    { role: 'Attack', who: 'You', total: '' },
    { role: 'Defence', who: defenderName, total: '' },
  ], 'who is throwing, but no totals while the dice are still rolling');
  assert.equal(app.el('throw-verdict').textContent, '', 'and no verdict yet');
  assert.equal(log.length, before.length, 'nothing is logged until the dice settle');
  assert.doesNotThrow(() => app.draw(), 'the dice paint while they roll');

  const battle = diceWars.app.battle;
  assert.equal(battle.attackRolls.length, strength.attack, 'one die for every die in the attacking territory');
  assert.equal(battle.defendRolls.length, strength.defend, 'and in the defending one');
  app.runUntilIdle();                       // without a frame in between, as if the tab were in the background
  assert.equal(diceWars.app.battle, null, 'the roll is over');
  assert.equal(diceWars.app.lastThrow, battle, 'but its dice stay on show');
  const total = (rolls) => rolls.reduce((sum, die) => sum + die, 0);
  assert.equal(battle.attackSum, total(battle.attackRolls));
  assert.equal(battle.defendSum, total(battle.defendRolls));
  assert.equal(battle.success, battle.attackSum > battle.defendSum, 'the attacker needs the higher score: a tie goes to the defender');
  assert.deepEqual(captions(app), [
    { role: 'Attack', who: 'You', total: String(battle.attackSum) },
    { role: 'Defence', who: defenderName, total: String(battle.defendSum) },
  ], 'the totals go up once the dice have settled');
  assert.equal(app.el('throw-verdict').textContent, battle.success ? 'Territory captured!' : 'The defence holds');
  const entry = {
    attacker: battle.attacker, defender,
    attack: battle.attackRolls.length, defend: battle.defendRolls.length,
    attackSum: battle.attackSum, defendSum: battle.defendSum, success: battle.success,
  };
  assert.deepEqual(plain(log[0]), entry, 'the throw is remembered: who, with how many dice, and the scores');
  assert.equal(log.length, before.length + 1, 'at the top of the log, above the earlier throws');
  assert.deepEqual(plain(log.slice(1)), plain(before));
  assert.deepEqual(logRows(app)[0], rowFor(entry, t));
  assert.equal(app.el('log-empty').hidden, true);

  // The computer players throw in their turns. Whatever happened last is listed first.
  const mine = log[0];
  const order = followLog(app);
  for (let turn = 0; turn < 30 && diceWars.app.phase === 'human' && order.length < 4; turn++) {
    app.el('end-turn').dispatch('click');                       // pass
    app.runUntilIdle();
  }
  assert.ok(order.length > 0, 'the computer players attack too');
  const chronology = [...before].reverse().concat(mine, order);   // every throw of the game, oldest first
  assert.deepEqual(plain(log), plain(chronology.slice(-LOG_MAX).reverse()), 'newest first');
  assert.deepEqual(plain(logRows(app)), plain(log.map((thrown) => rowFor(thrown, t))));
  assert.equal(app.el('log-list').children.length, log.length);
});

test('opening the menu in the middle of a roll drops that roll', () => {
  const app = boot();
  const { diceWars } = app.context;
  startIntoHumanTurn(app);
  const plan = humanTurnWithAttack(app);
  const board = app.el('board');
  const before = { owner: game(app).owner[plan.to], dice: Array.from(game(app).dice) };
  const shown = diceWars.app.lastThrow;                          // what the panel showed before, if anything
  const logged = diceWars.app.log.length;
  board.dispatch('pointerdown', plan.fromPoint);
  board.dispatch('pointerdown', plan.toPoint);
  assert.ok(diceWars.app.battle, 'the dice are rolling');

  app.el('menu').dispatch('click');
  assert.equal(diceWars.app.battle, null, 'the roll is dropped');
  assert.equal(diceWars.app.lastThrow, shown, 'and the panel shows what it showed before');
  assert.equal(diceWars.app.log.length, logged, 'a roll that never settled is not logged');

  app.el('resume').dispatch('click');
  assert.equal(diceWars.app.phase, 'human', 'back on your turn');
  assert.equal(game(app).dice[plan.from], before.dice[plan.from], 'the attack never happened');
  assert.equal(game(app).owner[plan.to], before.owner);
  assert.equal(game(app).dice[plan.to], before.dice[plan.to]);
});

test('switching language mid-game rewords whatever is on screen', () => {
  const app = boot();
  const { diceWars } = app.context;
  const t = diceWars.DW.t;
  startIntoHumanTurn(app);
  const plan = humanTurnWithAttack(app);
  const defender = game(app).owner[plan.to];
  const board = app.el('board');
  board.dispatch('pointerdown', plan.fromPoint);
  board.dispatch('pointerdown', plan.toPoint);
  assert.equal(diceWars.app.phase, 'battle');

  app.el('lang').dispatch('click');                               // while the dice are still rolling
  assert.equal(app.el('status').textContent, 'Вы атакуете: ' + t('color.' + COLOURS[defender]));
  assert.equal(diceWars.app.battle.verdict, diceWars.app.battle.success ? 'Территория захвачена!' : 'Оборона выстояла');
  assert.deepEqual(captions(app), [
    { role: 'Атака', who: 'Вы', total: '' },
    { role: 'Оборона', who: t('color.' + COLOURS[defender]), total: '' },
  ], 'the throw panel follows');
  assert.equal(Array.from(speedButtons(app), (button) => button.textContent).join('|'), 'Обычно|Быстро|Мгновенно', 'the rest of the controls follow');

  app.runUntilIdle();
  assert.equal(diceWars.app.phase, 'human');
  assert.equal(app.el('status').textContent, 'Ваш ход: выберите свою территорию хотя бы с 2 кубиками.');

  app.el('end-turn').dispatch('click');
  assert.equal(diceWars.app.phase, 'supply');
  const gain = app.el('status').textContent.split('+')[1];
  app.el('lang').dispatch('click');                               // and back, during the reinforcements
  assert.equal(app.el('status').textContent, 'You: +' + gain + ' in reinforcements');
});

test('switching language rewords the settled throw and the log', () => {
  const app = boot();
  const { diceWars } = app.context;
  const t = diceWars.DW.t;
  startIntoHumanTurn(app);
  const thrown = throwOnce(app);
  const { battle } = thrown;
  const entry = diceWars.app.log[0];
  const english = captions(app);
  assert.deepEqual(english, [
    { role: 'Attack', who: 'You', total: String(battle.attackSum) },
    { role: 'Defence', who: t('color.' + COLOURS[battle.defender]), total: String(battle.defendSum) },
  ]);
  assert.equal(app.el('throw-verdict').textContent, battle.success ? 'Territory captured!' : 'The defence holds');

  app.el('lang').dispatch('click');
  const russian = captions(app);
  assert.deepEqual(russian.map((side) => side.role), ['Атака', 'Оборона']);
  assert.equal(russian[0].who, 'Вы');
  assert.notEqual(russian[1].who, english[1].who, 'the defender is named in Russian');
  assert.deepEqual(russian.map((side) => side.total), english.map((side) => side.total), 'the scores stay');
  assert.equal(app.el('throw-verdict').textContent, battle.success ? 'Территория захвачена!' : 'Оборона выстояла');
  const [row] = logRows(app);
  assert.equal(row.from, 'Вы');
  assert.equal(row.to, 'Фиолетовый|Оранжевый|Зелёный|Розовый|Синий|Жёлтый|Красный|Лаймовый'.split('|')[battle.defender]);
  assert.equal(row.tail, 'Кубики: ' + entry.attack + ' против ' + entry.defend + ' · ');
  assert.equal(row.word, battle.success ? 'взята' : 'выстояла');
});

test('the menu can be opened mid-game and play resumes where it left off', () => {
  const app = boot();
  const { diceWars } = app.context;
  startIntoHumanTurn(app);
  const current = game(app).current;
  const territoryCount = game(app).territories.length;

  app.el('end-turn').dispatch('click');
  assert.equal(diceWars.app.phase, 'supply', 'reinforcements are being handed out');
  assert.ok(app.timers.size > 0);
  app.el('menu').dispatch('click');
  assert.equal(diceWars.app.phase, 'menu');
  assert.equal(app.timers.size, 0, 'the game is paused');
  assert.equal(app.el('resume').hidden, false, 'the menu offers to go back');
  assert.equal(game(app).territories.length, territoryCount, 'the same game is kept');
  assert.equal(app.el('result-overlay').hidden, true);

  app.el('resume').dispatch('click');
  assert.equal(app.el('menu-overlay').hidden, true);
  assert.notEqual(game(app).current, current, 'the turn that was interrupted is finished');
  app.runUntilIdle();
});

test('the pause menu can start the same island over, or deal another one', () => {
  const app = boot();
  const { diceWars } = app.context;
  startIntoHumanTurn(app);
  const thrown = throwOnce(app);
  const played = game(app);

  app.el('menu').dispatch('click');
  assert.equal(app.el('start').textContent, 'Start over', 'the main button now restarts the game');
  assert.equal(app.el('resume').hidden, false);

  app.el('start').dispatch('click');
  assert.equal(game(app).map, played.map, 'on the same island');
  assert.notEqual(game(app), played, 'dealt from scratch');
  assert.equal(game(app).turnCount, 0);
  assert.equal(diceWars.app.log.length, 0, 'with an empty log');
  assert.equal(app.el('throw').classList.contains('is-empty'), true, 'and nothing on show');
  assert.equal(app.el('menu-overlay').hidden, true);
  assert.equal(app.el('resume').hidden, true, 'the earlier game is not to be gone back to');

  app.el('menu').dispatch('click');
  app.el('reroll').dispatch('click');
  assert.equal(diceWars.app.phase, 'menu', 'another island means back to the start screen');
  assert.equal(app.el('start').textContent, 'Start game');
  assert.equal(app.el('resume').hidden, true);
  assert.notEqual(game(app).map, played.map, 'a different island');
  const fresh = game(app);
  app.el('start').dispatch('click');
  assert.equal(game(app), fresh, 'and it is this island that gets played');
});

test('the start screen deals another island until there is one you like', () => {
  const app = boot();
  const { diceWars } = app.context;
  const first = game(app);
  app.el('reroll').dispatch('click');
  const second = game(app);
  assert.notEqual(second.map, first.map, 'a different island is dealt');
  assert.equal(diceWars.app.phase, 'menu');
  assert.equal(app.el('menu-overlay').hidden, false, 'still on the start screen');
  assert.equal(app.timers.size, 0, 'with nothing running behind it');
  assert.doesNotThrow(() => app.draw(), 'the new island paints');

  app.el('start').dispatch('click');
  assert.equal(game(app), second, 'the island on show is the one that gets played');
  app.el('reroll').dispatch('click');
  assert.equal(game(app), second, 'and it cannot be swapped once the game has begun');
});

test('settings buttons toggle and persist', () => {
  const saved = new Map();
  const app = boot();
  app.context.localStorage.setItem = (key, value) => saved.set(key, value);
  const words = () => Array.from(speedButtons(app), (button) => button.textContent).join('|');

  assert.equal(words(), 'Normal|Fast|Fastest', 'three speeds, of which the first is in force');
  assert.equal(pressedSpeed(app), 0);
  speedButtons(app)[2].dispatch('click');
  assert.equal(pressedSpeed(app), 2, 'Fastest is in force');
  assert.equal(saved.get('dicewars:speed'), '2');
  assert.ok(!saved.has('dicewars:fast'), 'kept under its own name');

  app.el('sound').dispatch('click');
  assert.equal(app.el('sound').classList.contains('is-muted'), true);
  assert.equal(app.el('sound').getAttribute('aria-pressed'), 'false');
  assert.equal(app.el('sound').title, 'Sound is off');
  assert.equal(saved.get('dicewars:sound'), 'false');

  speedButtons(app)[0].dispatch('click');
  assert.equal(pressedSpeed(app), 0, 'and back again');
  assert.equal(saved.get('dicewars:speed'), '0');
});

test('the speed in force decides how long the game pauses, whatever the system asks of animations', () => {
  // One throw of your own, from the click that starts it until the dice have settled and been counted.
  const settle = (app) => {
    startIntoHumanTurn(app);
    const plan = humanTurnWithAttack(app);
    const board = app.el('board');
    const began = app.clock.now;
    board.dispatch('pointerdown', plan.fromPoint);
    board.dispatch('pointerdown', plan.toPoint);
    while (app.context.diceWars.app.battle) {
      app.advance(16);
      app.draw();
    }
    return app.clock.now - began;
  };
  for (const reducedMotion of [false, true]) {
    const taken = [0, 1, 2].map((speed) => settle(boot({ reducedMotion, stored: { 'dicewars:speed': String(speed) } })));
    assert.ok(Math.abs(taken[0] - 1650) <= 32, `normal: the dice take their time (${taken[0]} ms)`);
    assert.ok(Math.abs(taken[1] - 578) <= 32, `fast: about a third of it (${taken[1]} ms)`);
    assert.ok(Math.abs(taken[2] - 165) <= 32, `fastest: a tenth (${taken[2]} ms)`);
    assert.ok(taken[0] > taken[1] * 2 && taken[1] > taken[2] * 2, 'each plainly quicker than the one before');
  }
  assert.equal(pressedSpeed(boot({ stored: { 'dicewars:fast': 'true' } })), 1, 'whoever had the old fast switch has the fast speed');
  assert.equal(pressedSpeed(boot({ stored: { 'dicewars:speed': '9' } })), 2, 'out of range is brought to the nearest end');
  assert.equal(pressedSpeed(boot({ stored: { 'dicewars:speed': '"quick"' } })), 0, 'and nonsense to the usual');
});

test('the player count can be chosen before the game', () => {
  const app = boot();
  const { diceWars } = app.context;
  const map = game(app).map;
  const buttons = app.el('players-choice').children;
  buttons[0].dispatch('click');                                // "2"
  assert.equal(buttons[0].textContent, '2');
  assert.equal(game(app).map, map, 'the island on show stays; it is dealt for the new number of players');
  assert.equal(game(app).players.length, 2);
  assert.equal(diceWars.app.phase, 'menu');
  app.el('start').dispatch('click');
  assert.equal(game(app).players.length, 2);
});

test('the score counts the territories you take and lose, and carries over to the next game', () => {
  const app = boot({ stored: { 'dicewars:score': '40' } });
  const { diceWars } = app.context;
  const t = diceWars.DW.t;
  const sign = (n) => (n > 0 ? '+' + n : n < 0 ? '−' + -n : '0');        // how a gain or a loss is written
  const total = () => app.el('score-total').textContent;
  const badge = app.el('score-badge');
  const onShow = () => assert.equal(badge.hidden, false, 'the score is on show');
  const state = diceWars.app;
  let before = 40;                                 // the score as the game began
  let taken = 0;                                   // territories you have captured in the game so far
  let lost = 0;                                    // and those you have lost
  let kept;                                        // what the browser has been asked to keep, once anything is scored
  const worth = () => String(before + taken - lost);                    // the score as it should stand by now
  // Count each throw as it reaches the log, which keeps its newest 300 entries only.
  let log = state.log;
  const count = (list) => {
    const unshift = list.unshift;
    list.unshift = function (entry) {
      if (entry.attacker === 0 && entry.success) { taken += 1; kept = worth(); }
      if (entry.defender === 0 && entry.success) { lost += 1; kept = worth(); }
      return unshift.call(this, entry);
    };
  };
  count(log);
  Object.defineProperty(state, 'log', {                            // a new game brings a new log, and a fresh count
    get: () => log,
    set: (list) => { log = list; if (kept !== undefined) before = Number(kept); taken = 0; lost = 0; count(list); },
  });
  const playOut = () => {
    for (let rounds = 0; state.phase !== 'over'; rounds++) {
      assert.ok(rounds < 400, 'the game ends');
      app.runUntilIdle();
      if (state.phase === 'human') app.el('end-turn').dispatch('click');   // you always pass
    }
  };
  onShow();
  assert.equal(total(), '40', 'the start screen shows the score kept from earlier games');

  startIntoHumanTurn(app);
  onShow();
  assert.equal(total(), worth(), 'the running score is shown, the others\' attacks included');
  const { battle } = throwOnce(app);                               // your first throw of the game
  assert.equal(taken, battle.success ? 1 : 0, 'a captured territory is worth a point, and a failed attack costs nothing');
  assert.equal(total(), worth());
  assert.equal(app.saved.get('dicewars:score'), kept, 'and the new score is kept for the next visit');

  for (let turn = 0; turn < 80 && state.phase === 'human' && !lost; turn++) {
    app.el('end-turn').dispatch('click');                          // pass, and let the others play
    app.runUntilIdle();
  }
  assert.ok(lost > 0, 'the others have taken territories from you');
  assert.equal(total(), worth(), 'each territory lost costs a point');

  playOut();
  onShow();
  const first = taken - lost;                                     // what this game was worth
  const stand = before + first;                                   // and the score it leaves behind
  assert.equal(app.el('result-score').textContent, t('score.result', { change: sign(first), total: String(stand) }), 'the result says what this game was worth');

  app.el('result-again').dispatch('click');
  assert.equal(total(), String(stand), 'a new game does not reset the score');
  playOut();
  const second = taken - lost;
  assert.equal(app.el('result-score').textContent, t('score.result', { change: sign(second), total: String(stand + second) }),
    'the next game is scored on its own, on top of the running total');
  assert.equal(app.saved.get('dicewars:score'), kept);
});

test('a score that cannot be made sense of counts as none', () => {
  for (const kept of ['"many"', 'null', '{"points": 3}', '[3]', 'NaN']) {
    assert.equal(boot({ stored: { 'dicewars:score': kept } }).el('score-total').textContent, '0', kept);
  }
  assert.equal(boot({ stored: { 'dicewars:score': '-7' } }).el('score-total').textContent, '−7', 'a score may be below zero');
  assert.equal(boot({ stored: { 'dicewars:score': '12.9' } }).el('score-total').textContent, '12', 'whole points only');
  assert.equal(boot().saved.has('dicewars:score'), false, 'nothing is stored until there is a score to store');
});

test('under a sheet or a dialog the score stands aside for it', () => {
  // On a phone it then moves to the screen's corner, which the overlays keep clear; the class says when.
  const app = boot();
  const { diceWars } = app.context;
  const aside = () => app.el('app').classList.contains('is-dialog');
  assert.equal(aside(), true, 'on the start screen');
  startIntoHumanTurn(app);
  assert.equal(aside(), false, 'in play the score keeps the board\'s corner');
  app.el('menu').dispatch('click');
  assert.equal(aside(), true, 'under the pause menu');
  app.el('resume').dispatch('click');
  assert.equal(aside(), false, 'and back again');
  for (let rounds = 0; diceWars.app.phase !== 'over'; rounds++) {
    assert.ok(rounds < 400, 'the game ends');
    app.runUntilIdle();
    if (diceWars.app.phase === 'human') app.el('end-turn').dispatch('click');
  }
  assert.equal(aside(), true, 'under the result');
  app.el('result-again').dispatch('click');
  assert.equal(aside(), false, 'and back to play');
});

test('on a phone the island is laid out in the part of the board above the menu sheet', () => {
  // A 390 by 620 board, with the start screen laid over its lower 300 pixels.
  const app = boot({
    board: { left: 0, top: 120, width: 390, height: 620 },
    panel: { left: 0, top: 440, width: 390, height: 300 },
  });
  const { diceWars } = app.context;
  const { renderer } = diceWars;
  assert.equal(renderer.cover, 300, 'the sheet hides the lower 300 pixels of the board');
  assert.equal(app.el('menu-overlay').getAttribute('aria-modal'), 'true', 'laid over the board, it is a dialog');
  assert.equal(app.el('app').classList.contains('is-start'), true, 'and the start screen has the top bar\'s room to itself');
  app.draw();
  assert.equal(renderer.stacks.length, game(app).territories.length, 'every tower is drawn');
  for (const tower of renderer.stacks) {
    assert.ok(tower.x >= 0 && tower.x + tower.w <= 390, 'no dice are cut off at the sides');
    assert.ok(tower.y >= 0, 'nor at the top');
    assert.ok(tower.tag.y + tower.tag.h <= renderer.h - renderer.cover, 'and every number tag can be read above the sheet');
  }
  const small = renderer.s;
  const middle = () => {                                         // where the island is centred, top to bottom
    const ys = game(app).territories.map((territory) => renderer.centres[territory.centre * 2 + 1]);
    return (Math.min(...ys) + Math.max(...ys)) / 2;
  };
  const raised = middle();

  app.el('start').dispatch('click');
  assert.equal(renderer.cover, 0, 'the sheet leaves with the start screen');
  assert.ok(renderer.s >= small, 'and the island is never the smaller for it');
  assert.ok(Math.abs(middle() - raised - 150) < 4, 'it drops back to the middle of the board, 300 pixels taller');
  app.draw();
  for (const tower of renderer.stacks) {
    assert.ok(tower.x >= 0 && tower.x + tower.w <= 390);
    assert.ok(tower.y >= 0 && tower.tag.y + tower.tag.h <= 620, 'nothing is cut off at the top or the bottom');
  }
  assert.equal(app.el('app').classList.contains('is-start'), false, 'the top bar is back');

  app.el('menu').dispatch('click');                               // the pause menu is another matter
  assert.equal(diceWars.app.phase, 'menu');
  assert.equal(renderer.cover, 0, 'its sheet simply lies over the board: the island stays where it was');
  assert.equal(app.el('menu-overlay').getAttribute('aria-modal'), 'true');
  assert.equal(app.el('app').classList.contains('is-start'), false);
});

test('the island-size slider chooses how many territories an island is cut into', () => {
  const app = boot();
  const { diceWars } = app.context;
  assert.equal(game(app).territories.length, 27, 'the usual island by default');
  for (const count of [100, 75, 50, 10, 33]) {
    const before = game(app);
    slide(app, 'size', count);
    assert.equal(game(app).territories.length, count, `${count} territories`);
    assert.ok(game(app).territories.every((territory) => territory.cells.length === diceWars.DW.TERRITORY_CELLS), `${count} territories: every one of sixteen cells, whatever the island's size`);
    assert.notEqual(game(app), before, 'another island is dealt');
    assert.equal(app.el('size-value').textContent, `${count} territories`);
    assert.equal(app.el('size').getAttribute('aria-valuetext'), `${count} territories`);
    assert.equal(diceWars.app.phase, 'menu', 'still on the start screen');
    assert.equal(app.saved.get('dicewars:territories'), String(count), 'and the choice is remembered');
    assert.doesNotThrow(() => app.draw(), 'the board paints');
  }
  assert.equal(app.el('size').max, '100', 'the slider reaches a hundred');
  // It lies the whole width of the sheet, with no other field set beside it.
  const page = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.equal(page.split('fields--pair').length, 1, 'no two fields share a row of the sheet');
  const style = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  assert.match(style, /\.overlay--menu \.field--size \{ grid-column: 1 \/ -1; \}/, 'and on a sideways phone, where the sheet sets its fields two to a row, the island size takes both');

  slide(app, 'size', 100);
  app.el('reroll').dispatch('click');
  assert.equal(game(app).territories.length, 100, 'Another island keeps to the size');
  app.el('start').dispatch('click');
  assert.equal(game(app).territories.length, 100, 'and so does the game that starts');
  for (let rounds = 0; diceWars.app.phase !== 'human' && diceWars.app.phase !== 'over'; rounds++) {
    assert.ok(rounds < 400, 'the game on a hundred territories gets going');
    app.runUntilIdle();
  }
  assert.equal(game(app).territories.length, 100);
});

test('the island size chosen is kept for the next visit', () => {
  const again = boot({ stored: { 'dicewars:territories': '34' } });
  assert.equal(game(again).territories.length, 34);
  assert.equal(again.el('size').value, '34');
  assert.equal(again.el('size-value').textContent, '34 territories');
  for (const [kept, count] of [['100', 100], ['150', 100], ['0', 10], ['3', 10], ['12.9', 12], ['"big"', 27], ['null', 27]]) {
    const app = boot({ stored: { 'dicewars:territories': kept } });
    assert.equal(game(app).territories.length, count, kept);
  }
});

test('the max-dice slider sets how many dice a territory may hold, for the next game', () => {
  const app = boot();
  const { diceWars } = app.context;
  const { DW, renderer, table } = diceWars;
  assert.deepEqual([app.el('stack').min, app.el('stack').max, app.el('stack').value], ['2', '16', '8'], 'from 2 to 16, and 8 unless chosen');
  assert.equal(app.el('stack-value').textContent, '8');
  assert.equal(game(app).maxDice, 8);
  for (const limit of [16, 2, 12]) {
    slide(app, 'stack', limit);
    assert.equal(game(app).maxDice, limit, 'the island on show is dealt for the new limit');
    assert.ok(Array.from(game(app).dice).every((n) => n >= 1 && n <= limit), 'and no stack stands above it');
    assert.equal(app.el('stack-value').textContent, String(limit));
    assert.equal(app.saved.get('dicewars:maxDice'), String(limit), 'and the choice is remembered');
    const packs = Math.ceil(limit / 4);
    assert.equal(renderer.packs, packs, 'the board keeps room for a tower of that many packs');
    assert.equal(table.rows, Math.ceil(packs / 2), 'and the throw panel for as many rows of them');
    assert.doesNotThrow(() => app.draw(), 'the board paints');
  }

  slide(app, 'stack', 16);
  app.el('start').dispatch('click');
  assert.equal(game(app).maxDice, 16, 'and so does the game that starts');
  assert.equal(table.rows, 2, 'sixteen dice are thrown as four packs, two to a row');

  for (const [kept, limit] of [['16', 16], ['"a dozen"', 8], ['1', 2], ['99', 16], ['12.9', 12]]) {
    const again = boot({ stored: { 'dicewars:maxDice': kept } });
    assert.equal(game(again).maxDice, limit, kept);
    assert.equal(again.el('stack').value, String(limit), kept);
    assert.equal(again.el('stack-value').textContent, String(limit), kept);
    assert.equal(again.context.diceWars.renderer.packs, Math.ceil(limit / 4), kept);
  }
});

test('the starting-dice scale sets how full the territories are when the game begins', () => {
  const app = boot();
  const { diceWars } = app.context;
  const { DW } = diceWars;
  const t = DW.t;
  assert.deepEqual([app.el('opening').min, app.el('opening').max, app.el('opening').value], ['1', '5', '3'], 'a scale of five points, standing in the middle');
  assert.equal(app.el('opening-value').textContent, 'Medium');
  const perPlayer = () => game(app).players.map((p) => p.dice / p.territories);
  const dice = () => Array.from(game(app).dice);
  for (const [level, name, share] of [[1, 'Minimal', 1], [2, 'Small', 2], [4, 'Many', 4], [5, 'Full', 8]]) {
    slide(app, 'opening', level);
    assert.equal(app.el('opening-value').textContent, name);
    assert.equal(app.el('opening').getAttribute('aria-valuetext'), name, 'the scale says where it stands');
    assert.ok(perPlayer().every((average) => average === share), `${name}: ${share} dice a territory on average`);
    if (level === 1 || level === 5) assert.ok(dice().every((n) => n === share), `${name}: exactly ${share} on each`);
    assert.equal(app.saved.get('dicewars:start'), String(level), 'and the choice is remembered');
    assert.equal(diceWars.app.phase, 'menu', 'still on the start screen');
  }
  assert.equal(t('opening.1') + '|' + t('opening.2') + '|' + t('opening.3') + '|' + t('opening.4') + '|' + t('opening.5'), 'Minimal|Small|Medium|Many|Full');

  slide(app, 'opening', 5);
  slide(app, 'stack', 16);
  assert.ok(dice().every((n) => n === 16), 'full stacks of whichever limit is set');
  app.el('start').dispatch('click');
  assert.ok(Array.from(game(app).dice).every((n) => n === 16), 'and so the game that starts begins');

  for (const [kept, level, share] of [['5', 5, 8], ['"many"', 3, 3], ['0', 1, 1], ['9', 5, 8], ['"4"', 4, 4]]) {
    const again = boot({ stored: { 'dicewars:start': kept } });
    assert.equal(again.el('opening').value, String(level), kept);
    assert.equal(again.el('opening-value').textContent, t('opening.' + level), kept);
    const you = game(again).players[0];
    assert.equal(you.dice / you.territories, share, kept);
  }
  const russian = boot({ language: 'ru-RU' });
  const ru = russian.context.diceWars.DW;
  slide(russian, 'opening', 4);
  assert.equal(russian.el('opening-value').textContent, 'Много');
  assert.equal(russian.el('opening').getAttribute('aria-valuetext'), 'Много');
  for (const [level, name] of [[1, 'Минимум'], [2, 'Мало'], [3, 'Средне'], [4, 'Много'], [5, 'Максимум']]) assert.equal(ru.t('opening.' + level), name);
  assert.equal(ru.t('maxDice'), 'Лимит кубиков');
  assert.equal(ru.t('opening'), 'Кубики на старте');
  assert.equal(ru.t('speed.fastest'), 'Мгновенно');
});

test('the terrain slider chooses how broken up the land is', () => {
  const app = boot();
  const { diceWars } = app.context;
  const { DW } = diceWars;
  // What the page asks the generator for, deal by deal: the land is the same at every level, every territory
  // being of sixteen cells; what the level chooses is the shape it takes.
  const land = () => game(app).map.land.reduce((sum, on) => sum + on, 0);
  const asked = [];
  const generate = DW.generateMap;
  DW.generateMap = (rng, options) => {
    asked.push([options.territories, options.terrain]);
    return generate(rng, options);
  };
  try {
    assert.deepEqual([app.el('terrain').min, app.el('terrain').max, app.el('terrain').value], ['1', '3', '2'], 'a scale of three points, the middle one standing');
    assert.equal(app.el('terrain-value').textContent, 'Ragged');
    slide(app, 'terrain', 1);
    const solid = land();
    assert.equal(solid, DW.TERRITORY_CELLS * DW.MAP_TERRITORIES);
    assert.deepEqual(asked, [[DW.MAP_TERRITORIES, 1]], 'the island dealt for the level chosen');
    for (const [level, name] of [[3, 'Maze'], [1, 'Blob'], [2, 'Ragged']]) {
      const before = game(app);
      slide(app, 'terrain', level);
      assert.equal(app.el('terrain-value').textContent, name);
      assert.equal(app.el('terrain').getAttribute('aria-valuetext'), name, 'the scale says where it stands');
      assert.notEqual(game(app), before, 'another island is dealt');
      assert.deepEqual(asked[asked.length - 1], [DW.MAP_TERRITORIES, level], 'dealt for the level chosen');
      assert.equal(game(app).territories.length, DW.MAP_TERRITORIES, 'cut into as many territories as before');
      assert.equal(land(), solid, 'of as much land as before');
      assert.equal(app.saved.get('dicewars:terrain'), String(level), 'and the choice is remembered');
      assert.equal(diceWars.app.phase, 'menu', 'still on the start screen');
      assert.doesNotThrow(() => app.draw(), 'the board paints');
    }
    slide(app, 'terrain', 3);
    app.el('reroll').dispatch('click');
    assert.deepEqual(asked[asked.length - 1], [DW.MAP_TERRITORIES, 3], 'and Another island keeps to it');
    app.el('start').dispatch('click');
    assert.deepEqual(asked[asked.length - 1], [DW.MAP_TERRITORIES, 3], 'and so does the game that starts');
  } finally {
    DW.generateMap = generate;
  }

  // A level kept from the scale of five is brought to the nearest there is: old Maze (4 and 5) is the maze still, the
  // rest the ragged ground.
  for (const [kept, level, name] of [['3', 3, 'Maze'], ['"maze"', 2, 'Ragged'], ['0', 1, 'Blob'], ['9', 3, 'Maze'], ['"2"', 2, 'Ragged'], ['5', 3, 'Maze'], ['4', 3, 'Maze'], ['3.9', 3, 'Maze']]) {
    const again = boot({ stored: { 'dicewars:terrain': kept } });
    assert.equal(again.el('terrain').value, String(level), kept);
    assert.equal(again.el('terrain-value').textContent, name, kept);
  }
  const russian = boot({ language: 'ru-RU' });
  const ru = russian.context.diceWars.DW;
  slide(russian, 'terrain', 2);
  assert.equal(russian.el('terrain-value').textContent, 'Рваное');
  assert.equal(russian.el('terrain').getAttribute('aria-valuetext'), 'Рваное');
  assert.equal(ru.t('terrain'), 'Рельеф');
  assert.deepEqual([1, 2, 3].map((level) => ru.t('terrain.' + level)), ['Цельное', 'Рваное', 'Лабиринт']);
});

test('the placement slider chooses how each player\'s territories lie at the start', () => {
  const app = boot();
  const { diceWars } = app.context;
  const { DW } = diceWars;
  /** For each player, how many territories they hold and in how many separate pieces these lie. */
  const holdings = () => game(app).players.map((p) => {
    const mine = new Set(game(app).territoriesOf(p.id));
    const pieces = DW.connectedParts(Array.from(mine), (t) => game(app).territories[t].neighbours.filter((n) => mine.has(n))).length;
    return { count: mine.size, pieces };
  });
  assert.deepEqual([app.el('placement').min, app.el('placement').max, app.el('placement').value], ['1', '3', '3'], 'a scale of three points, scattered unless chosen');
  assert.equal(app.el('placement-value').textContent, 'Scattered');
  // Seven players on the usual island: one piece each, two pieces each, or every territory on its own.
  const levels = [[1, 'Together', (own) => own.pieces === 1], [2, 'Groups', (own) => own.pieces === 2], [3, 'Scattered', (own) => own.pieces === own.count]];
  for (const [level, name, lies] of levels) {
    const before = game(app);
    slide(app, 'placement', level);
    assert.equal(app.el('placement-value').textContent, name);
    assert.equal(app.el('placement').getAttribute('aria-valuetext'), name, 'the scale says where it stands');
    assert.notEqual(game(app), before, 'the island is dealt again');
    assert.equal(app.saved.get('dicewars:placement'), String(level), 'and the choice is remembered');
    assert.equal(diceWars.app.phase, 'menu', 'still on the start screen');
    for (let island = 0; island < 3; island++) {
      for (const own of holdings()) assert.ok(lies(own), `${name}: ${own.count} territories in ${own.pieces} pieces`);
      assert.doesNotThrow(() => app.draw(), 'the board paints');
      app.el('reroll').dispatch('click');
    }
    app.el('start').dispatch('click');
    for (const own of holdings()) assert.ok(lies(own), `${name}: and so the game that starts begins`);
    toStartScreen(app);
  }

  for (const [kept, level, name] of [['1', 1, 'Together'], ['"together"', 3, 'Scattered'], ['0', 1, 'Together'], ['9', 3, 'Scattered'], ['"2"', 2, 'Groups']]) {
    const again = boot({ stored: { 'dicewars:placement': kept } });
    assert.equal(again.el('placement').value, String(level), kept);
    assert.equal(again.el('placement-value').textContent, name, kept);
  }
  const russian = boot({ language: 'ru-RU' });
  const ru = russian.context.diceWars.DW;
  slide(russian, 'placement', 2);
  assert.equal(russian.el('placement-value').textContent, 'Группами');
  assert.equal(russian.el('placement').getAttribute('aria-valuetext'), 'Группами');
  assert.equal(ru.t('placement'), 'Расстановка');
  assert.deepEqual([1, 2, 3].map((level) => ru.t('placement.' + level)), ['Вместе', 'Группами', 'Вразброс']);
});

test('the rules name the stack limit in force', () => {
  const { DW } = boot({ language: 'ru-RU' }).context;
  DW.setLang('en');
  assert.equal(DW.t('rules.1', { n: 16 }), 'Each territory holds up to 16 dice. Capture every territory to win.');
  assert.equal(DW.t('rules.1', { n: 2 }), 'Each territory holds up to 2 dice. Capture every territory to win.');
  DW.setLang('ru');
  assert.equal(DW.t('rules.1', { n: 16 }), 'На каждой территории от 1 до 16 кубиков. Победит тот, кто захватит все территории.');
});

test('the slider counts territories in proper Russian', () => {
  const app = boot({ language: 'ru-RU' });
  for (const [count, words] of [[10, '10 территорий'], [21, '21 территория'], [22, '22 территории'], [25, '25 территорий'], [31, '31 территория'], [34, '34 территории'], [50, '50 территорий']]) {
    slide(app, 'size', count);
    assert.equal(app.el('size-value').textContent, words);
  }
  assert.equal(app.el('size').getAttribute('aria-valuetext'), '50 территорий');
});

test("the island keeps clear of the score in the board's corner", () => {
  const score = { width: 96, height: 34 };                            // the score's size, in the board's top-left corner
  /** Puts a known island on the board of a booted page and paints it. */
  const lay = (app, seed) => {
    const { diceWars } = app.context;
    diceWars.app.game = new diceWars.DW.Game(diceWars.DW.generateMap(new diceWars.DW.RNG(seed)), { players: 7, rng: new diceWars.DW.RNG(seed), human: 0 });
    diceWars.renderer.setGame(diceWars.app.game);
    app.draw();
    return diceWars.renderer;
  };
  const clearOfScore = (renderer) => {
    const box = renderer.keepClear;
    for (const tower of renderer.stacks) {                           // dice and number tag included
      const apart = tower.y >= box.bottom || tower.y + tower.h <= box.top || tower.x + tower.w <= box.left || tower.x >= box.right;
      assert.ok(apart, `tower ${tower.id} lies under the score`);
    }
    const { s } = renderer;
    for (const cell of renderer.landCells) {                         // and so does no land
      const x = renderer.centres[cell * 2];
      const y = renderer.centres[cell * 2 + 1];
      const apart = x + s * 0.87 <= box.left || x - s * 0.87 >= box.right || y + s <= box.top || y - s >= box.bottom;
      assert.ok(apart, `cell ${cell} lies under the score (at ${x},${y}; scale ${s})`);
    }
  };

  // On a desktop the score sits in sea the island never reaches: nothing moves or shrinks.
  const bare = boot();
  const withScore = boot({ score });
  assert.equal(bare.context.diceWars.renderer.keepClear, null, 'with no score placed, the island has nothing to keep clear of');
  assert.deepEqual(plain(withScore.context.diceWars.renderer.keepClear), { left: 10, top: 10, right: 106, bottom: 44 });
  for (const seed of [1, 2, 3, 4, 5]) {
    const free = lay(bare, seed).s;
    const renderer = lay(withScore, seed);
    clearOfScore(renderer);
    assert.ok(Math.abs(renderer.s - free) < free * 0.01, `seed ${seed}: the island is as large as before (${renderer.s} of ${free})`);
  }

  // On a short board, with the start sheet over its lower part, the island is
  // moved down out of the score's way, and made smaller where the room runs out.
  const phone = boot({
    board: { left: 0, top: 100, width: 390, height: 480 },
    panel: { left: 0, top: 280, width: 390, height: 300 },
    score,
  });
  for (const seed of Array.from({ length: 60 }, (_, k) => 11 + k)) {
    const renderer = lay(phone, seed);
    assert.equal(renderer.cover, 300);
    assert.ok(renderer.s >= 2, 'the island is still laid out');
    clearOfScore(renderer);
    for (const tower of renderer.stacks) {
      assert.ok(tower.x >= 0 && tower.x + tower.w <= 390 && tower.y >= 0, 'nothing is cut off');
      assert.ok(tower.tag.y + tower.tag.h <= renderer.h - 2, 'and every number tag can be read above the sheet');
    }
  }
});

test('a full tower stands a pack for every four dice of the stack limit, on the board and in the throw panel', () => {
  for (const limit of [8, 12, 16]) {
    const app = boot({ stored: { 'dicewars:maxDice': String(limit) } });
    const { diceWars } = app.context;
    const { DW, renderer } = diceWars;
    const packs = Math.ceil(limit / 4);                               // packs in a full tower, two to a row in the panel
    const where = `${limit} dice: `;
    startIntoHumanTurn(app);
    const g = game(app);
    const me = g.players.find((p) => p.isHuman).id;
    const at = (id) => ({ clientX: renderer.centres[g.territories[id].centre * 2], clientY: renderer.centres[g.territories[id].centre * 2 + 1] });
    /** A territory of yours with `attack` dice next to an enemy one with `defend`, both tappable where they stand. */
    const pairWith = (attack, defend) => {
      for (const from of g.territoriesOf(me)) {
        const to = g.territories[from].neighbours.find((n) => g.owner[n] !== me);
        if (to == null) continue;
        g.dice[from] = attack;
        g.dice[to] = defend;
        app.draw();
        if (renderer.territoryAt(at(from).clientX, at(from).clientY) === from && renderer.territoryAt(at(to).clientX, at(to).clientY) === to) return { from, to };
        g.dice[from] = 1;
        g.dice[to] = 1;
      }
      return null;
    };
    const drawn = [];
    const drawPack = DW.drawPack;
    DW.drawPack = (ctx, x, y, size, faces, ...rest) => { drawn.push({ x, y, size, dice: faces.length }); return drawPack(ctx, x, y, size, faces, ...rest); };
    const throwDice = (pair) => {
      drawn.length = 0;
      app.el('board').dispatch('pointerdown', at(pair.from));
      app.el('board').dispatch('pointerdown', at(pair.to));
      app.runUntilIdle();
      app.draw();
    };
    /** One side of the throw on show: its packs, the room they were given, and how far up and down they reach. */
    const side = (index, mine) => {
      const size = mine[0].size;
      const height = parseFloat(app.el(index ? 'throw-defence' : 'throw-attack').querySelector('.throw__dice').style.height);
      const step = DW.PACK_HEIGHT - 2;                                // between the dice of one pack
      return {
        mine, height,
        top: Math.min(...mine.map((pack) => pack.y)) - (step / 2 + 0.5) * size,
        bottom: Math.max(...mine.map((pack) => pack.y)) + (step / 2 + 1.5) * size,
      };
    };
    try {
      const full = pairWith(limit, limit);
      assert.ok(full, where + 'a territory that can be tapped');
      app.draw();
      const tower = renderer.stacks.find((stack) => stack.id === full.from);
      assert.equal(tower.cubes.length, limit, where + 'every die is on the board');
      const a = tower.cubes[0][2];
      const tops = tower.cubes.map((die) => die[1]);
      assert.ok(Math.abs(Math.max(...tops) - Math.min(...tops) - (DW.PACK_HEIGHT + packs - 3) * a) < 1e-9, where + `${packs} packs high, each resting on the one below`);
      assert.ok(Math.min(...tops) - a / 2 >= tower.y - 1e-9, where + 'and the top pack is inside the hit box of its tower');

      throwDice(full);
      assert.equal(diceWars.table.rows, Math.ceil(packs / 2), where + 'the panel keeps a row for every two packs');
      assert.deepEqual(drawn.map((pack) => pack.dice), Array.from({ length: 2 * packs }, () => 4), where + 'as many dice a side, in packs of four');
      for (const index of [0, 1]) {
        const { mine, height, top, bottom } = side(index, drawn.slice(index * packs, index * packs + packs));
        for (let p = 2; p < packs; p++) assert.ok(mine[p].y > mine[0].y, where + `pack ${p + 1} takes a row below the first two`);
        if (packs % 2 === 1) assert.ok(Math.abs(mine[packs - 1].x - 80) < 1e-9, where + 'and the last of them is on its own, in the middle');
        assert.ok(top >= 0 && bottom <= height + 1e-9, where + `all of them fit in the panel: from ${top} to ${bottom} of ${height}`);
      }

      // A shorter throw sits in the middle of that same room, so the panel never changes height.
      const short = pairWith(5, 3);
      assert.ok(short, where + 'a smaller pair to throw with');
      throwDice(short);
      assert.deepEqual(drawn.map((pack) => pack.dice), [4, 1, 3]);
      for (const [index, mine] of [[0, drawn.slice(0, 2)], [1, drawn.slice(2)]]) {
        const { height, top, bottom } = side(index, mine);
        assert.ok(Math.abs(top - (height - bottom)) <= 2, where + `the throw sits in the middle: ${top} above, ${height - bottom} below`);
      }
    } finally {
      DW.drawPack = drawPack;
    }
  }
});

/** Wins the game with a click on each of two territories, as on the page: a full stack against one die. */
function winByClicking(app) {
  const plan = oneThrowFromWinning(app);
  app.el('board').dispatch('pointerdown', plan.fromPoint);
  app.el('board').dispatch('pointerdown', plan.toPoint);
  app.runUntilIdle();                                               // the dice roll, and the last enemy territory falls
  assert.equal(app.context.diceWars.app.phase, 'over');
  assert.equal(app.el('result-overlay').hidden, false);
}

test('a win sets off fireworks over the result screen, and the show ends by itself', () => {
  const app = boot();
  const { diceWars } = app.context;
  const sky = diceWars.fireworks;
  app.el('fireworks').hidden = true;                                // as the page has it until a game is won
  const heard = [];
  diceWars.sound.play = (name) => { heard.push(name); };

  winByClicking(app);
  assert.equal(game(app).winner, game(app).players.findIndex((p) => p.isHuman), 'you have taken the island');
  assert.deepEqual(heard.slice(-1), ['victory'], 'the fanfare sounds first');
  assert.equal(sky.running, true, 'and the fireworks start');
  assert.equal(app.el('fireworks').hidden, false, 'on their canvas, now on show');

  let peak = 0;                                                     // the most sparks there have been in the sky
  const playOn = (ms) => {
    for (let left = ms; left > 0; left -= 16) {
      app.advance(16);
      app.draw();
      peak = Math.max(peak, sky.sparks.length);
    }
  };
  assert.equal(sky.rockets.length + sky.sparks.length, 0, 'nothing is in the sky before the first frame');
  playOn(3000);
  assert.ok(peak >= 26, 'rockets have gone up and burst into sparks');
  assert.ok(heard.includes('launch') && heard.includes('burst'), 'each of them heard');
  assert.equal(sky.running, true, 'and the show goes on');
  playOn(60 * 1000);
  assert.equal(sky.running, false, 'until, some twenty seconds on, it ends by itself');
  assert.equal(sky.rockets.length + sky.sparks.length, 0, 'leaving the sky clear');
  assert.equal(app.el('fireworks').hidden, true, 'and the canvas out of the way');
  assert.equal(app.el('result-overlay').hidden, false, 'the result stays on show');
  assert.equal(heard.filter((name) => name === 'victory').length, 1, 'the fanfare is not played again');
});

test('leaving the result screen stops the fireworks', () => {
  const app = boot();
  const { diceWars } = app.context;
  const sky = diceWars.fireworks;
  const quiet = (when) => {
    assert.equal(sky.running, false, when);
    assert.equal(sky.rockets.length + sky.sparks.length, 0, 'the sky is cleared');
    assert.equal(app.el('fireworks').hidden, true, 'and the canvas put away');
  };
  winByClicking(app);
  assert.equal(sky.running, true);
  app.el('result-menu').dispatch('click');
  quiet('Menu on the result screen');

  winByClicking(app);
  assert.equal(sky.running, true);
  app.el('result-again').dispatch('click');
  quiet('Play again');
  app.advance(5000);
  app.draw();
  quiet('and nothing goes up in the game that follows');
});

test('a system that asks for less motion still gets its fireworks on a win', () => {
  // The ask used to switch the show off altogether, which to anyone who happened
  // to have it set looked simply as though the game had no fireworks.
  const app = boot({ reducedMotion: true });
  const sky = app.context.diceWars.fireworks;
  app.el('fireworks').hidden = true;                                // as the page has it until a game is won
  winByClicking(app);
  assert.equal(sky.running, true, 'the show starts all the same');
  assert.equal(app.el('fireworks').hidden, false);
  let bursts = 0;
  for (let frame = 0; frame < 60 * 4 && !bursts; frame++) {
    app.advance(16);
    app.draw();
    bursts = sky.sparks.length;
  }
  assert.ok(bursts > 0, 'and goes off');
});

/** You, in the game on the page. */
const meIn = (app) => game(app).players.find((p) => p.isHuman).id;

/**
 * Lays the game out with you holding `mine` territories in one connected
 * piece, `stack` dice on each, and player 1 all the rest with `theirs` on each;
 * everyone else is out of it. Returns your territories in the order they were
 * found from the first, so the last of them lie farthest out.
 */
function layOut(app, { mine, stack, theirs = 1 }) {
  const g = game(app);
  const me = meIn(app);
  const found = [0];
  for (let i = 0; found.length < mine; i++) {
    for (const n of g.territories[found[i]].neighbours) if (found.length < mine && !found.includes(n)) found.push(n);
  }
  g.owner.fill(1);
  g.dice.fill(theirs);
  for (const t of found) {
    g.owner[t] = me;
    g.dice[t] = stack;
  }
  g.players.forEach((p) => {
    p.stock = 0;
    g.refresh(p.id);
  });
  app.context.diceWars.renderer.invalidate();
  return found;
}

/** Back to the start screen, the way a player goes: through the menu. */
function toStartScreen(app) {
  if (app.context.diceWars.app.phase === 'menu') return;
  app.el('menu').dispatch('click');                     // from play: the pause menu; from a result: the start screen
  if (!app.el('resume').hidden) app.el('reroll').dispatch('click');   // and out of the pause menu by another island
  assert.equal(app.context.diceWars.app.phase, 'menu');
}

/**
 * Gets you to the offer: a fresh game, two thirds of the island held in
 * stacks of eight against the enemy's single dice, and the turn passed.
 * Returns how many territories were left to the enemy.
 */
function toTheOffer(app) {
  toStartScreen(app);
  startIntoHumanTurn(app);
  const g = game(app);
  const mine = Math.ceil((2 * g.territories.length) / 3);
  layOut(app, { mine, stack: 8 });
  app.el('end-turn').dispatch('click');
  app.runUntilIdle();
  return g.territories.length - mine;
}

test('with two thirds of the territories and of the dice, you are offered the rest of the island', () => {
  const app = boot();
  const { diceWars } = app.context;
  assert.equal(toTheOffer(app), 9, 'nine territories of twenty-seven were left');
  assert.equal(diceWars.app.phase, 'offer');
  assert.equal(app.el('offer-overlay').hidden, false);
  assert.equal(app.el('end-turn').disabled, true, 'the game waits for your answer');
  assert.equal(app.timers.size, 0, 'and nothing runs behind the window');

  app.el('offer-stay').dispatch('click');
  assert.equal(diceWars.app.phase, 'human', 'keep playing, and the turn is yours');
  assert.equal(app.el('offer-overlay').hidden, true);
  assert.equal(app.el('end-turn').disabled, false);
  app.el('end-turn').dispatch('click');
  app.runUntilIdle();
  assert.equal(diceWars.app.phase, 'human', 'you are not asked twice in one game');
  assert.equal(app.el('offer-overlay').hidden, true);

  toTheOffer(app);                                      // a new game asks anew
  assert.equal(diceWars.app.phase, 'offer');
  assert.equal(app.el('offer-overlay').hidden, false);
});

test('take it all, and the rest of the island is taken for you, throw after throw', () => {
  // At every speed a throw of the sweep takes well under a second.
  for (const [speed, under] of [[0, 700], [1, 700], [2, 200]]) {
    const app = boot({ stored: { 'dicewars:speed': String(speed) } });
    const { diceWars } = app.context;
    const left = toTheOffer(app);
    const g = game(app);
    const me = meIn(app);
    const scoreBefore = diceWars.score.all;
    const thrown = followLog(app);
    const start = app.clock.now;
    assert.equal(pressedSpeed(app), speed);

    app.el('offer-take').dispatch('click');
    assert.equal(app.el('offer-overlay').hidden, true);
    assert.equal(diceWars.app.phase, 'battle', 'the first throw is on at once');
    app.runUntilIdle();

    assert.equal(g.winner, me, `speed ${speed}: the island is yours`);
    assert.equal(diceWars.app.phase, 'over');
    assert.equal(g.current, me, 'all of it on the one turn');
    assert.equal(thrown.length, left, 'a throw for every territory that was left');
    assert.ok(thrown.every((entry) => entry.attacker === me && entry.success), 'and every one of them was won');
    assert.equal(diceWars.score.all, scoreBefore + left, 'a point a territory, as with any other');
    assert.equal(Number(JSON.parse(app.saved.get('dicewars:score'))), scoreBefore + left, 'kept for the next visit');
    const took = app.clock.now - start;
    assert.ok(took < left * under + 2 * under, `speed ${speed}: ${took} ms for ${left} throws`);
    assert.equal(app.el('result-overlay').hidden, false);
    assert.equal(app.el('result-title').textContent, 'You conquered the island!');
    assert.equal(diceWars.fireworks.running, true, 'and the fireworks are going');
  }
});

test('the throw that gets you two thirds of the island brings the offer at once', () => {
  const app = boot();
  const { diceWars } = app.context;
  startIntoHumanTurn(app);
  const g = game(app);
  const me = meIn(app);
  const mine = Math.ceil((2 * g.territories.length) / 3);
  const found = layOut(app, { mine, stack: 8 });
  const at = (id) => {
    const cell = g.territories[id].centre;
    return { clientX: diceWars.renderer.centres[cell * 2], clientY: diceWars.renderer.centres[cell * 2 + 1] };
  };
  // Hand your farthest territories back to the enemy, one at a time from the
  // edge, until one of them and a neighbour of yours can both be clicked.
  let plan = null;
  for (let k = mine - 1; k >= 0 && !plan; k--) {
    if (k < mine - 1) {
      g.owner[found[k + 1]] = me;
      g.dice[found[k + 1]] = 8;
    }
    const to = found[k];
    g.owner[to] = 1;
    g.dice[to] = 1;
    g.players.forEach((p) => g.refresh(p.id));
    diceWars.renderer.invalidate();
    app.draw();
    for (const from of g.territories[to].neighbours) {
      if (g.owner[from] !== me || diceWars.renderer.territoryAt(at(from).clientX, at(from).clientY) !== from) continue;
      if (diceWars.renderer.territoryAt(at(to).clientX, at(to).clientY) !== to) continue;
      plan = { from, to };
      break;
    }
  }
  assert.ok(plan, 'a frontier territory of yours that can be clicked, next to one of the enemy that can');
  assert.equal(g.dominates(me, 2, 3), false, 'you are one territory short of two thirds');
  assert.equal(diceWars.app.phase, 'human');

  app.el('board').dispatch('pointerdown', at(plan.from));
  app.el('board').dispatch('pointerdown', at(plan.to));
  app.runUntilIdle();
  assert.equal(g.owner[plan.to], me, 'eight dice against one cannot lose');
  assert.equal(diceWars.app.phase, 'offer', 'and the offer comes with the throw');
  assert.equal(app.el('offer-overlay').hidden, false);
});

test('two thirds of the territories alone, or of the dice alone, bring no offer', () => {
  const layouts = [
    { mine: (total) => Math.ceil((2 * total) / 3), stack: 1, theirs: 4, why: 'the territories, a third of the dice' },
    { mine: (total) => Math.floor(total / 3), stack: 8, theirs: 1, why: 'four fifths of the dice, a third of the territories' },
  ];
  for (const layout of layouts) {
    const app = boot();
    const { diceWars } = app.context;
    startIntoHumanTurn(app);
    const g = game(app);
    const mine = layout.mine(g.territories.length);
    layOut(app, { mine, stack: layout.stack, theirs: layout.theirs });
    assert.equal(g.dominates(meIn(app), 2, 3), false, layout.why);
    app.el('end-turn').dispatch('click');
    app.runUntilIdle();
    assert.notEqual(diceWars.app.phase, 'offer', layout.why);
    assert.equal(app.el('offer-overlay').hidden, true, layout.why);
  }
});

test('the menu can be opened over the offer, and a sweep cut short is offered again', () => {
  const app = boot();
  const { diceWars } = app.context;
  toTheOffer(app);
  app.el('menu').dispatch('click');
  assert.equal(diceWars.app.phase, 'menu');
  assert.equal(app.el('menu-overlay').hidden, false);
  assert.equal(app.el('offer-overlay').hidden, true, 'the window gives way to the menu');
  app.el('resume').dispatch('click');
  assert.equal(diceWars.app.phase, 'offer', 'and it is back once you return');

  const thrown = followLog(app);
  app.el('offer-take').dispatch('click');
  app.advance(100);                                     // the dice are still rolling
  assert.equal(diceWars.app.phase, 'battle');
  app.el('menu').dispatch('click');
  assert.equal(app.timers.size, 0, 'the sweep is called off with the rest');
  assert.equal(thrown.length, 0, 'the throw under way is dropped, not settled');
  app.el('resume').dispatch('click');
  assert.equal(diceWars.app.phase, 'offer', 'the island is as good as yours still: it is offered again');
  app.el('offer-take').dispatch('click');
  app.runUntilIdle();
  assert.equal(game(app).winner, meIn(app), 'and the second time round it is finished');
  assert.equal(thrown.length, 9, 'with a throw for every territory that was left');
});

test('a throw of the sweep that needs more dice has them brought from your reserve, or from reinforcements called up for it', () => {
  const app = boot();
  const { diceWars } = app.context;
  const left = toTheOffer(app);
  const g = game(app);
  const me = meIn(app);
  // Single dice everywhere, and nothing in reserve: no stack of yours can attack as it stands.
  const income = g.players[me].income;
  g.dice.fill(1);
  g.players.forEach((p) => {
    p.stock = 0;
    g.refresh(p.id);
  });
  const played = [];
  const play = diceWars.sound.play;
  diceWars.sound.play = function (name) { played.push(name); return play.call(this, name); };
  const thrown = followLog(app);

  app.el('offer-take').dispatch('click');
  assert.equal(diceWars.app.phase, 'battle');
  assert.equal(app.el('status').textContent, diceWars.DW.t('status.supply', { name: 'You', n: income }), 'your reinforcements are called up first');
  assert.equal(g.players[me].stock, income - 1, 'and one of them went onto the attacker at once');
  app.runUntilIdle();

  assert.equal(g.winner, me);
  assert.equal(thrown.length, left);
  for (const entry of thrown) {
    assert.equal(entry.attacker, me);
    assert.equal(entry.success, true);
    assert.equal(entry.attack, 2, 'each thrown by a stack raised to two dice');
  }
  const heard = (name) => played.filter((sound) => sound === name).length;
  assert.deepEqual([heard('supply'), heard('dice'), heard('win')], [1, left, left], 'reinforcements once, then a throw and a capture each time');
  const onTheMap = Array.from(g.dice).reduce((a, b) => a + b, 0);
  assert.equal(g.players[me].dice, onTheMap, 'every die on the map is counted yours');
  assert.equal(onTheMap + g.players[me].stock, g.territories.length + income - left, 'and none is lost or made: those there were, less the enemy\'s on the territories taken, and your reinforcements');
});

test('the offer is worded in both languages', () => {
  const app = boot({ language: 'ru-RU' });
  const { DW } = app.context;
  const keys = ['offer.title', 'offer.note', 'offer.take', 'offer.stay', 'rules.7'];
  const words = (code) => {
    DW.setLang(code);
    return keys.map((key) => DW.t(key));
  };
  const english = words('en');
  const russian = words('ru');
  keys.forEach((key, i) => {
    assert.notEqual(english[i], key, `${key} in English`);
    assert.notEqual(russian[i], key, `${key} in Russian`);
    assert.notEqual(english[i], russian[i]);
  });
  const page = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  for (const part of ['title', 'note', 'take', 'stay']) {
    assert.equal(page.split(`data-i18n="offer.${part}"`).length, 2, `the window's ${part} follows the language`);
  }
  for (const id of ['offer-title', 'offer-take', 'offer-stay']) assert.ok(page.includes(`id="${id}"`), `${id} is there for the page script`);
  assert.match(page, /data-i18n="rules[.]7"/, 'and the rules tell of it');
});

// ---- the map: enlarged and moved ----

/** A territory's spot on the board, as the camera has it: the centre of the cell its dice stand on. */
function spotOf(app, id) {
  const { renderer } = app.context.diceWars;
  const cell = game(app).territories[id].centre;
  const [x, y] = renderer.onBoard(renderer.centres[cell * 2], renderer.centres[cell * 2 + 1]);
  return { clientX: x, clientY: y };
}

/** Puts a known island on the board of a booted page, wherever the game stands: the usual size, or `territories` of them. */
function layIsland(app, seed, territories) {
  const { diceWars } = app.context;
  diceWars.app.game = new diceWars.DW.Game(diceWars.DW.generateMap(new diceWars.DW.RNG(seed), territories ? { territories } : {}), { players: 7, rng: new diceWars.DW.RNG(seed), human: 0 });
  diceWars.renderer.setGame(diceWars.app.game);
  return diceWars.renderer;
}

/** The island's extent on the board, dice and number tags included: left, top, right, bottom. */
function reachOf(renderer) {
  const [left, top] = renderer.onBoard(renderer.frame[0], renderer.frame[1]);
  const [right, bottom] = renderer.onBoard(renderer.frame[2], renderer.frame[3]);
  return [left, top, right, bottom];
}

const nearly = (a, b) => Math.abs(a - b) < 1e-6;

test('the result is reworded when the language changes while it is on show', () => {
  const app = boot();
  const { diceWars } = app.context;
  const plan = oneThrowFromWinning(app);
  const board = app.el('board');
  board.dispatch('pointerdown', plan.fromPoint);
  board.dispatch('pointerdown', plan.toPoint);
  app.runUntilIdle();
  assert.equal(diceWars.app.phase, 'over');
  assert.equal(app.el('result-title').textContent, 'You conquered the island!');
  app.el('lang').dispatch('click');
  assert.equal(app.el('result-title').textContent, 'Вы захватили остров!', 'the title follows the language');
  assert.match(app.el('result-score').textContent, /^Счёт: /, 'and so does the score');
});

test('the wheel enlarges the island about the pointer, from the whole of it to six times that', () => {
  // A board with sea about the island on every side, so that nothing it does is cut short.
  const app = boot({ board: { left: 0, top: 0, width: 2600, height: 1500 }, panel: { left: 2620, top: 0, width: 272, height: 700 } });
  const { renderer } = app.context.diceWars;
  const board = app.el('board');
  // A known island, small enough on this board for a notch of the wheel to leave it whole on the board without being
  // put back: an island that fills the board is held on it, and so stirs a little under the pointer.
  layIsland(app, 1);
  renderer.home();
  const at = [700, 600];                                       // a point of the board
  const under = () => renderer.offBoard(at[0], at[1]);         // the point of the island the pointer is over
  const near = (a, b) => nearly(a[0], b[0]) && nearly(a[1], b[1]);
  let kept = 0;                                                // how often the wheel was kept from the page
  const wheel = (deltaY, times, deltaMode = 0) => {
    for (let i = 0; i < times; i++) board.dispatch('wheel', { deltaY, deltaMode, clientX: at[0], clientY: at[1], preventDefault: () => { kept++; } });
  };
  assert.equal(renderer.zoom, 1, 'the island opens fitting the board');
  const stood = under();
  wheel(-100, 1);
  assert.equal(kept, 1, 'the wheel is the board\'s own: the page is neither scrolled nor enlarged by the browser');
  assert.ok(Math.abs(renderer.zoom - Math.exp(0.15)) < 1e-12, 'a notch enlarges the island by a sixth of itself');
  assert.ok(near(under(), stood), 'which does not stir under the pointer');
  wheel(100, 1);
  assert.ok(Math.abs(renderer.zoom - 1) < 1e-9 && near(under(), stood), 'a notch back undoes it exactly');
  wheel(-3, 1, 1);
  assert.ok(Math.abs(renderer.zoom - Math.exp(0.15)) < 1e-12, 'a notch told in three lines counts for as much');
  wheel(-1, 1, 2);
  assert.ok(Math.abs(renderer.zoom - Math.exp(0.3)) < 1e-12, 'and one told in a page');
  wheel(-100, 60);
  assert.equal(renderer.zoom, 6, 'and no larger than six times the island');
  wheel(100, 120);
  assert.ok(Math.abs(renderer.zoom - 1) < 1e-9, 'nor smaller than the whole of it');
  let [left, top, right, bottom] = reachOf(renderer);
  assert.ok(left >= -1e-6 && top >= -1e-6 && right <= 2600 + 1e-6 && bottom <= 1500 + 1e-6, 'whole, it lies on the board');

  // The island on show can be enlarged too. A game begins with the view the board opens on.
  startIntoHumanTurn(app);
  assert.ok(Math.abs(renderer.zoom - 1) < 1e-9, 'a game begins on the whole island');
  wheel(-100, 6);
  assert.ok(renderer.zoom > 2.4, 'enlarged in play');
  app.el('menu').dispatch('click');
  app.el('start').dispatch('click');                           // the same island, from the start
  app.runUntilIdle();
  assert.ok(Math.abs(renderer.zoom - 1) < 1e-9 && renderer.panX === 0, 'and the next game opens on the whole island again');
});

test('the map is moved by dragging with the right button or with the wheel pressed, and never out of reach', () => {
  const app = boot({ board: { left: 0, top: 0, width: 1000, height: 700 }, panel: { left: 1020, top: 0, width: 272, height: 700 } });
  const { renderer, view } = app.context.diceWars;
  startIntoHumanTurn(app);
  const board = app.el('board');
  const held = () => [renderer.zoom, renderer.panX, renderer.panY];
  const wheel = (times) => {
    for (let i = 0; i < times; i++) board.dispatch('wheel', { deltaY: -100, deltaMode: 0, clientX: 500, clientY: 350 });
  };
  const drag = (button, from, to) => {
    board.dispatch('pointerdown', { pointerId: 7, pointerType: 'mouse', button, clientX: from[0], clientY: from[1] });
    board.dispatch('pointermove', { pointerId: 7, pointerType: 'mouse', button, clientX: to[0], clientY: to[1] });
    board.dispatch('pointerup', { pointerId: 7, pointerType: 'mouse', button, clientX: to[0], clientY: to[1] });
  };
  const whole = () => {
    const [left, top, right, bottom] = reachOf(renderer);
    return left >= -1e-6 && top >= -1e-6 && right <= 1000 + 1e-6 && bottom <= 700 + 1e-6;
  };

  drag(2, [500, 350], [-9000, -9000]);
  assert.ok(whole(), 'the whole island may be shifted in the sea about it, but no part of it leaves the board');
  drag(1, [500, 350], [9000, 9000]);
  assert.ok(whole(), 'the same with the wheel pressed');
  assert.equal(view.selected, -1, 'and neither picks a territory');

  board.dispatch('pointerdown', { pointerId: 8, pointerType: 'mouse', button: 2, clientX: 500, clientY: 350 });
  assert.equal(board.style.cursor, 'grabbing', 'while the button is held, the cursor says the map is being dragged');
  board.dispatch('pointermove', { pointerId: 8, pointerType: 'mouse', button: 2, clientX: 510, clientY: 350 });
  assert.equal(view.hover, -1, 'and no territory is marked under it meanwhile');
  board.dispatch('pointerup', { pointerId: 8, pointerType: 'mouse', button: 2, clientX: 510, clientY: 350 });
  assert.equal(board.style.cursor, 'default', 'then the cursor is let go of');

  wheel(6);                                                    // enlarged: there is island beyond the board's edges now
  const enlarged = held();
  assert.ok(enlarged[0] > 2, 'the island is well enlarged');
  drag(2, [500, 350], [560, 390]);
  assert.ok(nearly(renderer.zoom, enlarged[0]) && nearly(renderer.panX, enlarged[1] + 60) && nearly(renderer.panY, enlarged[2] + 40),
    'the map follows the right button');
  drag(1, [500, 350], [470, 300]);
  assert.ok(nearly(renderer.panX, enlarged[1] + 30) && nearly(renderer.panY, enlarged[2] - 10), 'and the wheel pressed');

  // However far it is dragged, a third of the board goes on showing island.
  drag(2, [500, 350], [-9000, -9000]);
  let [left, top, right, bottom] = reachOf(renderer);
  assert.ok(right >= 1000 / 3 - 1e-6 && bottom >= 700 / 3 - 1e-6, 'dragged away up and to the left');
  drag(1, [500, 350], [9000, 9000]);
  [left, top, right, bottom] = reachOf(renderer);
  assert.ok(left <= 1000 - 1000 / 3 + 1e-6 && top <= 700 - 700 / 3 + 1e-6, 'and away down and to the right');

  let stopped = 0;
  board.dispatch('contextmenu', { preventDefault: () => { stopped++; } });
  board.dispatch('mousedown', { button: 1, preventDefault: () => { stopped++; } });
  assert.equal(stopped, 2, 'the right button brings up no menu of the browser\'s, and the wheel pressed starts no scroll');
  board.dispatch('mousedown', { button: 0, preventDefault: () => { stopped++; } });
  assert.equal(stopped, 2, 'a click is left to the browser');
});

test('on a touch screen a finger moves the map, two fingers enlarge it, and a touch that stays put is a tap', () => {
  // The board lies 100 pixels below the top of the page, and the touches are told in page coordinates.
  const app = boot({ touch: true, board: { left: 0, top: 100, width: 390, height: 700 }, panel: { left: 0, top: 400, width: 390, height: 400 } });
  const { renderer, view } = app.context.diceWars;
  startIntoHumanTurn(app);
  layIsland(app, 3);
  app.draw();
  const board = app.el('board');
  const touch = (type, id, [x, y]) => board.dispatch(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y + 100 });
  const held = () => [renderer.zoom, renderer.panX, renderer.panY];
  const near = (a, b) => a.every((n, i) => nearly(n, b[i]));
  const g = game(app);
  const answers = (id) => {
    const spot = spotOf(app, id);
    return renderer.territoryAt(spot.clientX, spot.clientY) === id;
  };
  const mine = g.territoriesOf(g.current).find((id) => g.dice[id] >= 2 && answers(id));
  assert.ok(mine != null, 'a territory of yours to tap');
  const spot = spotOf(app, mine);
  const at = [spot.clientX, spot.clientY];
  const opened = held();

  touch('pointerdown', 1, at);
  assert.equal(view.selected, -1, 'nothing is picked until the finger lifts: it may yet be off to move the map');
  touch('pointerup', 1, at);
  assert.equal(view.selected, mine, 'a touch that stays put is a tap');
  assert.ok(near(held(), opened), 'and moves nothing');
  const waver = [at[0] + 4, at[1] - 3];
  touch('pointerdown', 1, at);
  touch('pointermove', 1, waver);
  assert.equal(view.selected, mine, 'a finger that wavers a little has not begun a drag');
  touch('pointerup', 1, waver);
  assert.equal(view.selected, -1, 'and still taps: the same territory again lets it go');
  assert.ok(near(held(), opened), 'the map has not moved');
  touch('pointerdown', 1, at);
  touch('pointercancel', 1, at);                              // the browser took the gesture back
  assert.equal(view.selected, -1, 'a touch taken back taps nothing');

  // Two fingers enlarge the island about their middle, and pick nothing.
  const middle = [195, 350];
  const stood = renderer.offBoard(middle[0], middle[1]);
  const before = held();
  touch('pointerdown', 1, [145, 350]);
  touch('pointerdown', 2, [245, 350]);
  touch('pointermove', 1, [115, 350]);
  touch('pointermove', 2, [275, 350]);
  const pinched = held();
  assert.ok(pinched[0] > before[0] * 1.5, 'parting, they enlarge it');
  const [sx, sy] = renderer.offBoard(middle[0], middle[1]);
  assert.ok(nearly(sx, stood[0]) && nearly(sy, stood[1]), 'about the middle of them: the island does not stir there');
  assert.equal(view.selected, -1, 'and pick nothing');

  // The finger left behind goes on to move the map, as a finger does.
  touch('pointerup', 1, [115, 350]);
  const afterLift = held();
  touch('pointermove', 2, [295, 350]);
  assert.ok(near(held(), [afterLift[0], afterLift[1] + 20, afterLift[2]]), 'the finger left behind carries the map');
  touch('pointerup', 2, [295, 350]);
  assert.equal(view.selected, -1, 'and picks nothing');

  // A finger that travels carries the map from where it set out, and is no tap.
  const from = held();
  touch('pointerdown', 3, [200, 500]);
  touch('pointermove', 3, [205, 503]);                        // too little to be a drag yet
  assert.ok(near(held(), from), 'a finger that has barely travelled has moved nothing');
  touch('pointermove', 3, [260, 500]);
  assert.ok(near(held(), [from[0], from[1] + 60, from[2]]), 'and one that travels carries the map from where it set out');
  touch('pointerup', 3, [260, 500]);
  assert.equal(view.selected, -1, 'and is no tap');

  // Two fingers closing make it smaller, and no smaller than the whole island.
  const large = held();
  touch('pointerdown', 1, [60, 350]);
  touch('pointerdown', 2, [330, 350]);
  for (const spread of [200, 120, 40, 10]) {
    touch('pointermove', 1, [195 - spread / 2, 350]);
    touch('pointermove', 2, [195 + spread / 2, 350]);
  }
  assert.ok(renderer.zoom < large[0] && Math.abs(renderer.zoom - 1) < 1e-9, 'closed, they bring it back to the whole island, and no smaller');
  touch('pointerup', 1, [190, 350]);
  touch('pointerup', 2, [200, 350]);
  assert.equal(view.selected, -1, 'and nothing was picked along the way');
});

test('a finger that drags the map is no tap, even when it lifts where a territory could be picked', () => {
  const app = boot({ touch: true, board: { left: 0, top: 100, width: 390, height: 700 }, panel: { left: 0, top: 400, width: 390, height: 400 } });
  const { renderer, view } = app.context.diceWars;
  startIntoHumanTurn(app);
  layIsland(app, 3);
  app.draw();
  const board = app.el('board');
  const touch = (type, id, [x, y]) => board.dispatch(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y + 100 });
  const g = game(app);
  const spot = (id) => spotOf(app, id);
  const answers = (id) => { const s = spot(id); return renderer.territoryAt(s.clientX, s.clientY) === id; };
  const mine = g.territoriesOf(g.current).find((id) => g.dice[id] >= 2 && answers(id));
  assert.ok(mine != null, 'a territory that a tap would pick');
  const at = [spot(mine).clientX, spot(mine).clientY];
  const before = [renderer.panX, renderer.panY];
  touch('pointerdown', 4, at);
  touch('pointermove', 4, [at[0] - 5, at[1]]);                 // too little to be a drag yet
  touch('pointermove', 4, [at[0] - 24, at[1]]);                // and then it travels
  const moved = renderer.panX - before[0];
  assert.ok(moved < -8, 'the finger carries the map with it');
  assert.equal(renderer.territoryAt(at[0] + moved, at[1] + (renderer.panY - before[1])), mine, 'and the same territory lies under it where it lifts');
  touch('pointerup', 4, [at[0] - 24, at[1]]);
  assert.equal(view.selected, -1, 'a finger that has travelled is no tap, wherever it lifts');
});

test('a touch that began while it was not your turn is no tap when your turn comes round', () => {
  const app = boot({ touch: true, board: { left: 0, top: 100, width: 390, height: 700 }, panel: { left: 0, top: 400, width: 390, height: 400 } });
  const { renderer, view, app: state } = app.context.diceWars;
  startIntoHumanTurn(app);
  layIsland(app, 3);
  app.draw();
  const board = app.el('board');
  const touch = (type, id, [x, y]) => board.dispatch(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y + 100 });
  const g = game(app);
  const spot = (id) => spotOf(app, id);
  const mine = g.territoriesOf(g.current).find((id) => g.dice[id] >= 2 && renderer.territoryAt(spot(id).clientX, spot(id).clientY) === id);
  assert.ok(mine != null, 'a territory that a tap would pick');
  const at = [spot(mine).clientX, spot(mine).clientY];
  state.phase = 'ai';                                          // the computer is taking its turn
  touch('pointerdown', 5, at);
  state.phase = 'human';                                       // your turn comes round while the finger rests
  touch('pointerup', 5, at);
  assert.equal(view.selected, -1, 'nothing is picked');
});

test('on a touch screen the island in play fills the board it is given, as far as a third larger and never so far that a die or a tag is cut off; with a mouse it fits the board', () => {
  const upright = { board: { left: 0, top: 100, width: 360, height: 347 }, panel: { left: 0, top: 247, width: 360, height: 400 } };
  const sideways = { board: { left: 0, top: 54, width: 564, height: 336 }, panel: { left: 184, top: 54, width: 380, height: 336 } };
  const finger = boot({ ...upright, touch: true });
  const mouse = boot(upright);
  const fills = (app) => app.context.diceWars.renderer.fill;
  assert.equal(fills(finger), false, 'the island on show is seen whole, on a touch screen too');
  assert.equal(fills(mouse), false);
  startIntoHumanTurn(finger);
  startIntoHumanTurn(mouse);
  assert.equal(fills(finger), true, 'in play a touch screen opens on the island filling the board');
  assert.equal(fills(mouse), false, 'and a mouse on the island fitting it');

  /** The island's land as wide as it is drawn on the board. */
  const land = (renderer) => {
    const side = renderer.s * renderer.zoom;
    let x0 = Infinity;
    let x1 = -Infinity;
    for (const cell of renderer.landCells) {
      const [x] = renderer.onBoard(renderer.centres[cell * 2], renderer.centres[cell * 2 + 1]);
      x0 = Math.min(x0, x - side);
      x1 = Math.max(x1, x + side);
    }
    return x1 - x0;
  };
  for (const [name, screen, width, height] of [['upright', upright, 360, 347], ['sideways', sideways, 564, 336]]) {
    const hand = boot({ ...screen, touch: true });
    startIntoHumanTurn(hand);
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const renderer = layIsland(hand, seed);
      assert.equal(renderer.zoom, renderer.fillZoom, `${name}, seed ${seed}: enlarged by as much as fills the board`);
      assert.ok(renderer.zoom >= 1 && renderer.zoom <= 1.3 + 1e-9, `${name}, seed ${seed}: no less than the fit, and at most a third more (${renderer.zoom})`);
      const [, top, , bottom] = reachOf(renderer);
      const spare = 2 * renderer.margin;
      assert.ok(top >= -1e-6 && bottom <= height + 1e-6, `${name}, seed ${seed}: no die or number tag is cut off at the top or the bottom (${top.toFixed(0)} to ${bottom.toFixed(0)})`);
      assert.ok(Math.abs(renderer.zoom - 1.3) < 1e-12 || land(renderer) >= width - spare - 1 || bottom - top >= height - spare - 1,
        `${name}, seed ${seed}: as far as a third larger, or until it fills the board (${land(renderer).toFixed(0)} wide on a board of ${width})`);
    }
  }
});

test('a territory is drawn the same size on every island: a small island lies whole on the board with sea about it, a large one keeps the size of its hexagons and reaches beyond the board, and the map is moved to see it all', () => {
  const screen = { board: { left: 0, top: 0, width: 1000, height: 700 }, panel: { left: 1020, top: 0, width: 272, height: 700 } };
  for (const touch of [false, true]) {
    const app = boot({ ...screen, touch });
    const { renderer } = app.context.diceWars;
    startIntoHumanTurn(app);
    const board = app.el('board');
    const name = touch ? 'touch' : 'mouse';
    const onBoard = (island) => {
      const [left, top, right, bottom] = reachOf(island);
      return left >= -1e-6 && top >= -1e-6 && right <= 1000 + 1e-6 && bottom <= 700 + 1e-6;
    };
    for (const seed of [1, 2, 3, 4, 5]) {
      const usual = layIsland(app, seed);
      assert.ok(nearly(usual.native, 1) && nearly(usual.zoom, touch ? usual.fillZoom : 1), `${name}, seed ${seed}: an island of the usual number of territories is drawn at the size that fits the board`);
      const hexagon = usual.s * usual.native;                   // the size of a hexagon on it, where it is not enlarged to fill
      if (!touch) {
        // Fewer territories, the same territory: the island is the smaller for it, and lies whole on the board. How
        // much room an island of ragged ground takes varies from one to another, so a compact one comes out larger.
        for (const count of [10, 15, 20]) {
          const few = layIsland(app, seed, count);
          const ratio = few.s * few.zoom / hexagon;
          assert.ok(few.zoom < 1 && nearly(few.zoom, few.native), `${name}, ${count} territories, seed ${seed}: opens smaller than a fit of it (${few.zoom.toFixed(2)})`);
          assert.ok(Math.abs(ratio - 1) < 0.4, `${name}, ${count} territories, seed ${seed}: hexagons as large as on an island of the usual number of territories (${ratio.toFixed(2)})`);
          assert.ok(onBoard(few), `${name}, ${count} territories, seed ${seed}: whole, it lies on the board`);
        }
      }
      // More territories: the island reaches beyond the board at the same size of hexagon.
      for (const count of [100]) {
        const many = layIsland(app, seed, count);
        const ratio = many.s * many.zoom / hexagon;
        assert.ok(many.zoom >= 1.7 && nearly(many.zoom, many.native), `${name}, ${count} territories, seed ${seed}: opened larger than the board has room for (${many.zoom.toFixed(2)})`);
        assert.ok(Math.abs(ratio - 1) < 0.2, `${name}, ${count} territories, seed ${seed}: hexagons as large as on an island of the usual number of territories (${ratio.toFixed(2)})`);
        const [left, top, right, bottom] = reachOf(many);
        assert.ok(left < 0 && right > 1000 && top < 0 && bottom > 700, `${name}, ${count} territories, seed ${seed}: it reaches beyond the board on every side`);
      }
    }
    layIsland(app, 3, 100);
    const [wasLeft, , wasRight] = reachOf(renderer);
    assert.ok(wasRight > 1000, `${name}: the island reaches beyond the board on the right`);
    const by = 900 - wasRight;                            // brings its right edge to 900, well onto the board
    board.dispatch('pointerdown', { pointerId: 7, pointerType: 'mouse', button: 2, clientX: 500, clientY: 350 });
    board.dispatch('pointermove', { pointerId: 7, pointerType: 'mouse', button: 2, clientX: 500 + by, clientY: 350 });
    board.dispatch('pointerup', { pointerId: 7, pointerType: 'mouse', button: 2, clientX: 500 + by, clientY: 350 });
    let [left, , right] = reachOf(renderer);
    assert.ok(nearly(left, wasLeft + by) && nearly(right, 900), `${name}: the map follows, and the island's right edge, beyond the board, comes into view (${right.toFixed(0)})`);
    for (let i = 0; i < 60; i++) board.dispatch('wheel', { deltaY: 100, deltaMode: 0, clientX: 500, clientY: 350 });
    assert.ok(Math.abs(renderer.zoom - 1) < 1e-9, `${name}: zooming out brings the whole island into view`);
    [left, , right] = reachOf(renderer);
    assert.ok(left >= -1e-6 && right <= 1000 + 1e-6, `${name}: whole, it lies on the board`);
    if (!touch) {
      // A small island is whole already: zooming out leaves it no smaller than its territories are on every island.
      const few = layIsland(app, 3, 10);
      for (let i = 0; i < 60; i++) board.dispatch('wheel', { deltaY: 100, deltaMode: 0, clientX: 500, clientY: 350 });
      assert.ok(nearly(renderer.zoom, few.native) && nearly(renderer.least, few.native), `${name}: a small island is not shrunk below the size of its territories (${renderer.zoom.toFixed(2)})`);
      assert.ok(onBoard(renderer), `${name}: and whole, it lies on the board`);
    }
  }
});

test('every number lies over the dice, so that none of them is hidden behind a tower standing in front of it', () => {
  const app = boot({ board: { left: 0, top: 0, width: 1000, height: 700 }, panel: { left: 1020, top: 0, width: 272, height: 700 } });
  const { diceWars } = app.context;
  const { DW, renderer } = diceWars;
  startIntoHumanTurn(app);
  /** An island of `territories`, every one packed with towers of sixteen dice, drawn on the board. */
  const crowd = (seed, territories) => {
    diceWars.app.game = new DW.Game(DW.generateMap(new DW.RNG(seed), { territories }), { players: 7, rng: new DW.RNG(seed), human: 0, maxDice: 16, start: DW.START_MAX });
    renderer.setGame(diceWars.app.game);
    app.draw();
    return renderer.stacks;
  };
  /** Whether a tower drawn after `stack` stands over the middle of its number. */
  const hidden = (stacks, i) => {
    const { tag } = stacks[i];
    const [x, y] = [tag.x + tag.w / 2, tag.y + tag.h / 2];
    return stacks.slice(i + 1).some((tower) => tower.cubes.some(([cx, cy, a]) => Math.abs(cx - x) < a && cy - a / 2 < y && y < cy + 1.5 * a));
  };
  // Every territory being of sixteen cells, the towers of an island crowded with full ones stand clear of one another's numbers.
  let covered = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const stacks = crowd(seed, 100);
    for (let i = 0; i < stacks.length; i++) if (hidden(stacks, i)) covered++;
  }
  assert.equal(covered, 0, 'no number lies where a tower in front of it is drawn');

  // Should one all the same, as where the dice of two territories stand two rows apart in one
  // column, the number is drawn over the tower and answers for itself.
  crowd(1, 27);
  const map = game(app).map;
  let pair = null;
  for (let row = 0; row < map.rows - 2 && !pair; row++) {
    for (let col = 0; col < map.cols && !pair; col++) {
      const above = row * map.cols + col;
      const below = above + 2 * map.cols;
      if (map.land[above] && map.land[below] && map.cellOwner[above] !== map.cellOwner[below]) pair = [above, below];
    }
  }
  assert.ok(pair, 'two territories, one above the other');
  const [above, below] = pair.map((cell) => map.cellOwner[cell]);
  game(app).territories[above].centre = pair[0];
  game(app).territories[below].centre = pair[1];
  game(app).dice[above] = 16;
  game(app).dice[below] = 16;
  renderer.setGame(diceWars.app.game);
  app.draw();
  const { stacks } = renderer;
  const back = stacks.findIndex((tower) => tower.id === above);
  assert.ok(back >= 0 && stacks.slice(back + 1).some((tower) => tower.id === below), 'the territory below is drawn after the one above, in front of it');
  assert.ok(hidden(stacks, back), 'its tower stands over the number of the territory behind');
  const { tag } = stacks[back];
  const [px, py] = renderer.onBoard(tag.x + tag.w / 2, tag.y + tag.h / 2);
  assert.equal(renderer.territoryAt(px, py), above, 'and the number answers for itself');
});

test('a menu sheet standing beside the board hides a width of it, and the island on show is laid out in what is left', () => {
  const screen = { left: 0, top: 0, width: 640, height: 360 };
  const hidden = (app) => {
    const { renderer } = app.context.diceWars;
    return [renderer.aside, renderer.cover];
  };
  const beside = (top) => boot({ board: screen, panel: { left: 260, top, width: 380, height: 360 }, touch: true });
  const app = beside(0);
  assert.deepEqual(hidden(app), [380, 0], 'a sheet the height of the board, at its side');
  assert.equal(app.el('menu-overlay').getAttribute('aria-modal'), 'true', 'over the board, it is a dialog');
  assert.equal(app.context.diceWars.renderer.zoom, 1, 'the island on show is seen whole');
  for (const seed of [1, 2, 3, 4, 5]) {
    const renderer = layIsland(app, seed);
    app.draw();
    assert.ok(renderer.s >= 2, `seed ${seed}: the island is laid out`);
    for (const tower of renderer.stacks) {
      assert.ok(tower.x >= 0 && tower.x + tower.w <= 260, `seed ${seed}: tower ${tower.id} is clear of the sheet`);
      assert.ok(tower.y >= 0 && tower.tag.y + tower.tag.h <= 360, `seed ${seed}: and on the board`);
    }
  }
  assert.deepEqual(hidden(beside(10)), [380, 0], 'known for what it is while still rising into place, a little low');
  assert.deepEqual(hidden(boot({ board: screen, panel: { left: 0, top: 200, width: 640, height: 160 } })), [0, 160], 'one lying across the board hides a height of it');
  assert.deepEqual(hidden(boot({ board: screen, panel: { left: 0, top: 0, width: 640, height: 360 } })), [0, 360], 'and one lying over all of it, all of it');
});

test('when nothing moves but the score, the island stands where the player has put it', () => {
  // On a phone the score steps up to the screen's corner under a sheet or a dialog, and the island is laid out afresh for it.
  const app = boot({ touch: true, score: { width: 96, height: 34 }, board: { left: 0, top: 100, width: 390, height: 480 }, panel: { left: 0, top: 280, width: 390, height: 300 } });
  const { renderer } = app.context.diceWars;
  startIntoHumanTurn(app);
  const board = app.el('board');
  for (let i = 0; i < 5; i++) board.dispatch('wheel', { deltaY: -100, deltaMode: 0, clientX: 200, clientY: 300 });
  board.dispatch('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 2, clientX: 200, clientY: 300 });
  board.dispatch('pointermove', { pointerId: 1, pointerType: 'mouse', button: 2, clientX: 250, clientY: 300 });
  board.dispatch('pointerup', { pointerId: 1, pointerType: 'mouse', button: 2, clientX: 250, clientY: 300 });
  const stood = plain(renderer.pose());
  assert.ok(stood.size > renderer.s * 1.3, 'the island is enlarged, and moved');
  const inCorner = renderer.keepClear;
  assert.deepEqual(plain(inCorner), { left: 10, top: 10, right: 106, bottom: 44 });
  const stands = () => {
    const pose = renderer.pose();
    return nearly(pose.size, stood.size) && nearly(pose.x, stood.x) && nearly(pose.y, stood.y);
  };
  renderer.keepClearOf({ left: 10, top: -90, right: 106, bottom: -56 });     // the score up in the screen's corner, over the top bar
  assert.ok(stands(), 'the island stands where it was with the score gone from its corner');
  renderer.keepClearOf(inCorner);
  assert.ok(stands(), 'and when the score comes back');
});

test('how the map is enlarged and moved is told in both languages, for a finger as well as a mouse', () => {
  const app = boot();
  const { DW } = app.context;
  const keys = ['hint.map', 'hint.touch', 'board.aria'];
  const words = (code) => {
    DW.setLang(code);
    return keys.map((key) => DW.t(key));
  };
  const english = words('en');
  const russian = words('ru');
  keys.forEach((key, i) => {
    assert.notEqual(english[i], key, `${key} in English`);
    assert.notEqual(russian[i], key, `${key} in Russian`);
    assert.notEqual(english[i], russian[i]);
  });
  const page = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  for (const part of ['hint.map', 'hint.touch']) {
    assert.equal(page.split(`data-i18n="${part}"`).length, 2, `the hint's ${part} follows the language`);
  }
  assert.match(page, /data-i18n-aria="board[.]aria"/, 'and so does what the map is called for reading aloud');
  const style = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  assert.match(style, /\.board canvas \{[^}]*touch-action:\s*none/, 'the browser leaves a gesture on the map to the game');
});
