# Dice Wars

A browser remake of **Dice Wars**, the 2001 Flash game by Taro Ito (GAMEDESIGN), known in Russia as **«Цифровая империя»**.

Play it at **https://alexsmith1988.github.io/dice-wars/**

![The board, a throw on show in the side panel, and the log](docs/board.png)

Conquer an island one dice roll at a time. Every territory holds a pack of dice: attack your neighbours, out-roll them and take their land. Plain HTML, CSS and JavaScript, with no dependencies and no build step.

## How to play

- Pick one of your territories with **2 or more dice**, then a neighbouring enemy territory. Attack as often as you like, then press **End turn**.
- Both sides roll all the dice on the two territories and add them up. If the attacker scores **higher**, the territory changes hands and all attacking dice but one move in. On a tie or a lower score the defender keeps it. Either way, the attacking territory is left with one die.
- At the end of your turn you get **one die per territory in your largest connected group** (the first number on each player's chip), so keep your empire in one piece and split up your rivals'.
- A territory holds at most **8 dice**, or another limit chosen before the game, from 2 to 16. Dice that do not fit are kept in reserve (the small **+N** on the chip), up to 64, and land on later turns.
- A player with no territories is out. The last player standing wins.
- **A swift end.** Hold **two thirds of the territories and two thirds of all the dice**, and the game offers to take the rest for you. Accept, and every territory left is taken with one quick throw after another, none of which can be lost; each one scores as usual. Choose **Keep playing** to finish it yourself: you are not asked again in that game.
- **Score.** Every territory you take is worth **+1** and every one you lose costs **1**; a failed attack costs nothing. Your score carries over from game to game and is always on show in the **Score** badge at the top-left corner of the board.

Keyboard: **E** ends your turn, **Esc** deselects a territory or declines the offer.

The map need not fit the board. **Scroll** to enlarge it about the pointer, up to six times a fit of the whole island, and **drag with the right button** (or with the wheel itself pressed) to move it. On a touch screen a finger drags the map and two fingers enlarge it; a touch that stays put is a tap. A new game opens on the board's starting view again.

![A picked territory, the targets lit, and the last roll in the side panel](docs/battle.png)

## Features

- **Choose your island.** It is dealt on the start screen, where you can look it over: press **Another island** until you like it, and **Start game** plays the one on show. The **Island size** slider, across the whole width of the sheet, sets how many territories it has, from 10 to 100. Every territory of every island is of the same sixteen cells and never more than six across, so a full tower of dice stands on its own ground and it is always clear which land is whose: it is the island, not the territory, that grows with their number. One of 10 territories lies small in the middle of the board; one of 100 is about twice the board each way and is moved about like any map. **Terrain** sets what the land is like, on a scale of three: **Blob**, one solid mass; **Ragged**, chambers of land joined by narrow necks, with lakes (the usual one); or **Maze**, a real maze of corridors one territory wide between walls of sea one territory wide, with dead ends, bends and other ways round. At every level a territory is drawn the same size.
- **Set the rules before the game.** **Max dice** is the most a territory may hold, from 2 to 16 (8 by default); the towers on the board grow with it. **Starting dice** is how full the territories are when the game begins, on a scale of five: from a die each to full stacks. **Placement** is how each player's territories lie at the start: **Together** in one connected piece, in **Groups** of two or three territories kept apart, or **Scattered** one territory at a time. The shares are even. On a maze, which walls of sea cut into few pieces of the right size, a deal of one piece each is kept though it leaves a player a territory or two short where the shares are large enough for that to be a small matter, and otherwise every player starts in two pieces rather than one player getting far more than another.
- **Three speeds.** **Normal**, **Fast** and **Fastest**, in the top bar and switched at any moment. A throw takes under two seconds on Normal and a fraction of one on Fastest.
- **A swift end.** Once you hold two thirds of the territories and two thirds of the dice, a window offers to take the rest of the island for you. The throws come quick, one after another, each one won and each one scored, and end in the usual victory.
- **Islands with character.** A new island every game, in many shapes: chambers of land joined by narrow necks, peninsulas, and lakes in the middle of the land; on a maze, long ways that double back and crossings with three ways out. Its territories are compact blocks of sixteen cells, their borders wandering so that no two are of one shape.
- **A map you can zoom and move.** The wheel enlarges the island about the pointer, up to six times; the right button, or the wheel itself pressed, drags it; on a touch screen a finger drags it and a pinch enlarges it. It can never be moved out of reach. On a touch screen the island in play opens filling its board, as far as a third larger than a fit of the whole island and never so far that a die or a number tag is cut off, since a phone's board is small. With a mouse every island opens at one size of hexagon, that of an island of the usual 27 territories fitting the board: a smaller island lies whole on the board with sea about it, a larger one reaches far beyond it (at 100 territories, about twice the board each way) and is moved about to see it all. Zooming out brings the whole of a large island into view, and never shrinks a small one below the size of its territories.
- **A score that carries over.** It goes up by 1 for each territory you take and down by 1 for each one you lose, and is kept from game to game. The **Score** badge stays in the corner of the board from the start screen to the result.
- **Dice you can count.** Each territory shows its dice as small three-dimensional dice, in packs of up to four, stacked as many packs high as the limit needs: two for the usual eight, four for sixteen. The number stands on a tag in front of its tower, drawn over every tower's dice so that it is never hidden behind the one in front of it.
- **Fireworks for a win.** Take the whole island and rockets go up around the result screen, bursting into balls, rings and golden willows, each with its whistle and thump, and ending in a salvo. The show lasts about twenty seconds and then the sky clears.
- **No pop-ups.** A battle is rolled in the side panel: the dice on show in the middle, and a log of past throws underneath, newest first, with your own throws highlighted.
- **Second chances.** The menu in mid-game offers to go back to the game, start the same island over, or deal another one.
- 2 to 8 players: you against the classic computer opponent, which never attacks with fewer dice and gangs up on a runaway leader
- English and Russian interface, following your browser language (change it on the start screen or with the **RU / EN** button)
- Sound effects synthesised in the browser, with a mute button
- Mouse and touch input, with a layout that adapts from phones to desktops. On a phone held sideways the board takes the whole height under the top bar, with the players and the throw in a column beside it, and the start sheet stands at the right, the language beside its title and the island size across its whole width, with the island on show at the left; held upright, the sheet takes the lower two thirds of the start screen and the island the rest.
- Your score and settings are remembered between visits by your browser

![The window that offers to take the rest of the island](docs/offer.png)

![A win: fireworks go off around the result screen](docs/fireworks.png)

![The start screen: players, island size, max dice, starting dice, terrain, placement, language, and the score in the corner](docs/start.png)

![The maze, the third level of the terrain scale, dealt in groups, and a game under way on it](docs/maze.png)

![A game with a limit of sixteen dice: towers of two and three packs, and a throw of twelve dice against nine](docs/towers.png)

![A phone held sideways, in play: the board takes the height, with the players and the throw in a column beside it](docs/phone.png)

![A phone held sideways, on the start screen: the island on show at the left, the sheet at the right](docs/phone-start.png)

## Run it locally

Open `index.html` in a browser, or serve the folder:

```sh
npx serve .
```

## Tests

The rules, the map generator, the throws of the sweep and whole games played through the real page code are covered by Node's built-in test runner. Node 20 or newer, nothing to install:

```sh
npm test
```

## Project layout

| Path | Contents |
| --- | --- |
| `js/engine.js` | Rules and map generation, with no DOM access |
| `js/ai.js` | The computer player, and the choice of throws for the sweep |
| `js/i18n.js` | Interface text in English and Russian |
| `js/settings.js` | What the browser keeps from one visit to the next: the settings and the score |
| `js/audio.js` | Sound |
| `js/render.js` | Canvas drawing: the island, the dice and the highlights, and the camera that enlarges and moves them |
| `js/table.js` | The side panel: the throw on show and the log |
| `js/fireworks.js` | The fireworks for a win |
| `js/main.js` | Game flow and interface wiring |
| `tests/` | Test suite |

The live game state is available in the browser console as `window.diceWars`, should you want to look around.

## Notes

This is an independent implementation written from a description of the rules. It contains no code, graphics or sounds from the original game. Dice Wars is copyright GAMEDESIGN.
