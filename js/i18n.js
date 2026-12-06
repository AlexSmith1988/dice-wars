/* Dice Wars — interface text in English and Russian. */
(function (root) {
  'use strict';

  const STRINGS = {
    en: {
      'meta.description': 'Dice Wars: a turn-based strategy game of dice and territory. Capture the island by out-rolling your neighbours.',
      title: 'Dice Wars',
      tagline: 'Take the island one dice roll at a time.',
      endTurn: 'End turn',
      menu: 'Menu',
      resume: 'Back to game',
      'speed.normal': 'Normal',
      'speed.fast': 'Fast',
      'speed.title': 'Animation speed',
      'sound.on': 'Sound is on',
      'sound.off': 'Sound is off',
      'lang.title': 'Переключить на русский',
      players: 'Players',
      start: 'Start game',
      howToPlay: 'How to play',
      you: 'You',
      'color.purple': 'Purple',
      'color.orange': 'Orange',
      'color.green': 'Green',
      'color.pink': 'Pink',
      'color.blue': 'Blue',
      'color.yellow': 'Yellow',
      'color.red': 'Red',
      'color.lime': 'Lime',
      income: 'Reinforcements per turn',
      territories: 'Territories',
      stock: 'Dice in reserve',
      'legend.income': 'dice each turn',
      'legend.stock': 'number in the corner = in reserve',
      hint: 'Click one of your territories, then a neighbouring enemy. E ends your turn.',
      'status.pick': 'Your turn: pick one of your territories with 2 or more dice.',
      'status.target': 'Now pick a highlighted enemy territory, or end your turn.',
      'status.tooFew': 'A territory needs at least 2 dice to attack.',
      'status.notYours': 'Pick one of your own territories.',
      'status.notAdjacent': 'You can only attack a neighbouring enemy territory.',
      'status.turn': '{name} is thinking…',
      'status.battle': '{from} attacks {to}',
      'status.battle.you': 'You attack {to}',
      'status.battle.atYou': '{from} attacks you',
      'status.supply': '{name}: +{n} in reinforcements',
      'battle.attack': 'Attack',
      'battle.defend': 'Defence',
      'battle.won': 'Territory captured!',
      'battle.held': 'The defence holds',
      'result.victory': 'You conquered the island!',
      'result.lost': '{name} conquered the island',
      'result.eliminated': 'You have been eliminated',
      'result.eliminatedNote': 'The computer players will fight it out from here.',
      'result.turns': 'Turns played: {n}',
      'result.watch': 'Watch the rest',
      'result.again': 'Play again',
      'rules.1': 'Each territory holds a stack of dice. Capture every territory to win.',
      'rules.2': 'On your turn, click one of your territories with 2 or more dice, then a neighbouring enemy territory. You can attack as often as you like.',
      'rules.3': 'Both sides roll one die each and add them up. If the attacker scores higher, the territory changes hands and all attacking dice but one move in. On a tie or a lower score, the defender keeps the territory. Either way, the attacking territory is left with one die.',
      'rules.4': 'A territory holds at most 8 dice. When you end your turn you get one new die per territory in your largest connected group, so keep your empire in one piece and split up your rivals.',
      'rules.5': 'New dice land on random territories. Dice that do not fit are kept in reserve for later turns, up to 64.',
    },
    ru: {
      'meta.description': '«Цифровая империя»: пошаговая стратегия о кубиках и территориях. Захватите остров, побеждая соседей бросками кубиков.',
      title: 'Цифровая империя',
      tagline: 'Захвати остров — бросок за броском.',
      endTurn: 'Завершить ход',
      menu: 'Меню',
      resume: 'Вернуться к игре',
      'speed.normal': 'Обычно',
      'speed.fast': 'Быстро',
      'speed.title': 'Скорость анимации',
      'sound.on': 'Звук включён',
      'sound.off': 'Звук выключен',
      'lang.title': 'Switch to English',
      players: 'Игроки',
      start: 'Начать игру',
      howToPlay: 'Как играть',
      you: 'Вы',
      'color.purple': 'Фиолетовый',
      'color.orange': 'Оранжевый',
      'color.green': 'Зелёный',
      'color.pink': 'Розовый',
      'color.blue': 'Синий',
      'color.yellow': 'Жёлтый',
      'color.red': 'Красный',
      'color.lime': 'Лаймовый',
      income: 'Подкрепление за ход',
      territories: 'Территории',
      stock: 'Кубики в запасе',
      'legend.income': 'кубиков за ход',
      'legend.stock': 'число в углу — в запасе',
      hint: 'Нажмите свою территорию, потом соседнюю чужую. Клавиша E завершает ход.',
      'status.pick': 'Ваш ход: выберите свою территорию, где 2 и больше кубиков.',
      'status.target': 'Выберите подсвеченную территорию противника или завершите ход.',
      'status.tooFew': 'Для атаки нужно не меньше 2 кубиков.',
      'status.notYours': 'Выберите свою территорию.',
      'status.notAdjacent': 'Атаковать можно только соседнюю территорию противника.',
      'status.turn': '{name} думает…',
      'status.battle': 'Атака: {from} → {to}',
      'status.battle.you': 'Вы атакуете: {to}',
      'status.battle.atYou': '{from} атакует вас',
      'status.supply': '{name}: подкрепление +{n}',
      'battle.attack': 'Атака',
      'battle.defend': 'Оборона',
      'battle.won': 'Территория захвачена!',
      'battle.held': 'Оборона выстояла',
      'result.victory': 'Вы захватили остров!',
      'result.lost': 'Победил: {name}',
      'result.eliminated': 'Вы выбыли из игры',
      'result.eliminatedNote': 'Дальше компьютерные игроки доиграют без вас.',
      'result.turns': 'Ходов сыграно: {n}',
      'result.watch': 'Смотреть дальше',
      'result.again': 'Играть снова',
      'rules.1': 'На каждой территории стоит стопка кубиков. Победит тот, кто захватит все территории.',
      'rules.2': 'В свой ход нажмите свою территорию, где 2 и больше кубиков, а затем соседнюю чужую. Атаковать можно сколько угодно раз.',
      'rules.3': 'Обе стороны бросают по кубику за каждый свой кубик и складывают очки. Если у атакующего больше, территория переходит к нему вместе со всеми кубиками, кроме одного. При ничьей или меньшем счёте защитник удерживает территорию. В любом случае на атаковавшей территории остаётся один кубик.',
      'rules.4': 'На территории помещается не больше 8 кубиков. В конце хода вы получаете по одному кубику за каждую территорию в самой большой связанной группе, поэтому держите империю единой и разрывайте владения соперников.',
      'rules.5': 'Новые кубики расставляются по случайным территориям. Не поместившиеся остаются в запасе до следующих ходов, максимум 64.',
    },
  };

  let lang = 'en';

  /** Looks up `key` in the current language and fills in `{name}` placeholders. */
  function t(key, vars) {
    let text = STRINGS[lang][key] || STRINGS.en[key] || key;
    if (vars) {
      for (const name in vars) text = text.split('{' + name + '}').join(vars[name]);
    }
    return text;
  }

  function setLang(code) {
    if (STRINGS[code]) lang = code;
  }

  root.DW = Object.assign(root.DW || {}, { languages: Object.keys(STRINGS), setLang, t });
  // Defined separately: Object.assign would flatten a getter into a fixed value.
  Object.defineProperty(root.DW, 'lang', { get: () => lang, enumerable: true });
})(typeof self !== 'undefined' ? self : this);
