'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const DW = require('../js/engine.js');
const { settings } = require('../js/settings.js');

/** The browser's storage with `entries` already in it: each value as the JSON text it would hold. */
function storageOf(entries) {
  const held = new Map(Object.entries(entries));
  return {
    getItem: (key) => (held.has(key) ? held.get(key) : null),
    setItem: (key, value) => held.set(key, value),
    dump: () => Object.fromEntries(held),
  };
}

const plain = (value) => JSON.stringify(value);

test('a first visit has every setting at its usual value, in the browser\'s language', () => {
  for (const [language, lang] of [['en-US', 'en'], ['ru-RU', 'ru'], ['ru', 'ru'], ['fr-FR', 'en'], [undefined, 'en']]) {
    const loaded = settings.load(storageOf({}), { language });
    assert.deepEqual(plain(loaded), plain({
      players: 7, territories: DW.MAP_TERRITORIES, start: DW.START_DEFAULT, maxDice: DW.STACK_DEFAULT, terrain: DW.TERRAIN_DEFAULT, placement: DW.PLACEMENT_DEFAULT,
      speed: 0, sound: true, lang, score: 0,
    }), String(language));
  }
  assert.deepEqual([DW.MAP_MIN_TERRITORIES, DW.MAP_MAX_TERRITORIES, DW.STACK_MIN, DW.STACK_MAX], [10, 100, 2, 16], 'the bounds asked for');
  assert.equal(DW.STACK_DEFAULT, 8);
  assert.deepEqual([DW.TERRAIN_MIN, DW.TERRAIN_MAX, DW.TERRAIN_DEFAULT, DW.PLACEMENT_MIN, DW.PLACEMENT_MAX, DW.PLACEMENT_DEFAULT], [1, 3, 2, 1, 3, 3], 'terrain on a scale of three, the middle one unless chosen, and placement on one of three, at the end');
});

test('what was kept is had back as it was', () => {
  const loaded = settings.load(storageOf({
    'dicewars:players': '3', 'dicewars:territories': '41', 'dicewars:start': '4', 'dicewars:maxDice': '13',
    'dicewars:terrain': '3', 'dicewars:placement': '1',
    'dicewars:speed': '2', 'dicewars:sound': 'false', 'dicewars:lang': '"ru"', 'dicewars:score': '-23',
  }), { language: 'en-US' });
  assert.deepEqual(plain(loaded), plain({
    players: 3, territories: 41, start: 4, maxDice: 13, terrain: 3, placement: 1, speed: 2, sound: false, lang: 'ru', score: -23,
  }));
});

test('a value out of range is brought to the nearest end, and whole', () => {
  const loaded = settings.load(storageOf({
    'dicewars:players': '9', 'dicewars:territories': '3', 'dicewars:start': '0', 'dicewars:maxDice': '99.7',
    'dicewars:terrain': '9', 'dicewars:placement': '0',
    'dicewars:speed': '7',
  }), {});
  assert.deepEqual(plain(loaded), plain({
    players: DW.MAX_PLAYERS, territories: DW.MAP_MIN_TERRITORIES, start: DW.START_MIN, maxDice: DW.STACK_MAX,
    terrain: DW.TERRAIN_MAX, placement: DW.PLACEMENT_MIN,
    speed: settings.SPEEDS.length - 1, sound: true, lang: 'en', score: 0,
  }));
  const low = settings.load(storageOf({
    'dicewars:players': '1', 'dicewars:territories': '999', 'dicewars:start': '8', 'dicewars:maxDice': '1', 'dicewars:speed': '-4',
    'dicewars:terrain': '-2', 'dicewars:placement': '12',
  }), {});
  assert.deepEqual(plain(low), plain({
    players: DW.MIN_PLAYERS, territories: DW.MAP_MAX_TERRITORIES, start: DW.START_MAX, maxDice: DW.STACK_MIN,
    terrain: DW.TERRAIN_MIN, placement: DW.PLACEMENT_MAX,
    speed: 0, sound: true, lang: 'en', score: 0,
  }));
  assert.equal(settings.load(storageOf({ 'dicewars:maxDice': '"7.9"' }), {}).maxDice, 7, 'whole numbers only');
  assert.equal(settings.load(storageOf({ 'dicewars:terrain': '2.9' }), {}).terrain, 2);
  assert.equal(settings.load(storageOf({ 'dicewars:placement': '2.9' }), {}).placement, 2);
});

test('anything that cannot be made sense of counts as nothing kept', () => {
  for (const spoiled of ['"many"', 'null', '{"points": 3}', '[3]', 'NaN', '', 'undefined']) {
    const loaded = settings.load(storageOf({
      'dicewars:players': spoiled, 'dicewars:territories': spoiled, 'dicewars:start': spoiled, 'dicewars:maxDice': spoiled,
      'dicewars:terrain': spoiled, 'dicewars:placement': spoiled,
      'dicewars:speed': spoiled, 'dicewars:sound': spoiled, 'dicewars:lang': spoiled, 'dicewars:score': spoiled,
    }), {});
    assert.deepEqual(plain(loaded), plain({
      players: 7, territories: DW.MAP_TERRITORIES, start: DW.START_DEFAULT, maxDice: DW.STACK_DEFAULT, terrain: DW.TERRAIN_DEFAULT, placement: DW.PLACEMENT_DEFAULT,
      speed: 0, sound: true, lang: 'en', score: 0,
    }), spoiled);
  }
});

test('the score is a plain whole number, and may be below zero', () => {
  assert.equal(settings.load(storageOf({ 'dicewars:score': '-7' }), {}).score, -7);
  assert.equal(settings.load(storageOf({ 'dicewars:score': '12.9' }), {}).score, 12, 'whole points only');
  assert.equal(settings.load(storageOf({ 'dicewars:score': '-0.5' }), {}).score, 0, 'towards zero, as before');
  assert.equal(settings.load(storageOf({ 'dicewars:score': '"7"' }), {}).score, 0, 'a number in quotes is not a score');
  assert.equal(settings.load(storageOf({ 'dicewars:score': 'Infinity' }), {}).score, 0, 'nor is an infinite one');
});

test('the old fast switch is honoured as the fast speed, until a speed of its own is kept', () => {
  assert.equal(settings.load(storageOf({ 'dicewars:fast': 'true' }), {}).speed, 1);
  assert.equal(settings.load(storageOf({ 'dicewars:fast': 'false' }), {}).speed, 0);
  assert.equal(settings.load(storageOf({ 'dicewars:fast': 'true', 'dicewars:speed': '2' }), {}).speed, 2);
  assert.equal(settings.load(storageOf({ 'dicewars:fast': 'true', 'dicewars:speed': '0' }), {}).speed, 0);
});

test('a value is kept as JSON under the prefix', () => {
  const storage = storageOf({});
  settings.save(storage, 'maxDice', 16);
  settings.save(storage, 'lang', 'ru');
  settings.save(storage, 'sound', false);
  assert.deepEqual(storage.dump(), { 'dicewars:maxDice': '16', 'dicewars:lang': '"ru"', 'dicewars:sound': 'false' });
  assert.equal(settings.load(storage, {}).maxDice, 16, 'and read back');
});

test('blocked storage is no obstacle: nothing is kept, nothing is had, and nothing throws', () => {
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.doesNotThrow(() => settings.save(blocked, 'players', 5));
  assert.deepEqual(plain(settings.load(blocked, { language: 'ru-RU' })), plain({
    players: 7, territories: DW.MAP_TERRITORIES, start: DW.START_DEFAULT, maxDice: DW.STACK_DEFAULT, terrain: DW.TERRAIN_DEFAULT, placement: DW.PLACEMENT_DEFAULT,
    speed: 0, sound: true, lang: 'ru', score: 0,
  }));
});

test('there are three speeds, each plainly quicker than the one before', () => {
  assert.deepEqual(Array.from(settings.SPEEDS, (speed) => speed.name), ['normal', 'fast', 'fastest']);
  assert.equal(settings.SPEEDS[0].pace, 1, 'the usual pauses');
  for (let i = 1; i < settings.SPEEDS.length; i++) assert.ok(settings.SPEEDS[i].pace < settings.SPEEDS[i - 1].pace / 2, settings.SPEEDS[i].name);
  assert.ok(settings.SPEEDS[2].pace <= 0.1, 'and the last is all but instant');
});
