/* Dice Wars — fireworks for a victory: rockets rise from the foot of the screen and burst into sparks. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DW = Object.assign(root.DW || {}, factory());
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TAU = Math.PI * 2;
  const GOLD = [255, 210, 74];
  const COLOURS = [GOLD, [255, 255, 255], [255, 154, 138], [232, 106, 156], [143, 111, 216], [78, 168, 232], [70, 179, 123], [240, 162, 58]];
  const SHOW = 20000;            // how long the rockets keep going up, in milliseconds
  const SALVO = 2200;            // of which the last part is one rapid salvo
  // On a screen of 1280 by 800: how fast a spark sets out, in pixels a second,
  // and how hard the earth pulls on it. Both are scaled to the screen.
  const SPEED = 300;
  const GRAVITY = 220;

  class Fireworks {
    /** `rng` gives numbers from 0 up to 1. `onLaunch` and `onBurst` are called as each rocket goes up and bursts. */
    constructor(canvas, rng) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.rng = rng || Math.random;
      this.rockets = [];
      this.sparks = [];
      this.flashes = [];             // the light of each burst as it goes off
      this.running = false;
      this.nextLaunch = 0;
      this.until = 0;
      this.salvo = false;
      this.last = 0;
      this.w = 800;
      this.h = 600;
      this.unit = 1;
      this.onLaunch = null;
      this.onBurst = null;
    }

    /** The show: `SHOW` milliseconds of rockets, a salvo to finish, then the last sparks die out. `now` is in milliseconds. */
    start(now) {
      this.canvas.hidden = false;   // it has to be on show to be measured
      this.resize();
      this.rockets = [];
      this.sparks = [];
      this.flashes = [];
      this.running = true;
      this.last = now;
      this.until = now + SHOW;
      this.salvo = false;
      this.nextLaunch = now;
    }

    /** Ends the show at once and clears the sky. */
    stop() {
      if (!this.running) return;
      this.running = false;
      this.rockets = [];
      this.sparks = [];
      this.flashes = [];
      this.canvas.hidden = true;
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }

    /** Follows the canvas, which lies over the whole screen. */
    resize() {
      const w = this.canvas.clientWidth || this.w;
      const h = this.canvas.clientHeight || this.h;
      const dpr = Math.min(2, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));
      this.w = w;
      this.h = h;
      // The size of a burst is scaled to the screen: to its area on the whole, and
      // never more than to its width, so that one on a narrow phone stays in view.
      this.unit = Math.max(0.45, Math.sqrt(Math.sqrt((w * h) / (1280 * 800)) * (w / 1280)));
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    /** A rocket leaves the foot of the screen and bursts, a second or so on, in the upper part of it. */
    launch(now) {
      const { w, h, rng } = this;
      const unit = this.unit;
      const dist = h * (0.5 + rng() * 0.35);                       // how far it has to rise: over the result panel
      const flight = 1.05 + rng() * 0.4;                           // and how long it takes, in seconds
      const spent = -50 * unit;                                    // its speed, still upwards, as it bursts
      const lift = (-2 * dist) / flight - spent;
      const side = Math.max(0.12, Math.min(0.3, (180 * unit) / w));   // keeps most of a burst on the screen
      this.rockets.push({
        x: w * (side + rng() * (1 - 2 * side)),
        y: h + 6,
        vx: (rng() - 0.5) * 60 * unit,
        vy: lift,
        slow: (spent - lift) / flight,                             // how quickly it loses its speed
        end: spent,
      });
      const salvo = now > this.until - SALVO;                      // the end comes in a rush
      this.nextLaunch = now + (salvo ? 150 : rng() < 0.22 ? 120 : 420 + rng() * 600);
      if (this.onLaunch) this.onLaunch();
    }

    /** A rocket bursts into sparks of one colour: a ball, a ring, or a willow of gold that droops. */
    burst(x, y) {
      const { rng } = this;
      const unit = this.unit;
      const roll = rng();
      const ring = roll < 0.22;
      const willow = roll > 0.85;
      const [r, g, b] = willow ? GOLD : COLOURS[Math.floor(rng() * COLOURS.length)];
      const count = Math.round((ring || willow ? 80 : 60 + rng() * 30) * Math.max(0.6, Math.min(1, unit)));
      const speed = SPEED * unit * (willow ? 1.1 : 1);
      this.flashes.push({ x, y, age: 0, life: 0.3, r, g, b });
      for (let i = 0; i < count; i++) {
        const angle = ring ? (TAU * i) / count + rng() * 0.06 : rng() * TAU;
        // Most sparks make for the outside of the burst, as in a shell; a few fall short of it.
        const reach = ring ? 0.96 + rng() * 0.08 : rng() < 0.15 ? 0.35 + rng() * 0.35 : 0.72 + rng() * 0.28;
        this.sparks.push({
          x, y,
          vx: Math.cos(angle) * speed * reach,
          vy: Math.sin(angle) * speed * reach,
          life: willow ? 2.3 + rng() * 0.9 : 1.2 + rng() * 0.8,  // seconds
          age: 0,
          r, g, b,
          drag: willow ? 1.6 : 1.2 + rng() * 0.4,                   // how quickly it loses speed
          weight: willow ? 1.6 : 1,                                 // and how hard it falls
          size: 2.2 + rng(),
          twinkle: rng() < 0.5 ? 0.6 + rng() * 0.8 : 0,            // how fast it flickers, if it does
          phase: rng() * TAU,
        });
      }
      if (this.onBurst) this.onBurst();
    }

    /** One frame of the show. */
    draw(now) {
      if (!this.running) return;
      const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
      this.last = now;
      const { w, h } = this;
      const unit = this.unit;
      const pull = GRAVITY * unit;
      if (now >= this.until - SALVO && !this.salvo) {
        this.salvo = true;                                           // the salvo begins now, whatever was planned
        this.nextLaunch = now;
      }
      if (now < this.until && now >= this.nextLaunch) this.launch(now);

      const ctx = this.ctx;
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';                     // sparks add their light
      ctx.lineCap = 'round';

      // Rockets, each drawn as the streak it left behind this frame.
      ctx.strokeStyle = 'rgba(255, 236, 170, 0.9)';
      ctx.lineWidth = 2 * unit;
      const flying = [];
      ctx.beginPath();
      for (const rocket of this.rockets) {
        const { x, y } = rocket;
        rocket.vy += rocket.slow * dt;
        rocket.x += rocket.vx * dt;
        rocket.y += rocket.vy * dt;
        ctx.moveTo(x, y);
        ctx.lineTo(rocket.x, rocket.y);
        if (rocket.vy >= rocket.end) this.burst(rocket.x, rocket.y);   // it has spent its speed
        else flying.push(rocket);
      }
      ctx.stroke();
      this.rockets = flying;

      // The light of each burst as it goes off: a ball of it that swells and fades in a moment.
      const lighting = [];
      for (const flash of this.flashes) {
        flash.age += dt;
        if (flash.age >= flash.life) continue;
        const grown = flash.age / flash.life;
        const alpha = 0.9 * (1 - grown) * (1 - grown);
        const radius = (14 + 46 * grown) * unit;
        const glow = ctx.createRadialGradient(flash.x, flash.y, 0, flash.x, flash.y, radius);
        glow.addColorStop(0, 'rgba(255, 255, 255, ' + alpha.toFixed(3) + ')');
        glow.addColorStop(0.35, 'rgba(' + flash.r + ', ' + flash.g + ', ' + flash.b + ', ' + (alpha * 0.5).toFixed(3) + ')');
        glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(flash.x, flash.y, radius, 0, TAU);
        ctx.fill();
        lighting.push(flash);
      }
      this.flashes = lighting;

      // Sparks: streaks that thin out and fade, white-hot at first, some twinkling as
      // they go. Each is drawn twice, a wide faint streak under a thin bright one, for a glow.
      const burning = [];
      for (const spark of this.sparks) {
        spark.age += dt;
        if (spark.age >= spark.life) continue;
        const drag = Math.exp(-spark.drag * dt);
        spark.vx *= drag;
        spark.vy = spark.vy * drag + spark.weight * pull * dt;
        spark.x += spark.vx * dt;
        spark.y += spark.vy * dt;
        const left = 1 - spark.age / spark.life;                    // how much of its life is left
        let alpha = Math.min(1, left * 2.5);
        if (spark.twinkle && left < 0.6) alpha *= 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(now * 0.06 * spark.twinkle + spark.phase));
        const hot = Math.max(0, 1 - spark.age / (spark.life * 0.2));   // white at the start
        const colour = Math.round(spark.r + (255 - spark.r) * hot) + ', ' + Math.round(spark.g + (255 - spark.g) * hot) + ', '
          + Math.round(spark.b + (255 - spark.b) * hot);
        ctx.beginPath();
        ctx.moveTo(spark.x - spark.vx * 0.06, spark.y - spark.vy * 0.06);
        ctx.lineTo(spark.x, spark.y);
        ctx.strokeStyle = 'rgba(' + colour + ', ' + (alpha * 0.35).toFixed(3) + ')';
        ctx.lineWidth = spark.size * unit * (1.2 + 1.6 * left);
        ctx.stroke();                                                // the glow about it
        ctx.strokeStyle = 'rgba(' + colour + ', ' + alpha.toFixed(3) + ')';
        ctx.lineWidth = spark.size * unit * (0.7 + 0.3 * left);
        ctx.stroke();                                                // the bright streak itself
        burning.push(spark);
      }
      this.sparks = burning;
      ctx.globalCompositeOperation = 'source-over';

      if (now >= this.until && !this.rockets.length && !this.sparks.length) this.stop();
    }
  }

  return { Fireworks };
});
