[![make.fun bounty](https://make.fun/badge/best-flight-game-20261126-0057.svg)](https://make.fun/bounty/best-flight-game-20261126-0057)
[![Rank](https://make.fun/badge/best-flight-game-20261126-0057/ockirahmadi/flight-game/rank.svg)](https://make.fun/bounty/best-flight-game-20261126-0057/leaderboard)
[![Reward](https://make.fun/badge/best-flight-game-20261126-0057/ockirahmadi/flight-game/reward.svg)](https://make.fun/bounty/best-flight-game-20261126-0057/leaderboard)

# Langit Nusantara — Make the best flight game

A complete, original 2.5D chase-view flight game built in pure HTML5 Canvas 2D.
Fly a small red-and-white prop plane over the Indonesian archipelago at sunset:
islands, beaches, palms, a smoking volcano, villages, storm clouds, and a
runway on an island airstrip. Thread the gold rings, keep the fuel up, and
chase the high score.

Made for the make.fun bounty **"Make the best flight game"**
(https://make.fun/bounty/best-flight-game-20261126-0057).

## How to play

Open `game/index.html` in a desktop browser (Chrome recommended). It plays
fully offline — no network requests, no external assets.

| Input | Action |
| --- | --- |
| ← → / A D | Bank and turn |
| ↑ ↓ / W S | Climb / descend |
| Shift | Full throttle |
| Mouse move | Steer (hold the left button to climb) |
| Click | Small speed boost |
| Enter / Space | Start / restart |
| P | Pause / resume |
| M | Mute / unmute |
| R | Restart |

## Rules

- Fly through a gold ring: **+100 × combo** (consecutive rings raise the combo).
  Each ring also adds **+3 s** and **+8 fuel**.
- Low pass over the runway (below 90 m, within 25 m of the centreline):
  **+250** and **+5 fuel**.
- Storm clouds cost **−6 fuel per second** inside them and break your combo.
- A ring is missed if it passes behind you: **combo resets**, −1 ring bonus.
- Time runs out, fuel hits zero, or you fly below 12 m into the sea:
  **game over**. Best score is saved in the browser (localStorage).

## Tech

- `main.ts` (Node 22) — the entry program: copies `game/` and `screenshots/`
  to the output directory and writes the submission dossier.
- `game/index.html` + `game/styles.css` + `game/main.js` — the whole game.
  One 1280×720 canvas, one `requestAnimationFrame` loop, procedural
  pseudo-3D projection (`proj()`), seeded world generation, and a small
  WebAudio synth for engine/wind/ring/landing sounds. No libraries, no
  images, no network.
- `screenshots/` — four real renders of the game's own code, taken in
  headless Chromium via a local CDP driver:
  1. `1-start.jpg` — title screen
  2. `2-play.jpg` — chase view over the islands
  3. `3-ring.jpg` — gold ring ahead
  4. `4-runway.jpg` — runway approach on the island airstrip

## Play-test

The game was play-tested in headless Chromium (CDP) with a local driver
(`~/workspace/flight-game-work/cdp.mjs`, not part of the submission):
**18/18 checks passed** — title → start → steering (x/alt change) → ring
pass scores → pause freezes the timer → resume → game over on timeout →
best score saved → restart resets the score → all four screenshots ≤ 256 KiB,
zero console/page errors. All four screenshots were viewed by the builder.

## License

MIT — see `LICENSE`.
