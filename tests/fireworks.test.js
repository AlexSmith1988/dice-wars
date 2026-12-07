'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const DW = require('../js/engine.js');
const { Fireworks } = require('../js/fireworks.js');
const { Sound } = require('../js/audio.js').DW;

const FRAME = 1000 / 60;             // one frame, in milliseconds
const SHOW = 20000;                  // how long the rockets keep going up

/** A canvas of the given size that counts what is drawn on it. */
function sky(width, height) {
  const drawn = { lines: 0 };
  const state = {};
  const ctx = new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'createRadialGradient') return () => ({ addColorStop() {} });
      return () => { if (key === 'lineTo') drawn.lines += 1; };
    },
    set(target, key, value) { target[key] = value; return true; },
  });
  const canvas = { hidden: true, width: 0, height: 0, clientWidth: width, clientHeight: height, getContext: () => ctx };
  return { canvas, drawn };
}

/** A show that has just begun, with every rocket and burst counted. `run(ms)` draws it forward frame by frame. */
function show(width, height, seed) {
  const { canvas, drawn } = sky(width, height);
  const random = new DW.RNG(seed);
  const fireworks = new Fireworks(canvas, () => random.next());
  const seen = { launches: [], bursts: [], ended: Infinity };
  const launch = fireworks.launch.bind(fireworks);
  fireworks.launch = (now) => { seen.launches.push(now); launch(now); };
  const burst = fireworks.burst.bind(fireworks);
  fireworks.burst = (x, y) => {
    const before = fireworks.sparks.length;
    burst(x, y);
    seen.bursts.push({ x, y, at: fireworks.last, sparks: fireworks.sparks.length - before });
  };
  let now = 0;
  fireworks.start(now);
  return {
    fireworks, canvas, drawn, seen,
    run(ms) {
      for (let left = ms; left > 0; left -= FRAME) {
        now += FRAME;
        fireworks.draw(now);
        if (!fireworks.running) seen.ended = Math.min(seen.ended, now);
      }
    },
  };
}

test('rockets rise, burst in the upper part of the screen, and the show ends by itself', () => {
  for (const [width, height] of [[1280, 800], [390, 844], [640, 360]]) {
    const { fireworks, canvas, drawn, seen, run } = show(width, height, 11);
    const where = `${width}x${height}`;
    assert.equal(fireworks.running, true, where);
    assert.equal(canvas.hidden, false, where);
    assert.deepEqual([canvas.width, canvas.height], [width, height], `${where}: the canvas covers the screen`);
    assert.equal(fireworks.sparks.length, 0, `${where}: nothing has burst yet`);
    const sized = Math.max(0.45, Math.sqrt(Math.sqrt((width * height) / (1280 * 800)) * (width / 1280)));
    assert.ok(Math.abs(fireworks.unit - sized) < 1e-9, `${where}: a burst is scaled to the screen, and never too small`);
    run(60 * 1000);

    assert.ok(seen.launches.length >= 20, `${where}: plenty of rockets went up`);
    assert.equal(seen.bursts.length, seen.launches.length, `${where}: every rocket burst`);
    assert.ok(seen.ended >= SHOW + 1000 && seen.ended <= SHOW + 6000, `${where}: the show lasted some twenty seconds, then the last sparks died (${seen.ended})`);
    for (const { x, y, sparks } of seen.bursts) {
      assert.ok(x >= 0 && x <= width, `${where}: a burst at x=${x} is on the screen`);
      assert.ok(y >= height * 0.08 && y <= height * 0.56, `${where}: a burst at y=${y} is in the upper part, over the result panel`);
      assert.ok(sparks >= 26 && sparks <= 90, `${where}: a burst of ${sparks} sparks`);
    }
    assert.ok(seen.bursts[0].at >= 1000 && seen.bursts[0].at <= 1600, `${where}: the first rocket took about a second to rise (${seen.bursts[0].at})`);
    assert.equal(fireworks.running, false, `${where}: the show is over`);
    assert.equal(canvas.hidden, true, `${where}: and the canvas is out of the way`);
    assert.equal(fireworks.sparks.length + fireworks.rockets.length, 0, `${where}: nothing is left in the sky`);
    assert.ok(drawn.lines > seen.launches.length * 26, `${where}: the sparks were drawn`);
  }
});

test('a burst is of one colour: its sparks spread out from it, fall, and die out', () => {
  const { fireworks, seen, run } = show(1280, 800, 5);
  while (!seen.bursts.length) run(FRAME);
  const { x, y, sparks: count } = seen.bursts[0];
  const sparks = fireworks.sparks.slice(0, count);                 // that first burst alone
  const setOut = sparks.map((s) => [s.vx, s.vy]);
  const away = (s) => Math.hypot(s.x - x, s.y - y);
  assert.equal(new Set(sparks.map((s) => [s.r, s.g, s.b].join(','))).size, 1, 'one colour a burst');
  assert.ok(sparks.every((s) => away(s) < 8), 'they all start at one point, give or take their first frame');
  run(300);
  assert.ok(sparks.every((s) => away(s) > 10), 'and spread out from it');
  assert.ok(sparks.every((s) => away(s) < 300), 'no farther than a burst goes');
  run(800);                                                    // 1.1 seconds in: all are still alight
  assert.ok(sparks.every((s) => fireworks.sparks.includes(s)), 'and live for over a second');
  const sideways = sparks.filter((s) => { const [vx, vy] = setOut[sparks.indexOf(s)]; return Math.abs(vy) < 0.08 * Math.hypot(vx, vy); });
  assert.ok(sideways.length >= 1, 'some set out sideways');
  assert.ok(sideways.every((s) => s.y > y + 30), 'and those have fallen under the pull of the earth');
  run(4000);
  assert.ok(sparks.every((s) => !fireworks.sparks.includes(s)), 'in the end they die out');
});

test('the show ends in a salvo', () => {
  for (const seed of [1, 2, 3, 4]) {
    const { seen, run } = show(1280, 800, seed);
    run(SHOW);
    const last = seen.launches.filter((at) => at >= SHOW - 2200).length;
    const before = seen.launches.filter((at) => at < SHOW - 2200 && at >= SHOW - 4400).length;
    assert.ok(last >= 10, `seed ${seed}: ${last} rockets went up in the last stretch`);
    assert.ok(last >= 2 * before, `seed ${seed}: at least twice as many as in the stretch before it (${before})`);
  }
});

test('stop ends the show at once, and nothing goes up afterwards', () => {
  const { fireworks, canvas, seen, run } = show(1280, 800, 9);
  run(3000);
  assert.ok(fireworks.rockets.length + fireworks.sparks.length > 0, 'the sky is busy');
  fireworks.stop();
  assert.equal(fireworks.running, false);
  assert.equal(canvas.hidden, true);
  assert.equal(fireworks.rockets.length + fireworks.sparks.length, 0, 'the sky is cleared');
  const gone = seen.launches.length;
  run(5000);
  assert.equal(seen.launches.length, gone, 'no more rockets go up');
  fireworks.stop();                                                 // once more does no harm
  assert.equal(canvas.hidden, true);
});

test('the canvas follows the screen, at no more than twice the pixel density', () => {
  const { canvas } = sky(390, 844);
  const fireworks = new Fireworks(canvas);
  fireworks.resize();
  assert.deepEqual([canvas.width, canvas.height], [390, 844]);
  assert.equal(fireworks.unit, 0.45, 'a burst on a phone is just under half its size on a desktop, and no smaller');
  global.window = { devicePixelRatio: 3 };
  try {
    fireworks.resize();
    assert.deepEqual([canvas.width, canvas.height], [780, 1688], 'sharp on a dense screen, but no denser than twice');
  } finally {
    delete global.window;
  }
  canvas.clientWidth = 0;                                           // not laid out for the moment: the last size stands
  fireworks.resize();
  assert.deepEqual([fireworks.w, fireworks.h], [390, 844]);
});

test('the fireworks are heard: a whistle as a rocket goes up, a thump as it bursts', () => {
  // A stand-in for Web Audio that counts what is asked of it.
  const made = { oscillators: 0, noise: 0 };
  const node = () => ({
    connect: (next) => next, start() {}, stop() {},
    frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
    gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, value: 0 },
    type: '', Q: { value: 0 },
  });
  const sound = new Sound();
  sound.ctx = {
    state: 'running', currentTime: 0, sampleRate: 8000, destination: {},
    createOscillator: () => { made.oscillators += 1; return node(); },
    createBufferSource: () => { made.noise += 1; return node(); },
    createGain: node, createBiquadFilter: node,
    createBuffer: (channels, frames) => ({ getChannelData: () => new Float32Array(frames) }),
  };
  const { fireworks, seen, run } = show(1280, 800, 2);
  fireworks.onLaunch = () => sound.play('launch');
  fireworks.onBurst = () => sound.play('burst');
  assert.deepEqual(made, { oscillators: 0, noise: 0 }, 'nothing is heard before a rocket goes up');
  run(4000);
  const heard = seen.launches.length + seen.bursts.length;
  assert.ok(heard >= 3);
  assert.deepEqual(made, { oscillators: heard, noise: heard }, 'each rocket whistles and hisses, each burst thumps and booms');
  assert.doesNotThrow(() => sound.play('dice'), 'the dice still rattle');
  assert.throws(() => sound.play('no such sound'), 'an unknown sound is still a mistake');
});
