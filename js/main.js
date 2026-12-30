/* Dice Wars — game flow and interface wiring. */
(function () {
  'use strict';

  const DW = window.DW;
  const t = DW.t;
  const $ = (id) => document.getElementById(id);
  const COLOR_KEYS = ['purple', 'orange', 'green', 'pink', 'blue', 'yellow', 'red', 'lime'];
  const ICONS = {
    income: '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="3"/><path d="M8 5.5v5M5.5 8h5"/></svg>',
    land: '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5l5.6 3.2v6.6L8 14.5l-5.6-3.2V4.7z"/></svg>',
  };
  const LOG_MAX = 300;              // throws kept in the log
  const SCORE_TAKEN = 1;            // points for a territory you capture
  const SCORE_LOST = -1;            // points for a territory you lose
  const SPEEDS = DW.settings.SPEEDS;
  // Holding this much of the territories, and as much of all the dice, you are
  // offered the rest of the island, taken for you throw by throw.
  const OVERWHELMING = { part: 2, whole: 3 };

  // The browser keeps the settings from one visit to the next, and a score that
  // carries over from game to game.
  const { score: kept, ...settings } = DW.settings.load(localStorage, { language: navigator.language });
  DW.setLang(settings.lang);
  const score = { all: kept, game: 0 };                             // `game`: what the game in hand has been worth
  const shown = (n) => (n < 0 ? '−' + -n : String(n));            // a total
  const change = (n) => (n > 0 ? '+' + n : shown(n));             // a gain or loss, with its sign

  /** Changes a setting, and has the browser keep it. */
  function setSetting(name, value) {
    settings[name] = value;
    DW.settings.save(localStorage, name, value);
  }

  const canvas = $('board');
  const renderer = new DW.Renderer(canvas);
  // On a touch screen the island in play opens filling the board it is given, as far as a third larger than a fit of
  // the whole island and never so far that a die or a number tag is cut off: there the board is small, and a map
  // that fits it whole is a small map. With a mouse the island opens fitting the board.
  const touch = Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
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
    declined: false,                // the rest of the island was offered, and refused: not again this game
    result: null,                   // how the game ended, while its result is on show
  };
  let chips = [];

  const humanPlayer = () => app.game.players.find((p) => p.isHuman);
  const show = (el) => { el.hidden = false; placeScore(); };
  const hide = (el) => { el.hidden = true; placeScore(); };
  /** How long a pause of `ms` lasts at the speed set. */
  const pace = (ms) => ms * SPEEDS[settings.speed].pace;
  /** The throws that take the rest of the island for you follow fast, whatever the speed set. */
  const swiftly = (ms) => ms * Math.min(SPEEDS[settings.speed].pace, SPEEDS[1].pace);

  const seed = () => (Date.now() ^ Math.floor(Math.random() * 0x100000000)) >>> 0;
  /** A game on `map`, dealt from scratch as the settings have it. */
  const deal = (map) => new DW.Game(map, {
    players: settings.players, rng: new DW.RNG(seed()), human: 0, maxDice: settings.maxDice, start: settings.start, placement: settings.placement,
  });
  const island = () => DW.generateMap(new DW.RNG(seed()), { territories: settings.territories, terrain: settings.terrain });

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
    $('app').classList.toggle('is-dialog', !$('menu-overlay').hidden || !$('result-overlay').hidden || !$('offer-overlay').hidden);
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
        setSetting('players', count);
        renderPlayerChoices();
        if (app.phase === 'menu' && !app.paused) redeal();    // the island on show is dealt for the new number
      });
      box.appendChild(button);
    }
  }

  /** Puts a slider where its setting stands, and fills its track up to the thumb. */
  function paintRange(id, value, low, high) {
    const slider = $(id);
    slider.min = String(low);
    slider.max = String(high);
    slider.value = String(value);
    slider.style.setProperty('--fill', ((value - low) / (high - low)) * 100 + '%');
  }

  /** The island-size slider: how many territories the next island is cut into. */
  function renderIslandSize() {
    paintRange('size', settings.territories, DW.MAP_MIN_TERRITORIES, DW.MAP_MAX_TERRITORIES);
    const words = t('territories.count', { n: settings.territories });
    $('size-value').textContent = words;
    $('size').setAttribute('aria-valuetext', words);
  }

  /** The max-dice slider: the most dice a territory may hold in the next game. */
  function renderStack() {
    paintRange('stack', settings.maxDice, DW.STACK_MIN, DW.STACK_MAX);
    $('stack-value').textContent = String(settings.maxDice);
  }

  /**
   * A slider on a named scale: the point set is named beside its label, and
   * lit among the names under the track.
   */
  function renderScale(id, setting, prefix, low, high) {
    paintRange(id, settings[setting], low, high);
    const words = t(prefix + '.' + settings[setting]);
    $(id + '-value').textContent = words;
    $(id).setAttribute('aria-valuetext', words);
    $(id + '-scale').querySelectorAll('[data-level]').forEach((mark) => {
      mark.classList.toggle('is-on', Number(mark.dataset.level) === settings[setting]);
    });
  }

  /** The starting-dice scale, of five points. */
  const renderOpening = () => renderScale('opening', 'start', 'opening', DW.START_MIN, DW.START_MAX);
  /** The terrain scale, of three points: from one solid mass to a maze of corridors. */
  const renderTerrain = () => renderScale('terrain', 'terrain', 'terrain', DW.TERRAIN_MIN, DW.TERRAIN_MAX);
  /** The scale of three for how each player's territories lie at the start. */
  const renderPlacement = () => renderScale('placement', 'placement', 'placement', DW.PLACEMENT_MIN, DW.PLACEMENT_MAX);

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

  // The speed, in the top bar: a button for each of the three, lit while it is the one in force.
  const speedButtons = SPEEDS.map((speed, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn';
    button.addEventListener('click', () => {
      setSetting('speed', index);
      renderSpeed();
    });
    $('speed').appendChild(button);
    return button;
  });

  function renderSpeed() {
    speedButtons.forEach((button, index) => {
      button.textContent = t('speed.' + SPEEDS[index].name);
      button.setAttribute('aria-pressed', String(index === settings.speed));
    });
  }

  function refreshControls() {
    renderSpeed();
    $('sound').classList.toggle('is-muted', !settings.sound);
    $('sound').title = settings.sound ? t('sound.on') : t('sound.off');
    $('sound').setAttribute('aria-label', settings.sound ? t('sound.on') : t('sound.off'));
    $('sound').setAttribute('aria-pressed', String(settings.sound));
    for (const code in languageButtons) languageButtons[code].setAttribute('aria-pressed', String(code === DW.lang));
    $('start').textContent = t(app.paused ? 'restart' : 'start');
    renderPlayerChoices();
    renderIslandSize();
    renderOpening();
    renderStack();
    renderTerrain();
    renderPlacement();
  }

  /** The words the page carries in its markup, in the language in force. A rule that speaks of the stack limit names it. */
  function renderPageText() {
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n, el.dataset.i18nWith ? { n: settings[el.dataset.i18nWith] } : undefined); });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
    document.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
  }

  function applyLanguage() {
    document.documentElement.lang = DW.lang;
    document.title = t('title');
    document.querySelector('meta[name="description"]').content = t('meta.description');
    renderPageText();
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
      if (app.phase === 'over' && app.result) resultWords(app.result);
    }
    placeScore();                     // the score's name is wider in one language than in another
    fitMenu();                        // and so are the labels on the start sheet
  }

  function setLanguage(code) {
    DW.setLang(code);
    setSetting('lang', code);
    applyLanguage();
  }

  // ---- the throw on show and the log ----

  // Where a throw is rolled in the side panel, and the throws before it listed.
  const table = new DW.Table({
    box: $('throw'),
    verdict: $('throw-verdict'),
    list: $('log-list'),
    empty: $('log-empty'),
    sides: [$('throw-attack'), $('throw-defence')].map((el) => ({
      el,
      role: el.querySelector('.throw__role'),
      who: el.querySelector('.throw__who'),
      total: el.querySelector('.throw__total'),
      dice: el.querySelector('.throw__dice'),
    })),
  }, playerName, () => renderer.dpr);

  /** While dice roll they are the throw on show; otherwise it is the last one that settled. */
  const shownThrow = () => app.battle || app.lastThrow;
  /** The panel's words: who threw, and how it settled. Run again when the language changes. */
  const renderThrow = () => table.show(shownThrow());
  const renderLog = () => table.renderLog(app.log, app.game ? humanPlayer().id : -1);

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

  /**
   * On a phone the menu is a sheet over part of the board, and the island on
   * show keeps out from under it: how much of the board the sheet hides. One
   * lying across the board hides a height of it, one standing beside it a width.
   */
  function hiddenBehindMenu() {
    const panel = $('menu-panel').getBoundingClientRect();
    const board = canvas.getBoundingClientRect();
    const across = Math.min(panel.right, board.right) - Math.max(panel.left, board.left);
    const down = Math.min(panel.bottom, board.bottom) - Math.max(panel.top, board.top);
    if (across <= 0 || down <= 0) return { aside: 0, cover: 0 };
    // The sheet is measured while it is still rising into place, that much low
    // (see `rise` in the style sheet), so one standing beside the board is known
    // with as much to spare.
    const beside = panel.top <= board.top + 10 && panel.bottom >= board.bottom && across < board.width;
    return beside ? { aside: Math.round(across), cover: 0 } : { aside: 0, cover: Math.round(down) };
  }

  /** Whether the island fills the board or fits it whole. A change lays it out afresh, at the view it opens on. */
  function setFill(fill) {
    if (renderer.fill === fill) return;
    renderer.fill = fill;
    renderer.w = 0;
  }

  /** Keeps the side panel, the start button and the board in step with the menu being open or not. */
  function syncMenu() {
    const open = !$('menu-overlay').hidden;
    const start = open && !app.paused;
    $('side').classList.toggle('is-menu', open);
    $('app').classList.toggle('is-start', start);   // the start screen, as opposed to the pause menu
    $('start').textContent = t(app.paused ? 'restart' : 'start');
    // Only the start screen moves the island out from under the sheet, so that
    // the island on show can be seen and rerolled. The pause sheet simply lies
    // over the board: the game keeps its layout and nothing jumps on resuming.
    const sheet = open ? hiddenBehindMenu() : { aside: 0, cover: 0 };
    renderer.aside = start ? sheet.aside : 0;
    renderer.cover = start ? sheet.cover : 0;
    setFill(touch && !start);       // in play the island fills the board on a touch screen; the island on show is seen whole
    // Over the board the menu is a dialog in its own right; beside it, it is just part of the page.
    $('menu-overlay').setAttribute('aria-modal', String(sheet.aside > 0 || sheet.cover > 0));
    placeScore();                   // the score keeps its corner, whatever else moves
    renderer.resize();
    table.setStackLimit(app.game.maxDice);
    fitMenu();
  }

  /**
   * Marks a start sheet too tall for the screen. Its buttons stay put while
   * the rest scrolls over them, and on such a sheet they keep a little room
   * of their own; the mark is measured without that room, so that it comes
   * and goes with the screen alone.
   */
  function fitMenu() {
    const sheet = $('menu-overlay');
    const panel = $('menu-panel');
    if (!sheet.scrollHeight && !panel.scrollHeight) return;     // not laid out, as in tests
    panel.classList.remove('is-overflowing');
    // A sheet still rising into place lies a little low (see `rise` in the style sheet), which the sheet must not count as overflow.
    const transform = typeof getComputedStyle === 'function' ? getComputedStyle(panel).transform : 'none';
    const rising = transform === 'none' ? 0 : new DOMMatrix(transform).m42;
    const overflows = sheet.scrollHeight - Math.round(rising) > sheet.clientHeight + 1 || panel.scrollHeight > panel.clientHeight + 1;
    panel.classList.toggle('is-overflowing', overflows);
  }

  function resetView() {
    view.hover = -1;
    view.selected = -1;
    view.targets = [];
    view.focus = null;
    view.pops = {};
    app.battle = null;               // a roll cut short is dropped; the panel falls back to the last settled throw
    app.result = null;
  }

  /** Puts a freshly dealt game before the player: on the board, in the side panel and on the chips. */
  function present(game) {
    app.game = game;
    renderer.setGame(game);
    table.setStackLimit(game.maxDice);   // the panel keeps room for the tallest throw this game allows
    renderPlayers();
    updateHud();
  }

  /** Deals the island on show again, e.g. for another number of players. */
  function redeal() {
    present(deal(app.game.map));
  }

  /** A fresh island of the chosen size, dealt as the settings have it. */
  function dealIsland() {
    present(deal(island()));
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
    app.declined = false;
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

  /** Mid-game: the board stays as it is and the menu offers to resume. An offer on the table is withdrawn; it is made again on resuming. */
  function openMenu() {
    app.run += 1;
    cancelTimers();
    app.paused = { supply: app.phase === 'supply' };
    app.phase = 'menu';
    resetView();
    renderThrow();
    hide($('offer-overlay'));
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
    app.declined = false;
    resetView();
    clearTable();
    score.game = 0;                  // the next result is scored on its own; the running total carries on
    // From the start screen the island on show is the one that gets played.
    if (restart || over) app.game = deal(restart ? app.game.map : island());
    present(app.game);
    beginTurn();
    syncMenu();
  }

  function beginTurn() {
    const game = app.game;
    if (game.winner >= 0) return finish();
    if (game.players[game.current].isHuman && !app.spectating) {
      if (overwhelming()) return offerSweep();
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
    battle.verdict = battle.success ? t('battle.won') : t('battle.held');
  }

  /** "You attack Yellow", "Orange attacks you", or "Orange attacks Green". */
  function battleStatus(attacker, defender) {
    const human = humanPlayer().id;
    if (attacker === human) return { key: 'status.battle.you', vars: () => ({ to: playerName(defender) }) };
    if (defender === human) return { key: 'status.battle.atYou', vars: () => ({ from: playerName(attacker) }) };
    return { key: 'status.battle', vars: () => ({ from: playerName(attacker), to: playerName(defender) }) };
  }

  /**
   * Rolls the dice in the side panel, then applies the result and carries on.
   * A throw of the sweep (`sure`) cannot be lost, and follows fast.
   */
  function fight(from, to, next, sure) {
    const game = app.game;
    const wait = sure ? swiftly : pace;
    app.phase = 'battle';
    view.selected = -1;
    view.targets = [];
    view.hover = -1;
    let battle = game.previewAttack(from, to);
    while (sure && !battle.success) battle = game.previewAttack(from, to);   // thrown again until it is won
    battle.attacker = game.owner[from];
    battle.defender = game.owner[to];
    battle.start = performance.now();
    battle.rollMs = wait(1000);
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
        DW.settings.save(localStorage, 'score', score.all);
        renderScore();
      }
      sound.play(battle.success ? 'win' : 'lose');
      app.battle = null;
      app.lastThrow = battle;
      view.focus = null;
      rememberThrow(battle);
      renderThrow();
      later(() => afterAction(next), wait(320));
    }, battle.rollMs + wait(650));
  }

  /** After an attack has been applied: check for knock-outs, then continue. A throw of yours that leaves you holding most of the island brings the offer on. */
  function afterAction(next) {
    const game = app.game;
    renderer.invalidate();
    updateHud();
    if (game.winner >= 0) return finish();
    if (!humanPlayer().alive && !app.spectating) return eliminated();
    if (next === humanTurn && overwhelming()) return offerSweep();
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

  /** The result's words: what happened, how many turns it took, and what it was worth. Run again when the language changes. */
  function resultWords(kind) {
    const game = app.game;
    $('result-title').textContent = t('result.' + kind, { name: game.winner >= 0 ? playerName(game.winner) : '' });
    $('result-note').textContent = kind === 'eliminated'
      ? t('result.eliminatedNote')
      : t('result.turns', { n: game.turnCount });
    $('result-score').textContent = t('score.result', { change: change(score.game), total: shown(score.all) });
  }

  function showResult(kind) {
    app.result = kind;
    resultWords(kind);
    $('result-watch').hidden = kind !== 'eliminated';
    show($('result-overlay'));
    if (kind === 'victory') fireworks.start(performance.now());
    (kind === 'eliminated' ? $('result-watch') : $('result-again')).focus();
  }

  // ---- the rest of the island, taken for you ----

  /** Whether you hold so much of the island that the rest can be taken for you: offered as your turn begins, or as a throw of yours gets you there. */
  const overwhelming = () => !app.declined && app.game.dominates(humanPlayer().id, OVERWHELMING.part, OVERWHELMING.whole);

  /** The window that asks whether the rest shall be taken for you. The game waits for the answer. */
  function offerSweep() {
    app.phase = 'offer';
    updateHud();
    show($('offer-overlay'));
    $('offer-take').focus();
  }

  function declineSweep() {
    app.declined = true;
    hide($('offer-overlay'));
    humanTurn();
  }

  /**
   * One throw after another until the island is yours, each the one along your
   * frontier that needs the fewest dice added first, and none that can be lost.
   * A throw that needs more dice than it has gets them from your reserve; an
   * empty reserve is filled with your reinforcements, as at the end of a turn.
   */
  function sweepStep() {
    const game = app.game;
    app.phase = 'battle';                               // yours no longer to play, from the first moment
    const pair = DW.ai.sweep(game, game.current);
    let calledUp = false;
    for (let i = 0; i < pair.need; i++) {
      let at = game.placeDie(pair.from);
      if (at < 0) {                                     // nothing in reserve: a turn's reinforcements arrive
        const info = game.startSupply();
        setStatus('status.supply', () => ({ name: playerName(info.player), n: info.gain }));
        updateHud();
        sound.play('supply');
        at = game.placeDie(pair.from);
        calledUp = true;
      }
      if (at >= 0) view.pops[at] = performance.now();
    }
    // Reinforcements just arrived: a moment to see them, then the dice are thrown.
    if (calledUp) return later(() => fight(pair.from, pair.to, sweepStep, true), swiftly(650));
    fight(pair.from, pair.to, sweepStep, true);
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
    if (game.owner[id] === game.current) {
      if (game.dice[id] >= 2) return select(id);
      deselect();
      return flash(t('status.tooFew'));
    }
    deselect();
    flash(t('status.notAdjacent'));
  }

  // ---- input ----

  const point = (event) => {
    const rect = canvas.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  };
  const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  // The map need not fit the board: the wheel enlarges it about the pointer,
  // and it is moved by dragging with the right button or with the wheel itself,
  // or on a touch screen by dragging a finger, two fingers enlarging it. A
  // touch that does not travel is a tap on a territory.
  const fingers = new Map();             // touch pointers on the board: where each is on the board, and on the page
  let drag = null;                       // the pointer moving the map: where it began, and where the map was
  let pinch = null;                      // two fingers: how far apart they were, and where between
  let tap = null;                        // a touch that may yet turn out to be a tap
  const where = (event) => ({ at: point(event), clientX: event.clientX, clientY: event.clientY });

  const beginDrag = (event, from = event) => {
    drag = { id: event.pointerId, x: from.clientX, y: from.clientY, panX: renderer.panX, panY: renderer.panY };
    canvas.setPointerCapture(event.pointerId);
    view.hover = -1;
    canvas.style.cursor = 'grabbing';
    if (from !== event) dragTo(event);                 // a touch already on its way: the map follows from where it set out
  };
  const dragTo = (event) => renderer.look(renderer.zoom, drag.panX + event.clientX - drag.x, drag.panY + event.clientY - drag.y);

  /** A second finger lands: from here the two enlarge and carry the island, and no tap is pending. */
  const beginPinch = () => {
    const [a, b] = [...fingers.values()].map((finger) => finger.at);
    pinch = { span: apart(a, b), x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 };
    tap = null;
    drag = null;
  };

  function touchMove(event) {
    if (!fingers.has(event.pointerId)) return;
    fingers.set(event.pointerId, where(event));
    const held = [...fingers.values()].map((finger) => finger.at);
    if (held.length >= 2 && pinch) {
      const span = apart(held[0], held[1]);
      const x = (held[0][0] + held[1][0]) / 2;
      const y = (held[0][1] + held[1][1]) / 2;
      renderer.moveBy(x - pinch.x, y - pinch.y);        // the island follows the fingers' middle...
      renderer.zoomBy(span / Math.max(1, pinch.span), x, y);   // ...and takes their distance for its size
      pinch = { span, x, y };
    } else if (drag && drag.id === event.pointerId) {
      dragTo(event);
    } else if (tap && tap.id === event.pointerId && Math.hypot(event.clientX - tap.clientX, event.clientY - tap.clientY) > 8) {
      const from = tap;
      tap = null;                                       // the finger travels: it moves the map, it is not tapping
      beginDrag(event, from);
    }
  }

  function lift(event, cancelled) {
    fingers.delete(event.pointerId);
    if (drag && drag.id === event.pointerId) {
      drag = null;
      canvas.style.cursor = 'default';
    }
    if (fingers.size < 2) pinch = null;
    // One finger left of a pinch goes on to move the map, as a finger does.
    const left = [...fingers.entries()][0];
    if (left) drag = { id: left[0], x: left[1].clientX, y: left[1].clientY, panX: renderer.panX, panY: renderer.panY };
    if (tap && tap.id === event.pointerId) {
      const started = tap;
      tap = null;
      // Only a touch that began on your turn, and ends on it, is a tap on a territory.
      if (!cancelled && started.human && app.phase === 'human') clickTerritory(renderer.territoryAt(...point(event)));
    }
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') {
      fingers.set(event.pointerId, where(event));
      if (fingers.size >= 2) beginPinch();
      else tap = { id: event.pointerId, clientX: event.clientX, clientY: event.clientY, human: app.phase === 'human' };
      return;
    }
    if (event.button === 1 || event.button === 2) return beginDrag(event);   // the wheel itself, or the right button
    if (event.button && event.button !== 0) return;                          // no other button is a click on a territory
    if (app.phase !== 'human') return;
    clickTerritory(renderer.territoryAt(...point(event)));
  });

  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return touchMove(event);
    const game = app.game;
    let useful = false;
    if (!drag && app.phase === 'human') {
      const id = renderer.territoryAt(...point(event));
      const mine = id >= 0 && game.owner[id] === game.current && game.dice[id] >= 2;
      useful = mine || (id >= 0 && view.selected >= 0 && game.canAttack(view.selected, id));
    }
    view.hover = useful ? renderer.territoryAt(...point(event)) : -1;
    canvas.style.cursor = drag ? 'grabbing' : useful ? 'pointer' : 'default';
    if (drag && drag.id === event.pointerId) dragTo(event);
  });

  canvas.addEventListener('pointerup', (event) => lift(event, false));
  canvas.addEventListener('pointercancel', (event) => lift(event, true));   // the browser took the gesture for itself
  // Should the browser take a held pointer back without a word, the map is let go of all the same.
  canvas.addEventListener('lostpointercapture', (event) => {
    if (drag && drag.id === event.pointerId) {
      drag = null;
      canvas.style.cursor = 'default';
    }
  });
  canvas.addEventListener('pointerleave', () => { view.hover = -1; });

  // The wheel is the board's own: the page has nothing to scroll, and the map is not the browser's to enlarge.
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    // A notch is a hundred pixels, be it told in pixels, in lines (three to a notch) or in pages.
    const pixels = event.deltaMode === 1 ? 100 / 3 : event.deltaMode === 2 ? 100 : 1;
    renderer.zoomBy(Math.exp(-event.deltaY * pixels * 0.0015), ...point(event));
  }, { passive: false });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());       // the right button moves the map
  canvas.addEventListener('mousedown', (event) => { if (event.button === 1) event.preventDefault(); });   // not a scroll of the page either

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
  $('sound').addEventListener('click', () => {
    sound.enabled = !settings.sound;
    setSetting('sound', sound.enabled);
    refreshControls();
  });
  $('lang').addEventListener('click', () => setLanguage(DW.lang === 'en' ? 'ru' : 'en'));
  // The start screen's sliders on a named scale. On the start screen the island
  // on show is dealt anew as one moves, so that the choice can be seen; in the
  // pause menu a choice waits for the next game.
  const onStartScreen = () => app.phase === 'menu' && !app.paused;
  for (const [id, setting, render] of [['opening', 'start', renderOpening], ['terrain', 'terrain', renderTerrain], ['placement', 'placement', renderPlacement]]) {
    $(id).addEventListener('input', () => {
      setSetting(setting, Number($(id).value));
      render();
      if (onStartScreen()) dealIsland();
    });
  }
  $('size').addEventListener('input', () => {
    setSetting('territories', Number($('size').value));
    renderIslandSize();
    if (onStartScreen()) dealIsland();
  });
  $('stack').addEventListener('input', () => {
    setSetting('maxDice', Number($('stack').value));
    renderStack();
    renderPageText();                 // the rules speak of the limit
    if (onStartScreen()) dealIsland();
  });
  $('result-again').addEventListener('click', startGame);
  $('result-menu').addEventListener('click', showMenu);
  $('offer-take').addEventListener('click', () => {
    if (app.phase !== 'offer') return;
    hide($('offer-overlay'));
    sweepStep();
  });
  $('offer-stay').addEventListener('click', () => {
    if (app.phase === 'offer') declineSweep();
  });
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
    } else if (event.key === 'Escape' && app.phase === 'offer') {
      declineSweep();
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
      table.draw(shown, now);
      shown.drawn = shown.settled;
    }
    if (fireworks.running) fireworks.draw(now);
  }

  // Exposed for tinkering from the browser console.
  window.diceWars = { app, view, renderer, table, fireworks, sound, settings, score, DW };

  sound.enabled = settings.sound;
  applyLanguage();
  showMenu();
  requestAnimationFrame(frame);
})();
