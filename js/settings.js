/* Dice Wars — what the browser keeps from one visit to the next: the settings, and the score. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'), require('./i18n.js').DW);
  else root.DW = Object.assign(root.DW || {}, factory(root.DW, root.DW));
})(typeof self !== 'undefined' ? self : this, function (rules, text) {
  'use strict';

  const PREFIX = 'dicewars:';      // every value is kept under this prefix, as JSON

  // The speeds the game runs at. Each takes a share of the pauses of the one
  // before it, so that the difference from one to the next is plain to see.
  const SPEEDS = [
    { name: 'normal', pace: 1 },
    { name: 'fast', pace: 0.35 },
    { name: 'fastest', pace: 0.1 },
  ];

  /** Reads a whole number from `low` up to `high`; anything that is not a number counts as nothing kept, and takes the fallback. */
  const whole = (low, high) => (value, fallback) => rules.within(value, low, high, fallback);
  const flag = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
  const oneOf = (allowed) => (value, fallback) => (allowed.includes(value) ? value : fallback);
  /** The score has no bounds; it only has to be a plain number, kept whole. */
  const counted = (value) => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) || 0 : 0);

  // What is kept: the value it takes where nothing is kept (`fallback`, which may
  // depend on the browser's language), how a kept value is read (`read`), and
  // the name it was kept under before, if it had another (`was`).
  const KEPT = {
    players: { fallback: 7, read: whole(rules.MIN_PLAYERS, rules.MAX_PLAYERS) },
    territories: { fallback: rules.MAP_TERRITORIES, read: whole(rules.MAP_MIN_TERRITORIES, rules.MAP_MAX_TERRITORIES) },
    start: { fallback: rules.START_DEFAULT, read: whole(rules.START_MIN, rules.START_MAX) },
    maxDice: { fallback: rules.STACK_DEFAULT, read: whole(rules.STACK_MIN, rules.STACK_MAX) },
    terrain: { fallback: rules.TERRAIN_DEFAULT, read: whole(rules.TERRAIN_MIN, rules.TERRAIN_MAX) },
    placement: { fallback: rules.PLACEMENT_DEFAULT, read: whole(rules.PLACEMENT_MIN, rules.PLACEMENT_MAX) },
    speed: { fallback: 0, read: whole(0, SPEEDS.length - 1), was: ['fast', (fast) => (fast === true ? 1 : 0)] },
    sound: { fallback: true, read: flag },
    lang: { fallback: (browser) => (/^ru/i.test(browser.language || '') ? 'ru' : 'en'), read: oneOf(text.languages) },
    score: { fallback: 0, read: counted },
  };

  /** What storage holds under a name: undefined where there is nothing, or it cannot be made sense of. */
  function kept(storage, name) {
    let text = null;
    try {
      text = storage.getItem(PREFIX + name);
    } catch (error) {
      return undefined;            // storage is blocked: nothing can have been kept
    }
    if (text == null) return undefined;
    try {
      const value = JSON.parse(text);
      return value == null ? undefined : value;
    } catch (error) {
      return undefined;
    }
  }

  /** Everything as it was kept, with anything missing or spoiled back at its fallback. `browser` tells the browser's language. */
  function load(storage, browser) {
    const loaded = {};
    for (const [name, { fallback, read, was }] of Object.entries(KEPT)) {
      let value = kept(storage, name);
      if (value === undefined && was) value = was[1](kept(storage, was[0]));   // kept under its earlier name
      loaded[name] = read(value, typeof fallback === 'function' ? fallback(browser || {}) : fallback);
    }
    return loaded;
  }

  /** Keeps one value. Where storage is blocked it is quietly left unkept. */
  function save(storage, name, value) {
    try {
      storage.setItem(PREFIX + name, JSON.stringify(value));
    } catch (error) { /* storage is blocked: it will not survive the visit */ }
  }

  return { settings: { PREFIX, SPEEDS, load, save } };
});
