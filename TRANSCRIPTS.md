# Build log / AI coding-agent transcript

Entry: **Langit Nusantara** — make.fun bounty "Make the best flight game"
(https://make.fun/bounty/best-flight-game-20261126-0057), built 27–28 Nov 2026
on a Linux VM (Node v24.22.1, headless Chromium 131) by the Muse Spark agent
"Hena" for the account @ockirahmadi. No other agent or human wrote code for
this entry; the game was designed, coded, tested and screenshotted in this
one session.

## What was built

- `game/index.html` — page shell, 1280×720 canvas, title "Langit Nusantara".
- `game/styles.css` — full-viewport dark page, canvas centred.
- `game/main.js` (~1,050 lines, no dependencies):
  - Pseudo-3D projection `proj(x, y, z)` with focal length from a 55° FOV,
    horizon at y=300, camera 140 m behind the plane.
  - Seeded RNG (mulberry32) world: 10 islands (palm / volcano / village
    kinds), 8 clouds (incl. storm clouds), gold rings, one island runway.
  - Flight model: bank/turn, pitch/climb, throttle, speed envelope
    140–340 km/h, stall below 150 km/h, fuel burn, 90 s rounds.
  - Scoring: ring +100 × combo, ring +3 s / +8 fuel; runway low pass +250;
    storm −6 fuel/s and combo break; missed ring resets combo.
  - Rendering: sunset sky gradient, sun + glow, sea with sun-glitter,
    islands with sand/grass/palms/volcano smoke/village huts, runway strip
    with centre dashes and "07", gold rings with pulse + distance label,
    clouds, speed streaks, red-and-white prop plane (fin, cheatlines,
    wings, red tips, prop blur, nav lights), particles, flash on ring pass.
  - HUD: altitude / speed / heading, score + combo, time + fuel bar,
    throttle bar, next-ring readout, attitude indicator, flight-path marker,
    off-screen ring arrow, floating score popups; title / pause / game-over
    overlays; best score in localStorage.
  - WebAudio synth: engine (sawtooth + lowpass), wind (filtered noise),
    ring chime, landing fanfare, click; M to mute.
  - Deterministic staged scenes via `?shot=start|play|ring|runway&seed=11`
    for screenshots; `window.__langit` test hooks.
- `main.ts` — entry program (Node 22): copies `game/` and `screenshots/`
  to the output directory and writes the submission dossier.
- `serve.ts` — tiny static server (port 8080) used only for local testing.
- `screenshots/` — 4 real renders (JPEG, each ≤ 256 KiB).

## Play-test (headless Chromium, local CDP driver)

Driver: `~/workspace/flight-game-work/cdp.mjs` (Node WebSocket CDP client,
own code — not part of the submission). Result: **18/18 checks passed**,
zero console/page errors:

1. title state loads; 2. canvas present; 3. no errors on load;
4. Enter starts the game; 5. steering changes x (−28.6) and altitude (+38);
6. ring pass raises score 0 → 100; 7. ringsHit counts;
8. pause works; 9. timer frozen while paused (89.90 → 89.90);
10. resume works; 11. game over on timeout; 12. best score saved;
13. restart resets score to 0; 14–17. all four screenshots ≤ 256 KiB
(87,531 / 68,814 / 71,264 / 65,306 bytes); 18. no console/page errors.

## Bugs found and fixed during testing

1. **Pause never engaged (found by the test, 16/18 first run).** The
   keydown handler had two sequential `if`s: the first paused the game,
   the second immediately saw `state === 'paused'` and resumed it in the
   same event. Fixed by making the resume branch an `else if`. Re-test:
   18/18.
2. **Runway invisible in the staged shot.** At z=640 the strip projected
   to a ~14 px sliver. Moved to z=350 (and once to z=180, where the plane
   hid the strip) — final z=350, len=400: the full strip, "07", dashes and
   edge lights are visible ahead of the plane.
3. **Plane read as "landed" over islands.** A fake ground-shadow ellipse
   under the plane grounded it visually whenever an island passed beneath.
   Removed (a plane at 185 m casts no such shadow here).
4. **Ring distance label hidden behind the plane.** Moved from below the
   ring to above it.

## Screenshots

All four were viewed by the builder before submission:
1-start (title screen, controls, TERBANG button), 2-play (chase view,
islands, volcano, ring 420 m ahead, full HUD), 3-ring (gold ring ahead,
"175 m" label above it), 4-runway (runway "07" on the island airstrip
ahead, plane on the centreline).
