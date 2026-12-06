'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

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
    this.text = '';
    this.found = new Map();
  }
  get className() { return Array.from(this.classes).join(' '); }
  set className(value) { this.classes = new Set(String(value).split(/\s+/).filter(Boolean)); }
  get textContent() { return this.text; }
  set textContent(value) { this.text = String(value); this.children = []; }
  set innerHTML(value) { this.children = []; this.text = ''; }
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
  getBoundingClientRect() { return { left: 0, top: 0, width: 1000, height: 700 }; }
  focus() {}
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

  const elements = new Map();
  const document = {
    title: '',
    documentElement: { lang: '' },
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new FakeElement(id === 'board' ? 'canvas' : 'div'));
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
    localStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false }),
    ResizeObserver: class { observe() {} },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  const context = vm.createContext(sandbox);

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const scripts = Array.from(html.matchAll(/<script src="([^"]+)"><\/script>/g), (match) => match[1]);
  assert.ok(scripts.length >= 2, 'index.html lists the game scripts');
  for (const file of scripts) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file });
  }

  return {
    context,
    clock,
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

/** Starts games until the human gets a turn: a seven-player opening can, rarely, wipe the player out first. */
function startIntoHumanTurn(app) {
  for (let tries = 0; tries < 20; tries++) {
    app.el(tries ? 'result-again' : 'start').dispatch('click');
    app.runUntilIdle();
    if (app.context.diceWars.app.phase === 'human') return;
  }
  assert.fail('never got a turn');
}

/** Plays on until it is the human's turn and an attack can be made by clicking both territories. */
function humanTurnWithAttack(app) {
  for (let tries = 0; tries < 60; tries++) {
    app.runUntilIdle();
    const { context } = app;
    const state = context.diceWars;
    if (state.app.phase !== 'human') return null;             // knocked out before getting a turn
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
      // A taller stack next door can be drawn over the spot.
      if (state.renderer.territoryAt(fromPoint.clientX, fromPoint.clientY) !== from) continue;
      if (state.renderer.territoryAt(toPoint.clientX, toPoint.clientY) !== to) continue;
      return { from, to, fromPoint, toPoint };
    }
    app.el('end-turn').dispatch('click');                      // nothing to attack: pass
  }
  assert.fail('never got a usable turn');
}

test('the page boots to the menu', () => {
  const app = boot();
  const { diceWars } = app.context;
  assert.equal(diceWars.app.phase, 'menu');
  assert.equal(app.el('menu-overlay').hidden, false);
  assert.equal(app.el('players-choice').children.length, 8 - 2 + 1, 'player count choices 2 to 8');
  assert.equal(app.el('players').children.length, 7 + 1, 'a chip per player plus the legend');
  assert.equal(game(app).players.length, 7, 'seven players by default');
  assert.ok(game(app).territories.length >= 18);
  assert.doesNotThrow(() => app.draw(), 'the board paints');
  assert.equal(app.timers.size, 0, 'nothing runs behind the menu');
  assert.equal(app.context.document.title, 'Dice Wars');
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

  app.el('result-again').dispatch('click');
  assert.equal(game(app).turnCount, 0, 'a fresh game begins');
  assert.equal(app.el('result-overlay').hidden, true);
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
  assert.equal(game(app).turnCount, 0, 'a fresh island is dealt behind the start screen');
});

test('clicking the map selects a territory and fights its neighbour', () => {
  const app = boot();
  const { diceWars } = app.context;
  startIntoHumanTurn(app);
  const plan = humanTurnWithAttack(app);
  assert.ok(plan, 'got a turn with something to attack');
  const board = app.el('board');
  const before = { owner: game(app).owner[plan.to], dice: Array.from(game(app).dice) };

  board.dispatch('pointerdown', plan.fromPoint);
  assert.equal(diceWars.view.selected, plan.from, 'the territory is selected');
  assert.ok(diceWars.view.targets.includes(plan.to), 'the enemy next door is a target');
  assert.equal(app.el('status').textContent, 'Now pick a highlighted enemy territory, or end your turn.');

  board.dispatch('pointerdown', plan.toPoint);
  assert.equal(diceWars.app.phase, 'battle');
  assert.equal(app.el('status').textContent, 'You attack ' + app.context.diceWars.DW.t('color.' + ['purple', 'orange', 'green', 'pink', 'blue', 'yellow', 'red', 'lime'][before.owner]));
  assert.equal(game(app).dice[plan.from], before.dice[plan.from], 'nothing changes until the dice settle');
  app.advance(400);
  assert.doesNotThrow(() => app.draw(), 'the battle overlay paints mid-roll');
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
});

test('switching language mid-game rewords whatever is on screen', () => {
  const app = boot();
  const { diceWars } = app.context;
  const t = diceWars.DW.t;
  const colours = ['purple', 'orange', 'green', 'pink', 'blue', 'yellow', 'red', 'lime'];
  startIntoHumanTurn(app);
  const plan = humanTurnWithAttack(app);
  assert.ok(plan, 'got a turn with something to attack');
  const defender = game(app).owner[plan.to];
  const board = app.el('board');
  board.dispatch('pointerdown', plan.fromPoint);
  board.dispatch('pointerdown', plan.toPoint);
  assert.equal(diceWars.app.phase, 'battle');

  app.el('lang').dispatch('click');                               // while the dice are still rolling
  assert.equal(app.el('status').textContent, 'Вы атакуете: ' + t('color.' + colours[defender]));
  assert.equal(diceWars.app.battle.labels.join('|'), 'Атака|Оборона');
  assert.equal(diceWars.app.battle.verdict, diceWars.app.battle.success ? 'Территория захвачена!' : 'Оборона выстояла');
  assert.equal(app.el('speed').textContent, 'Обычно', 'the rest of the controls follow');

  app.runUntilIdle();
  assert.equal(diceWars.app.phase, 'human');
  assert.equal(app.el('status').textContent, 'Ваш ход: выберите свою территорию хотя бы с 2 кубиками.');

  app.el('end-turn').dispatch('click');
  assert.equal(diceWars.app.phase, 'supply');
  const gain = app.el('status').textContent.split('+')[1];
  app.el('lang').dispatch('click');                               // and back, during the reinforcements
  assert.equal(app.el('status').textContent, 'You: +' + gain + ' in reinforcements');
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

test('settings buttons toggle and persist', () => {
  const saved = new Map();
  const app = boot();
  const { diceWars } = app.context;
  app.context.localStorage.setItem = (key, value) => saved.set(key, value);

  app.el('speed').dispatch('click');
  assert.equal(app.el('speed').textContent, 'Fast');
  assert.equal(app.el('speed').getAttribute('aria-pressed'), 'true');
  assert.equal(saved.get('dicewars:fast'), 'true');

  app.el('sound').dispatch('click');
  assert.equal(app.el('sound').classList.contains('is-muted'), true);
  assert.equal(app.el('sound').getAttribute('aria-pressed'), 'false');
  assert.equal(app.el('sound').title, 'Sound is off');
  assert.equal(saved.get('dicewars:sound'), 'false');

  app.el('speed').dispatch('click');
  assert.equal(app.el('speed').textContent, 'Normal', 'and back again');
});

test('the player count can be chosen before the game', () => {
  const app = boot();
  const { diceWars } = app.context;
  const buttons = app.el('players-choice').children;
  buttons[0].dispatch('click');                                // "2"
  assert.equal(buttons[0].textContent, '2');
  app.el('start').dispatch('click');
  assert.equal(game(app).players.length, 2);
});
