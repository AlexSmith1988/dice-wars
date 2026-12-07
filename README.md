# Dice Wars

A browser remake of **Dice Wars**, the 2001 Flash game by Taro Ito (GAMEDESIGN), known in Russia as **«Цифровая империя»**.

Play it at **https://alexsmith1988.github.io/dice-wars/**

![The board, a throw of twelve dice a side on show, and the log](docs/board.png)

Conquer an island one dice roll at a time. Every territory holds a pack of dice: attack your neighbours, out-roll them and take their land. Plain HTML, CSS and JavaScript, with no dependencies and no build step.

## How to play

- Pick one of your territories with **2 or more dice**, then a neighbouring enemy territory. Attack as often as you like, then press **End turn**.
- Both sides roll all the dice on the two territories and add them up. If the attacker scores **higher**, the territory changes hands and all attacking dice but one move in. On a tie or a lower score the defender keeps it. Either way, the attacking territory is left with one die.
- At the end of your turn you get **one die per territory in your largest connected group** (the first number on each player's chip), so keep your empire in one piece and split up your rivals'.
- A territory holds at most **12 dice**. Dice that do not fit are kept in reserve (the small **+N** on the chip), up to 64, and land on later turns.
- A player with no territories is out. The last player standing wins.
- **Score.** Every territory you take is worth **+1** and every one you lose costs **1**; a failed attack costs nothing. Your score carries over from game to game and is always on show in the **Score** badge at the top-left corner of the board.

Keyboard: **E** ends your turn, **Esc** deselects.

![A picked territory, the targets lit, and the last roll in the side panel](docs/battle.png)

## Features

- **Choose your island.** It is dealt on the start screen, in full view: press **Another island** until you like it, and **Start game** plays the one on show. The **Island size** slider sets how many territories it is cut into, from 15 big ones to 40 small ones.
- **Islands with character.** A new island every game, in many shapes: lobes joined by narrow necks, peninsulas, bays and inlets, and lakes in the middle of the land.
- **A score that carries over.** It goes up by 1 for each territory you take and down by 1 for each one you lose, and is kept from game to game. The **Score** badge stays in the corner of the board from the start screen to the result.
- **Dice you can count.** Each territory shows its dice as small three-dimensional dice, in packs of up to four and up to three packs tall, with the number on a tag in front.
- **Fireworks for a win.** Take the whole island and rockets go up around the result screen, bursting into balls, rings and golden willows, each with its whistle and thump, and ending in a salvo. The show lasts about twenty seconds and then the sky clears. With your system set to reduce motion, the win is shown without it.
- **No pop-ups.** A battle is rolled in the side panel: the dice on show in the middle, and a log of past throws underneath, newest first, with your own throws highlighted.
- **Second chances.** The menu in mid-game offers to go back to the game, start the same island over, or deal another one.
- 2 to 8 players: you against the classic computer opponent, which never attacks with fewer dice and gangs up on a runaway leader
- English and Russian interface, following your browser language (change it on the start screen or with the **RU / EN** button)
- Sound effects synthesised in the browser, with a mute button
- Normal and fast animation speed
- Mouse and touch input, with a layout that adapts from phones to desktops
- Your score and settings are remembered between visits by your browser

![A win: fireworks go off around the result screen](docs/fireworks.png)

![The start screen: players, island size, language, and the score in the corner](docs/start.png)

## Run it locally

Open `index.html` in a browser, or serve the folder:

```sh
npx serve .
```

## Tests

The rules, the map generator and whole games played through the real page code are covered by Node's built-in test runner. Node 20 or newer, nothing to install:

```sh
npm test
```

## Project layout

| Path | Contents |
| --- | --- |
| `js/engine.js` | Rules and map generation, with no DOM access |
| `js/ai.js` | The computer player |
| `js/render.js` | Canvas drawing: the island, the dice and the highlights |
| `js/fireworks.js` | The fireworks for a win |
| `js/main.js` | Game flow and interface wiring: menu, throw panel, log |
| `js/i18n.js`, `js/audio.js` | Interface text (English and Russian) and sound |
| `tests/` | Test suite |

The live game state is available in the browser console as `window.diceWars`, should you want to look around.

## Notes

This is an independent implementation written from a description of the rules. It contains no code, graphics or sounds from the original game. Dice Wars is copyright GAMEDESIGN.
