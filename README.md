# Dice Wars

A browser remake of **Dice Wars**, the 2001 Flash game by Taro Ito (GAMEDESIGN), known in Russia as **«Цифровая империя»**.

Play it at **https://alexsmith1988.github.io/dice-wars/**

![The board](docs/board.png)

Conquer an island one dice roll at a time. Every territory holds a stack of dice: attack your neighbours, out-roll them and take their land. Plain HTML, CSS and JavaScript, with no dependencies and no build step.

## How to play

- Pick one of your territories with **2 or more dice**, then a neighbouring enemy territory. Attack as often as you like, then press **End turn**.
- Both sides roll one die each and add them up. If the attacker scores **higher**, the territory changes hands and all attacking dice but one move in. On a tie or a lower score the defender keeps it. Either way, the attacking territory is left with one die.
- At the end of your turn you get **one die per territory in your largest connected group** (the first number on each player's chip), so keep your empire in one piece and split up your rivals'.
- A territory holds at most **8 dice**. Dice that do not fit are kept in reserve, up to 64, and land on later turns.
- A player with no territories is out. The last player standing wins.

Keyboard: **E** ends your turn, **Esc** deselects.

![A battle](docs/battle.png)

## Features

- A new random island every game
- 2 to 8 players: you against the classic computer opponent, which never attacks with fewer dice and gangs up on a runaway leader
- English and Russian interface, following your browser language (change it on the start screen or with the **RU / EN** button)
- Sound effects synthesised in the browser, with a mute button
- Normal and fast animation speed
- Mouse and touch input, with a layout that adapts from phones to desktops
- Settings are remembered between visits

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
| `js/render.js` | Canvas drawing: island, dice, highlights and the battle overlay |
| `js/main.js` | Game flow and interface wiring |
| `js/i18n.js`, `js/audio.js` | Interface text (English and Russian) and sound |
| `tests/` | Test suite |

The live game state is available in the browser console as `window.diceWars`, should you want to look around.

## Notes

This is an independent implementation written from a description of the rules. It contains no code, graphics or sounds from the original game. Dice Wars is copyright GAMEDESIGN.
