/* Dice Wars — game flow and interface wiring. */
(function () {
  'use strict';

  const DW = window.DW;
  const t = DW.t;
  const $ = (id) => document.getElementById(id);
  const STORE = 'dicewars:';
  const COLOR_KEYS = ['purple', 'orange', 'green', 'pink', 'blue', 'yellow', 'red', 'lime'];
  const ICONS = {
    income: '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="3"/><path d="M8 5.5v5M5.5 8h5"/></svg>',
    land: '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5l5.6 3.2v6.6L8 14.5l-5.6-3.2V4.7z"/></svg>',
  };

  const settings = { players: 7, fast: false, sound: true };

  function read(key, fallback) {
    try {
      const value = localStorage.getItem(STORE + key);
      return value == null ? fallback : JSON.parse(value);
    } catch (error) {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(STORE + key, JSON.stringify(value));
    } catch (error) { /* storage is blocked: settings simply won't persist */ }
  }

  settings.players = Math.min(DW.MAX_PLAYERS, Math.max(DW.MIN_PLAYERS, Number(read('players', 7)) || 7));
  settings.fast = read('fast', false) === true;
  settings.sound = read('sound', true) !== false;
  DW.setLang(read('lang', /^ru/i.test(navigator.language || '') ? 'ru' : 'en'));

  const canvas = $('board');
  const renderer = new DW.Renderer(canvas);
  const sound = new DW.Sound();
  const view = { hover: -1, selected: -1, targets: [], focus: null, pops: {} };
  // `run` numbers the current game: callbacks scheduled for an older run do nothing.
  const app = { game: null, phase: 'menu', battle: null, status: { key: 'tagline' }, timers: new Set(), run: 0, spectating: false, paused: null };
  let chips = [];

  const humanPlayer = () => app.game.players.find((p) => p.isHuman);
  const show = (el) => { el.hidden = false; };
  const hide = (el) => { el.hidden = true; };
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pace = (ms) => (settings.fast || reduceMotion ? ms * 0.35 : ms);

  function later(fn, ms) {
    const run = app.run;
    const id = setTimeout(() => {
      app.timers.delete(id);
      if (run === app.run) fn();
    }, ms);
    app.timers.add(id);
  }

  function cancelTimers() {
    for (const id of app.timers) clearTimeout(id);
    app.timers.clear();
  }

  function playerName(id) {
    return app.game.players[id].isHuman ? t('you') : t('color.' + COLOR_KEYS[id]);
  }

  /** `vars` may be a function, so a message that names a player can be shown again in another language. */
  function setStatus(key, vars) {
    app.status = { key, vars };
    renderStatus();
  }

  function renderStatus() {
    const { key, vars } = app.status;
    $('status').textContent = t(key, typeof vars === 'function' ? vars() : vars);
    $('status').classList.remove('status--warn');
  }

  let flashTimer = 0;

  /** Shows a warning in the status line for a moment, then restores it. */
  function flash(message) {
    const el = $('status');
    el.textContent = message;
    el.classList.add('status--warn');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(renderStatus, 1600);
  }

  function renderPlayers() {
    const box = $('players');
    box.innerHTML = '';
    chips = app.game.players.map((player) => {
      const el = document.createElement('div');
      el.className = 'player' + (player.isHuman ? ' is-you' : '');
      el.style.setProperty('--color', DW.SKINS[player.id].fill);
      el.style.setProperty('--ink', DW.SKINS[player.id].ink);
      el.innerHTML =
        '<span class="player__dot" aria-hidden="true"></span>' +
        '<span class="player__name"></span>' +
        '<span class="player__stat" data-title="income">' + ICONS.income + '<b></b></span>' +
        '<span class="player__stat" data-title="territories">' + ICONS.land + '<b></b></span>' +
        '<span class="player__stock"></span>';
      el.querySelectorAll('.player__stat').forEach((stat) => { stat.title = t(stat.dataset.title); });
      el.querySelector('.player__stock').title = t('stock');
      box.appendChild(el);
      const stats = el.querySelectorAll('.player__stat b');
      const chip = {
        el,
        name: el.querySelector('.player__name'),
        income: stats[0],
        land: stats[1],
        stock: el.querySelector('.player__stock'),
      };
      chip.name.textContent = playerName(player.id);
      return chip;
    });
    const legend = document.createElement('p');
    legend.className = 'legend';
    legend.innerHTML =
      '<span>' + ICONS.income + t('legend.income') + '</span>' +
      '<span>' + ICONS.land + t('territories') + '</span>' +
      '<span>' + t('legend.stock') + '</span>';
    box.appendChild(legend);
  }

  function updateHud() {
    const game = app.game;
    if (!game) return;
    const playing = app.phase !== 'menu' && app.phase !== 'over';
    game.players.forEach((player) => {
      const chip = chips[player.id];
      chip.el.classList.toggle('is-active', playing && player.id === game.current);
      chip.el.classList.toggle('is-out', !player.alive);
      chip.income.textContent = player.income;
      chip.land.textContent = player.territories;
      chip.stock.textContent = player.stock > 0 ? '+' + player.stock : '';
    });
    $('end-turn').disabled = app.phase !== 'human';
  }

  function renderPlayerChoices() {
    const box = $('players-choice');
    box.innerHTML = '';
    for (let count = DW.MIN_PLAYERS; count <= DW.MAX_PLAYERS; count++) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn';
      button.textContent = count;
      button.setAttribute('aria-pressed', String(count === settings.players));
      button.addEventListener('click', () => {
        settings.players = count;
        write('players', count);
        renderPlayerChoices();
      });
      box.appendChild(button);
    }
  }

  // The start screen's language switch: each language is named in its own words.
  const languageButtons = {};
  for (const [code, name] of Object.entries({ en: 'English', ru: 'Русский' })) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn';
    button.textContent = name;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => setLanguage(code));
    $('lang-choice').appendChild(button);
    languageButtons[code] = button;
  }

  function refreshControls() {
    $('speed').textContent = settings.fast ? t('speed.fast') : t('speed.normal');
    $('speed').setAttribute('aria-pressed', String(settings.fast));
    $('sound').classList.toggle('is-muted', !settings.sound);
    $('sound').title = settings.sound ? t('sound.on') : t('sound.off');
    $('sound').setAttribute('aria-label', settings.sound ? t('sound.on') : t('sound.off'));
    $('sound').setAttribute('aria-pressed', String(settings.sound));
    for (const code in languageButtons) languageButtons[code].setAttribute('aria-pressed', String(code === DW.lang));
    renderPlayerChoices();
  }

  function applyLanguage() {
    document.documentElement.lang = DW.lang;
    document.title = t('title');
    document.querySelector('meta[name="description"]').content = t('meta.description');
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
    document.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
    $('lang').textContent = DW.lang === 'en' ? 'RU' : 'EN';
    refreshControls();
    if (app.game) {
      renderPlayers();
      updateHud();
      renderStatus();
      if (app.battle) battleWords(app.battle);     // a roll may be on screen in the old language
    }
  }

  function setLanguage(code) {
    DW.setLang(code);
    write('lang', DW.lang);
    applyLanguage();
  }

  function newGame() {
    const rng = new DW.RNG((Date.now() ^ Math.floor(Math.random() * 0x100000000)) >>> 0);
    return new DW.Game(DW.generateMap(rng), { players: settings.players, rng, human: 0 });
  }

  function resetView() {
    view.hover = -1;
    view.selected = -1;
    view.targets = [];
    view.focus = null;
    view.pops = {};
    app.battle = null;
  }

  function startGame() {
    app.run += 1;
    cancelTimers();
    hide($('menu-overlay'));
    hide($('result-overlay'));
    $('resume').hidden = true;
    app.paused = null;
    app.spectating = false;
    resetView();
    app.game = newGame();
    renderer.setGame(app.game);
    renderPlayers();
    beginTurn();
  }

  /** The start screen, with a fresh island to look at behind it. */
  function showMenu() {
    app.run += 1;
    cancelTimers();
    hide($('result-overlay'));
    show($('menu-overlay'));
    $('resume').hidden = true;
    app.paused = null;
    app.spectating = false;
    app.phase = 'menu';
    resetView();
    app.game = newGame();
    renderer.setGame(app.game);
    renderPlayers();
    setStatus('tagline');
    updateHud();
  }

  /** Mid-game: the board stays as it is and the menu offers to resume. */
  function openMenu() {
    app.run += 1;
    cancelTimers();
    app.paused = { supply: app.phase === 'supply' };
    app.phase = 'menu';
    resetView();
    show($('menu-overlay'));
    $('resume').hidden = false;
    setStatus('tagline');
    updateHud();
  }

  function resume() {
    hide($('menu-overlay'));
    $('resume').hidden = true;
    const paused = app.paused;
    app.paused = null;
    if (paused && paused.supply) {
      while (app.game.placeDie() >= 0) { /* hand out the rest of that player's dice at once */ }
      app.game.endTurn();
    }
    beginTurn();
  }

  function beginTurn() {
    const game = app.game;
    if (game.winner >= 0) return finish();
    if (game.players[game.current].isHuman && !app.spectating) {
      app.phase = 'human';
      setStatus('status.pick');
      sound.play('turn');
    } else {
      app.phase = 'ai';
      setStatus('status.turn', () => ({ name: playerName(game.current) }));
      later(aiMove, pace(450));
    }
    updateHud();
  }

  function aiMove() {
    const game = app.game;
    const move = DW.ai.classic(game, game.current, game.rng);
    if (!move) return supply();
    fight(move.from, move.to, aiMove);
  }

  function supply() {
    const game = app.game;
    app.phase = 'supply';
    view.selected = -1;
    view.targets = [];
    view.hover = -1;
    const info = game.startSupply();
    setStatus('status.supply', () => ({ name: playerName(info.player), n: info.gain }));
    updateHud();
    sound.play('supply');
    later(placeNext, pace(500));
  }

  function placeNext() {
    const at = app.game.placeDie();
    if (at >= 0) {
      view.pops[at] = performance.now();
      sound.play('pop');
      updateHud();
      later(placeNext, pace(85));
    } else {
      view.pops = {};
      app.game.endTurn();
      later(beginTurn, pace(260));
    }
  }

  /** The overlay's captions; called again if the language changes mid-roll. */
  function battleWords(battle) {
    battle.labels = [t('battle.attack'), t('battle.defend')];
    battle.verdict = battle.success ? t('battle.won') : t('battle.held');
  }

  /** "You attack Yellow", "Orange attacks you", or "Orange attacks Green". */
  function battleStatus(attacker, defender) {
    const human = humanPlayer().id;
    if (attacker === human) return { key: 'status.battle.you', vars: () => ({ to: playerName(defender) }) };
    if (defender === human) return { key: 'status.battle.atYou', vars: () => ({ from: playerName(attacker) }) };
    return { key: 'status.battle', vars: () => ({ from: playerName(attacker), to: playerName(defender) }) };
  }

  /** Rolls the dice in the overlay, then applies the result and carries on. */
  function fight(from, to, next) {
    const game = app.game;
    app.phase = 'battle';
    view.selected = -1;
    view.targets = [];
    view.hover = -1;
    const battle = game.previewAttack(from, to);
    battle.attacker = game.owner[from];
    battle.defender = game.owner[to];
    battle.start = performance.now();
    battle.rollMs = pace(1000);
    app.battle = battle;
    battleWords(battle);
    view.focus = { from, to };
    const words = battleStatus(battle.attacker, battle.defender);
    setStatus(words.key, words.vars);
    updateHud();
    sound.play('dice');
    later(() => {
      game.applyAttack(from, to, battle.attackRolls, battle.defendRolls);
      sound.play(battle.success ? 'win' : 'lose');
      app.battle = null;
      view.focus = null;
      later(() => afterAction(next), pace(320));
    }, battle.rollMs + pace(650));
  }

  /** After an attack has been applied: check for knock-outs, then continue. */
  function afterAction(next) {
    const game = app.game;
    renderer.invalidate();
    updateHud();
    if (game.winner >= 0) return finish();
    if (!humanPlayer().alive && !app.spectating) return eliminated();
    next();
  }

  function humanTurn() {
    app.phase = 'human';
    setStatus('status.pick');
    updateHud();
  }

  function finish() {
    app.phase = 'over';
    updateHud();
    const won = humanPlayer().alive;
    sound.play(won ? 'victory' : 'defeat');
    showResult(won ? 'victory' : 'lost');
  }

  function eliminated() {
    app.phase = 'over';
    updateHud();
    sound.play('defeat');
    showResult('eliminated');
  }

  function showResult(kind) {
    const game = app.game;
    $('result-title').textContent = t('result.' + kind, { name: game.winner >= 0 ? playerName(game.winner) : '' });
    $('result-note').textContent = kind === 'eliminated'
      ? t('result.eliminatedNote')
      : t('result.turns', { n: game.turnCount });
    $('result-watch').hidden = kind !== 'eliminated';
    show($('result-overlay'));
    (kind === 'eliminated' ? $('result-watch') : $('result-again')).focus();
  }

  function select(id) {
    view.selected = id;
    view.targets = app.game.territories[id].neighbours.filter((n) => app.game.owner[n] !== app.game.current);
    setStatus('status.target');
    sound.play('click');
  }

  function deselect() {
    view.selected = -1;
    view.targets = [];
    setStatus('status.pick');
  }

  function clickTerritory(id) {
    const game = app.game;
    if (id < 0) return;
    if (view.selected < 0) {
      if (game.owner[id] !== game.current) return flash(t('status.notYours'));
      if (game.dice[id] < 2) return flash(t('status.tooFew'));
      return select(id);
    }
    if (id === view.selected) return deselect();
    if (game.canAttack(view.selected, id)) return fight(view.selected, id, humanTurn);
    if (game.owner[id] === game.current && game.dice[id] >= 2) return select(id);
    deselect();
    flash(t('status.notAdjacent'));
  }

  // ---- input ----

  const point = (event) => {
    const rect = canvas.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  };

  canvas.addEventListener('pointerdown', (event) => {
    if (app.phase !== 'human') return;
    clickTerritory(renderer.territoryAt(...point(event)));
  });

  canvas.addEventListener('pointermove', (event) => {
    const game = app.game;
    let useful = false;
    if (app.phase === 'human') {
      const id = renderer.territoryAt(...point(event));
      const mine = id >= 0 && game.owner[id] === game.current && game.dice[id] >= 2;
      useful = mine || (id >= 0 && view.selected >= 0 && game.canAttack(view.selected, id));
    }
    view.hover = useful ? renderer.territoryAt(...point(event)) : -1;
    canvas.style.cursor = useful ? 'pointer' : 'default';
  });

  canvas.addEventListener('pointerleave', () => { view.hover = -1; });

  $('start').addEventListener('click', startGame);
  $('resume').addEventListener('click', resume);
  $('end-turn').addEventListener('click', () => { if (app.phase === 'human') supply(); });
  $('menu').addEventListener('click', () => { if (app.phase === 'over') showMenu(); else openMenu(); });
  $('speed').addEventListener('click', () => {
    settings.fast = !settings.fast;
    write('fast', settings.fast);
    refreshControls();
  });
  $('sound').addEventListener('click', () => {
    settings.sound = !settings.sound;
    sound.enabled = settings.sound;
    write('sound', settings.sound);
    refreshControls();
  });
  $('lang').addEventListener('click', () => setLanguage(DW.lang === 'en' ? 'ru' : 'en'));
  $('result-again').addEventListener('click', startGame);
  $('result-menu').addEventListener('click', showMenu);
  $('result-watch').addEventListener('click', () => {
    app.spectating = true;
    hide($('result-overlay'));
    beginTurn();
  });

  document.addEventListener('pointerdown', () => sound.unlock());

  document.addEventListener('keydown', (event) => {
    sound.unlock();
    const endTurn = event.key === 'e' || event.key === 'E' || event.key === 'у' || event.key === 'У';
    if (endTurn && app.phase === 'human' && !event.repeat) {
      event.preventDefault();
      supply();
    } else if (event.key === 'Escape' && app.phase === 'human' && view.selected >= 0) {
      deselect();
    }
  });

  new ResizeObserver(() => renderer.resize()).observe(canvas);

  function frame(now) {
    requestAnimationFrame(frame);         // booked first, so a drawing error cannot stall the game
    for (const id in view.pops) if (now - view.pops[id] > 300) delete view.pops[id];
    renderer.draw(view, now, app.battle);
  }

  // Exposed for tinkering from the browser console.
  window.diceWars = { app, view, renderer, DW };

  sound.enabled = settings.sound;
  applyLanguage();
  showMenu();
  requestAnimationFrame(frame);
})();
