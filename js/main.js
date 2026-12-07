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
  const LOG_MAX = 300;              // throws kept in the log
  const SCORE_TAKEN = 1;            // points for a territory you capture
  const SCORE_LOST = -1;            // points for a territory you lose

  // Your score carries over from game to game; the browser keeps it between visits.
  const kept = read('score', 0);
  const score = { all: typeof kept === 'number' && Number.isFinite(kept) ? Math.trunc(kept) : 0, game: 0 };
  const shown = (n) => (n < 0 ? '−' + -n : String(n));            // a total
  const change = (n) => (n > 0 ? '+' + n : shown(n));             // a gain or loss, with its sign

  const settings = { players: 7, territories: DW.MAP_TERRITORIES, fast: false, sound: true };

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
  settings.territories = Math.min(DW.MAP_MAX_TERRITORIES, Math.max(DW.MAP_MIN_TERRITORIES, Math.floor(Number(read('territories', DW.MAP_TERRITORIES)) || DW.MAP_TERRITORIES)));
  settings.fast = read('fast', false) === true;
  settings.sound = read('sound', true) !== false;
  DW.setLang(read('lang', /^ru/i.test(navigator.language || '') ? 'ru' : 'en'));

  const canvas = $('board');
  const renderer = new DW.Renderer(canvas);
  const sound = new DW.Sound();
  // A win is celebrated with fireworks around the result panel, to the sound of each rocket.
  const fireworks = new DW.Fireworks($('fireworks'));
  fireworks.onLaunch = () => sound.play('launch');
  fireworks.onBurst = () => sound.play('burst');
  const view = { hover: -1, selected: -1, targets: [], focus: null, pops: {} };
  // `run` numbers the current game: callbacks scheduled for an older run do nothing.
  const app = {
    game: null,
    phase: 'menu',
    battle: null,                   // the throw being rolled, if any
    lastThrow: null,                // the last settled throw, still on show in the side panel
    log: [],
    status: { key: 'tagline' },
    timers: new Set(),
    run: 0,
    spectating: false,
    paused: null,
  };
  let chips = [];

  const humanPlayer = () => app.game.players.find((p) => p.isHuman);
  const show = (el) => { el.hidden = false; placeScore(); };
  const hide = (el) => { el.hidden = true; placeScore(); };
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pace = (ms) => (settings.fast || reduceMotion ? ms * 0.35 : ms);

  const seed = () => (Date.now() ^ Math.floor(Math.random() * 0x100000000)) >>> 0;
  /** A game on `map`, dealt from scratch for the chosen number of players. */
  const deal = (map) => new DW.Game(map, { players: settings.players, rng: new DW.RNG(seed()), human: 0 });
  const island = () => DW.generateMap(new DW.RNG(seed()), { territories: settings.territories });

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

  /** The score carried over from earlier games, in the board's corner. */
  function renderScore() {
    $('score-total').textContent = shown(score.all);
  }

  /**
   * Keeps the score in view. On a phone, under a sheet or a dialog, it moves to
   * the screen's corner; the renderer is told what room it takes on the board,
   * so that the island keeps clear of it.
   */
  function placeScore() {
    $('app').classList.toggle('is-dialog', !$('menu-overlay').hidden || !$('result-overlay').hidden);
    const el = $('score-badge');
    const box = el.getBoundingClientRect();
    const board = canvas.getBoundingClientRect();
    if (!(el.offsetWidth > 0)) return;               // not laid out (as in tests): nothing to keep clear of
    renderer.keepClearOf({ left: box.left - board.left, top: box.top - board.top, right: box.right - board.left, bottom: box.bottom - board.top });
  }

  /** Points a settled throw is worth to you: a territory won or lost. An attack that fails costs nothing. */
  function scored(battle) {
    const me = humanPlayer().id;
    if (battle.attacker === me) return battle.success ? SCORE_TAKEN : 0;
    return battle.defender === me && battle.success ? SCORE_LOST : 0;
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
        if (app.phase === 'menu' && !app.paused) redeal();    // the island on show is dealt for the new number
      });
      box.appendChild(button);
    }
  }

  /** The island-size slider: how many territories the next island is cut into. */
  function renderSize() {
    const slider = $('size');
    slider.value = String(settings.territories);
    slider.style.setProperty('--fill', ((settings.territories - DW.MAP_MIN_TERRITORIES) / (DW.MAP_MAX_TERRITORIES - DW.MAP_MIN_TERRITORIES)) * 100 + '%');
    $('size-value').textContent = t('territories.count', { n: settings.territories });
    slider.setAttribute('aria-valuetext', $('size-value').textContent);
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
    $('start').textContent = t(app.paused ? 'restart' : 'start');
    renderPlayerChoices();
    renderSize();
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
      renderLog();
      const thrown = shownThrow();
      if (thrown) {
        battleWords(thrown);          // a roll may be on screen in the old language
        renderThrow();
      }
    }
    placeScore();                     // the score's name is wider in one language than in another
  }

  function setLanguage(code) {
    DW.setLang(code);
    write('lang', DW.lang);
    applyLanguage();
  }

  // ---- the throw on show and the log ----

  const throwPanel = {
    box: $('throw'),
    verdict: $('throw-verdict'),
    sides: [$('throw-attack'), $('throw-defence')].map((el) => ({
      el,
      role: el.querySelector('.throw__role'),
      who: el.querySelector('.throw__who'),
      total: el.querySelector('.throw__total'),
      dice: el.querySelector('.throw__dice'),
    })),
  };

  /** While dice roll they are the throw on show; otherwise it is the last one that settled. */
  const shownThrow = () => app.battle || app.lastThrow;

  /** The panel's words: captions, totals and verdict. Run again when the language changes. */
  function renderThrow() {
    const battle = shownThrow();
    throwPanel.box.classList.toggle('is-empty', !battle);
    if (!battle) return;
    const sides = [[0, battle.attacker, battle.attackSum, 'battle.attack'], [1, battle.defender, battle.defendSum, 'battle.defend']];
    for (const [index, player, sum, key] of sides) {
      const part = throwPanel.sides[index];
      const won = battle.success === (index === 0);
      part.role.textContent = t(key);
      part.who.textContent = playerName(player);
      part.el.style.setProperty('--color', DW.SKINS[player].fill);
      part.total.textContent = battle.settled ? String(sum) : '';
      part.total.classList.toggle('is-winner', battle.settled && won);
    }
    throwPanel.verdict.textContent = battle.settled ? battle.verdict : '';
    throwPanel.verdict.classList.toggle('is-won', battle.settled && battle.success);
    throwPanel.verdict.classList.toggle('is-lost', battle.settled && !battle.success);
  }

  // Two packs of four fit side by side along a row of a side's dice, whether or
  // not a throw needs them; a throw of more than eight takes a second row below.
  // The panel always keeps both rows, so that the board above it never moves.
  const ROWS = Math.ceil(Math.ceil(DW.MAX_DICE / 4) / 2);
  const diceSize = (width) => Math.min(16, (width - 8) / (DW.PACK_WIDTH * 2 + 1.6));
  const rowHeight = (a) => DW.PACK_HEIGHT * a + 2;

  /** Gives a side's dice their height, so the panel keeps the same room before the first throw. */
  function sizeDice(el) {
    const width = el.clientWidth || 160;
    const a = diceSize(width);
    el.style.height = (ROWS * rowHeight(a) + 2) + 'px';
    return { width, a };
  }

  function layoutThrow() {
    for (const part of throwPanel.sides) sizeDice(part.dice);
  }

  /** Paints the dice on show: up to three packs of four a side, two to a row, tumbling until they settle one after another. */
  function drawThrow(now) {
    const battle = shownThrow();
    if (!battle) return;
    const scale = renderer.dpr;
    for (const [index, rolls, player] of [[0, battle.attackRolls, battle.attacker], [1, battle.defendRolls, battle.defender]]) {
      const el = throwPanel.sides[index].dice;
      const { width, a } = sizeDice(el);
      const height = ROWS * rowHeight(a) + 2;
      if (el.width !== Math.round(width * scale) || el.height !== Math.round(height * scale)) {
        el.width = Math.round(width * scale);
        el.height = Math.round(height * scale);
      }
      const ctx = el.getContext('2d');
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const packs = Math.ceil(rolls.length / 4);
      const packWidth = DW.PACK_WIDTH * a;
      const gap = 1.6 * a;
      const elapsed = Math.max(0, now - battle.start);
      const progress = Math.min(1, elapsed / battle.rollMs);
      const spin = Math.floor(elapsed / 70);
      const used = Math.ceil(packs / 2);                    // rows of two packs this throw needs
      const top = (ROWS - used) * rowHeight(a) / 2;         // a shorter throw sits in the middle of the room
      for (let p = 0; p < packs; p++) {
        const row = Math.floor(p / 2);                     // two packs to a row, read from the top
        const across = Math.min(2, packs - row * 2);       // packs in this row
        const left = (width - (across * packWidth + (across - 1) * gap)) / 2 + (p % 2) * (packWidth + gap);
        const ground = top + 2 + (DW.PACK_HEIGHT / 2 - 0.5) * a + row * rowHeight(a);
        const faces = rolls.slice(p * 4, p * 4 + 4).map((final, k) => {
          const settle = 0.4 + 0.55 * (p * 4 + k + 1) / rolls.length;
          return battle.settled || progress >= settle ? final : 1 + ((k * 7 + spin * (3 + k)) % 6);
        });
        DW.drawPack(ctx, left + packWidth / 2, ground, a, faces, DW.SKINS[player], scale);
      }
    }
  }

  const dot = (player) => '<i class="dot" style="--color:' + DW.SKINS[player].fill + '" aria-hidden="true"></i>';

  /** The log, newest throw first, rebuilt from what has been remembered. */
  function renderLog() {
    const list = $('log-list');
    const scrolled = list.scrollTop;
    const me = app.game ? humanPlayer().id : -1;
    list.innerHTML = '';
    for (const entry of app.log) {
      const item = document.createElement('li');
      item.className = 'log__item' + (entry.attacker === me || entry.defender === me ? ' is-yours' : '');
      item.innerHTML =
        '<span class="log__who">' + dot(entry.attacker) + '<b class="log__from"></b>' +
        '<span class="log__arrow" aria-hidden="true">→</span>' + dot(entry.defender) + '<b class="log__to"></b></span>' +
        '<span class="log__score"><b class="log__attack"></b>:<b class="log__defend"></b></span>' +
        '<span class="log__tail"></span>';
      item.querySelector('.log__from').textContent = playerName(entry.attacker);
      item.querySelector('.log__to').textContent = playerName(entry.defender);
      item.querySelector('.log__attack').textContent = entry.attackSum;
      item.querySelector('.log__attack').className = entry.success ? 'log__attack is-winner' : 'log__attack is-loser';
      item.querySelector('.log__defend').textContent = entry.defendSum;
      item.querySelector('.log__defend').className = entry.success ? 'log__defend is-loser' : 'log__defend is-winner';
      const tail = item.querySelector('.log__tail');
      tail.textContent = t('log.dice', { attack: entry.attack, defend: entry.defend }) + ' · ';
      const word = document.createElement('b');
      word.className = entry.success ? 'is-won' : 'is-lost';
      word.textContent = t(entry.success ? 'log.taken' : 'log.held');
      tail.appendChild(word);
      list.appendChild(item);
    }
    $('log-empty').hidden = app.log.length > 0;
    list.scrollTop = scrolled;
  }

  function rememberThrow(battle) {
    app.log.unshift({
      attacker: battle.attacker,
      defender: battle.defender,
      attack: battle.attackRolls.length,
      defend: battle.defendRolls.length,
      attackSum: battle.attackSum,
      defendSum: battle.defendSum,
      success: battle.success,
    });
    if (app.log.length > LOG_MAX) app.log.length = LOG_MAX;
    renderLog();
  }

  /** A new game starts with an empty log and no throw on show. */
  function clearTable() {
    app.lastThrow = null;
    app.log = [];
    renderLog();
    renderThrow();
  }

  // ---- the menu, the island on show and the game ----

  /** On a phone the menu is a sheet across the lower board: how much of the board it hides. */
  function hiddenBehindMenu() {
    const panel = $('menu-panel').getBoundingClientRect();
    const board = canvas.getBoundingClientRect();
    const across = panel.left < board.left + board.width && panel.right > board.left;
    const down = Math.min(panel.top + panel.height, board.top + board.height) - Math.max(panel.top, board.top);
    return across && down > 0 ? Math.round(down) : 0;
  }

  /** Keeps the side panel, the start button and the board in step with the menu being open or not. */
  function syncMenu() {
    const open = !$('menu-overlay').hidden;
    $('side').classList.toggle('is-menu', open);
    $('app').classList.toggle('is-start', open && !app.paused);   // the start screen, as opposed to the pause menu
    $('start').textContent = t(app.paused ? 'restart' : 'start');
    // Only the start screen moves the island out from under the sheet, so that
    // the island on show can be seen and rerolled. The pause sheet simply lies
    // over the board: the game keeps its layout and nothing jumps on resuming.
    const sheet = open ? hiddenBehindMenu() : 0;
    renderer.cover = open && !app.paused ? sheet : 0;
    // Over the board the menu is a dialog in its own right; beside it, it is just part of the page.
    $('menu-overlay').setAttribute('aria-modal', String(sheet > 0));
    placeScore();                   // the score keeps its corner, whatever else moves
    renderer.resize();
    layoutThrow();
  }

  function resetView() {
    view.hover = -1;
    view.selected = -1;
    view.targets = [];
    view.focus = null;
    view.pops = {};
    app.battle = null;               // a roll cut short is dropped; the panel falls back to the last settled throw
  }

  /** Deals the island on show again, e.g. for another number of players. */
  function redeal() {
    app.game = deal(app.game.map);
    renderer.setGame(app.game);
    renderPlayers();
    updateHud();
  }

  /** A fresh island of the chosen size, dealt for the chosen number of players. */
  function dealIsland() {
    app.game = deal(island());
    renderer.setGame(app.game);
    renderPlayers();
    updateHud();
  }

  /** The start screen: a fresh island on the table to look at, and to reroll before playing. */
  function showMenu() {
    app.run += 1;
    cancelTimers();
    fireworks.stop();
    hide($('result-overlay'));
    show($('menu-overlay'));
    $('resume').hidden = true;
    app.paused = null;
    app.spectating = false;
    app.phase = 'menu';
    resetView();
    clearTable();
    dealIsland();
    setStatus('tagline');
    renderScore();
    syncMenu();
  }

  /** Another island on the start screen. The one on show is the one that gets played. */
  function reroll() {
    dealIsland();
    sound.play('click');
  }

  /** Mid-game: the board stays as it is and the menu offers to resume. */
  function openMenu() {
    app.run += 1;
    cancelTimers();
    app.paused = { supply: app.phase === 'supply' };
    app.phase = 'menu';
    resetView();
    renderThrow();
    show($('menu-overlay'));
    $('resume').hidden = false;
    setStatus('tagline');
    updateHud();
    syncMenu();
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
    syncMenu();
  }

  function startGame() {
    const restart = !!app.paused;                   // from the pause menu: the same island, from the start
    const over = app.phase === 'over';              // from the result screen: a new island
    app.run += 1;
    cancelTimers();
    fireworks.stop();
    hide($('menu-overlay'));
    hide($('result-overlay'));
    $('resume').hidden = true;
    app.paused = null;
    app.spectating = false;
    resetView();
    clearTable();
    score.game = 0;                  // the next result is scored on its own; the running total carries on
    if (restart || over) app.game = deal(restart ? app.game.map : island());
    renderer.setGame(app.game);
    renderPlayers();
    beginTurn();
    syncMenu();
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

  /** The throw panel's verdict; called again if the language changes while it is on show. */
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

  /** Rolls the dice in the side panel, then applies the result and carries on. */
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
    battle.settled = false;
    app.battle = battle;
    battleWords(battle);
    view.focus = { from, to };
    const words = battleStatus(battle.attacker, battle.defender);
    setStatus(words.key, words.vars);
    updateHud();
    renderThrow();
    sound.play('dice');
    later(() => {
      game.applyAttack(from, to, battle.attackRolls, battle.defendRolls);
      battle.settled = true;           // no frame may have run to say so, if the tab was in the background
      const points = scored(battle);
      if (points) {
        score.all += points;
        score.game += points;
        write('score', score.all);
        renderScore();
      }
      sound.play(battle.success ? 'win' : 'lose');
      app.battle = null;
      app.lastThrow = battle;
      view.focus = null;
      rememberThrow(battle);
      renderThrow();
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
    $('result-score').textContent = t('score.result', { change: change(score.game), total: shown(score.all) });
    $('result-watch').hidden = kind !== 'eliminated';
    show($('result-overlay'));
    if (kind === 'victory' && !reduceMotion) fireworks.start(performance.now());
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
  $('reroll').addEventListener('click', () => {
    if (app.phase !== 'menu') return;
    if (app.paused) showMenu();                      // a different island means a different game
    else reroll();
  });
  $('end-turn').addEventListener('click', () => { if (app.phase === 'human') supply(); });
  $('menu').addEventListener('click', () => {
    if (app.phase === 'over') showMenu();
    else if (app.phase !== 'menu') openMenu();
  });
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
  // The island-size slider. On the start screen the island on show is cut anew
  // as it moves; in the pause menu the size waits for the next island.
  $('size').min = String(DW.MAP_MIN_TERRITORIES);
  $('size').max = String(DW.MAP_MAX_TERRITORIES);
  $('size').addEventListener('input', () => {
    settings.territories = Number($('size').value);
    write('territories', settings.territories);
    renderSize();
    if (app.phase === 'menu' && !app.paused) dealIsland();
  });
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

  new ResizeObserver(() => { placeScore(); renderer.resize(); }).observe(canvas);

  window.addEventListener('resize', () => {
    syncMenu();                                     // the menu sheet may cover a different stretch of board
    if (app.lastThrow) app.lastThrow.drawn = false; // and the dice on show need painting at the new size
    if (fireworks.running) fireworks.resize();      // the fireworks follow the screen
  });

  function frame(now) {
    requestAnimationFrame(frame);         // booked first, so a drawing error cannot stall the game
    for (const id in view.pops) if (now - view.pops[id] > 300) delete view.pops[id];
    renderer.draw(view, now);
    const rolling = app.battle;
    if (rolling && !rolling.settled && now - rolling.start >= rolling.rollMs) {
      rolling.settled = true;             // the dice have stopped: the totals can go up
      renderThrow();
    }
    const shown = shownThrow();
    if (shown && (!shown.settled || !shown.drawn)) {
      drawThrow(now);
      shown.drawn = shown.settled;
    }
    if (fireworks.running) fireworks.draw(now);
  }

  // Exposed for tinkering from the browser console.
  window.diceWars = { app, view, renderer, fireworks, sound, DW };

  sound.enabled = settings.sound;
  applyLanguage();
  showMenu();
  requestAnimationFrame(frame);
})();
