/* Dice Wars — sound effects synthesised with Web Audio, so there are no audio files. */
(function (root) {
  'use strict';

  class Sound {
    constructor() {
      this.ctx = null;
      this.enabled = true;
    }

    /** Browsers only allow audio after a user gesture; call this on clicks and keys. */
    unlock() {
      try {
        if (!this.ctx) {
          const AudioContext = window.AudioContext || window.webkitAudioContext;
          if (AudioContext) this.ctx = new AudioContext();
        }
        if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
      } catch (error) {
        this.enabled = false;         // no audio here: carry on in silence
      }
    }

    tone(frequency, at, duration, type, volume, glide) {
      const ctx = this.ctx;
      const start = ctx.currentTime + at;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(frequency, start);
      if (glide) osc.frequency.exponentialRampToValueAtTime(glide, start + duration);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.03);
    }

    /** A short burst of filtered noise: dice knocking together. */
    rattle(at, volume) {
      const ctx = this.ctx;
      const frames = Math.ceil(0.06 * ctx.sampleRate);
      const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 2300;
      filter.Q.value = 1.1;
      const gain = ctx.createGain();
      gain.gain.value = volume;
      source.connect(filter).connect(gain).connect(ctx.destination);
      source.start(ctx.currentTime + at);
    }

    play(name) {
      if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
      switch (name) {
        case 'click': this.tone(620, 0, 0.06, 'triangle', 0.12); break;
        case 'pop': this.tone(880 + Math.random() * 160, 0, 0.05, 'sine', 0.07); break;
        case 'dice': for (let i = 0; i < 8; i++) this.rattle(i * 0.035 + i * i * 0.006, 0.16); break;
        case 'win': [523, 659, 784].forEach((f, i) => this.tone(f, i * 0.07, 0.16, 'triangle', 0.16)); break;
        case 'lose': this.tone(300, 0, 0.22, 'sawtooth', 0.06, 170); break;
        case 'turn': [784, 1175].forEach((f, i) => this.tone(f, i * 0.09, 0.2, 'sine', 0.14)); break;
        case 'supply': this.tone(440, 0, 0.1, 'triangle', 0.08, 660); break;
        case 'victory': [523, 659, 784, 1047, 784, 1047].forEach((f, i) => this.tone(f, i * 0.12, 0.3, 'triangle', 0.16)); break;
        case 'defeat': [392, 330, 262].forEach((f, i) => this.tone(f, i * 0.2, 0.4, 'triangle', 0.14)); break;
        default: throw new Error('unknown sound ' + name);
      }
    }
  }

  root.DW = Object.assign(root.DW || {}, { Sound });
})(typeof self !== 'undefined' ? self : this);
