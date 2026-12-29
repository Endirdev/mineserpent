# Mineserpent

An offline, zero-dependency Slither.io + Minesweeper hybrid built with vanilla JavaScript and HTML5 Canvas. Open `index.html` locally or play on GitHub Pages.

**[Play Mineserpent →](https://endirdev.github.io/mineserpent/)**

## Gameplay

- **Slither & grow:** Eat pellets to grow longer. Your length is your score.
- **Cut off rivals:** If your head touches another snake's body, you die and burst into food. Head-to-head collisions kill both snakes.
- **Stay inside the ring:** Touching the red arena boundary is fatal.
- **Boost at a cost:** Boosting doubles your speed while burning your own length into pellets behind you.
- **Sweep the minefield:** Every grid square hides either a safe cell or a mine (9% / 12% / 15% by difficulty). Hidden mines are harmless to slither over — only digging detonates them. Blanks cascade, satisfied numbers chord when dug again, and your first dig (plus spawn cell) is always safe. Clearing all safe cells awards **+60** length.

## Controls

| Input | Action |
| --- | --- |
| Mouse / `A` `D` / Arrows | Steer |
| `Space` / `Shift` / Middle click | Boost |
| Left click | Dig any grid square |
| Right click | Flag or unflag any grid square |
| `S` / `F` | Dig / flag the square under your head |
| `G` | Cycle graphics fidelity (High / Medium / Low) |
| `M` / `P` / `Esc` | Mute / Pause / Menu |
| Touch | Drag anywhere to steer; bottom-right pad for **Boost**, **Dig**, and **Flag** |

## Features

- **Autonomous bots:** 26–44 bots (Chill / Classic / Ruthless) evaluate candidate headings against nearby bodies, oncoming heads, arena walls, high-value pellets, prey, and larger threats.
- **Original synthesized soundtrack (*Neon Drift*):** A 3:14 synthwave track generated completely from scratch in Python (`tools/make_track.py`) with no samples or soundfonts.
- **Zero build step:** Static files (`index.html`, `styles.css`, `js/`, `audio/`) run directly in any modern browser or via GitHub Pages.
- **Scalable graphics:** Three fidelity presets (High / Medium / Low, defaulting to Low on touch/mobile devices) tuned for smooth 60 FPS across desktop and phones.

## Project Layout

```text
index.html        Page markup (canvas, menu, HUD, death/pause overlays)
styles.css        UI and responsive touch styles
js/core.js        Pure simulation & bot AI (DOM-free; runs in Node)
js/render.js      Canvas 2D renderer
js/main.js        Input, camera, HUD, audio, and game loop
js/music.js       Background music fade/duck controller
audio/            Synthesized soundtrack (.ogg / .mp3)
test/             Simulation smoke tests and seeded-PRNG benchmarks
tools/            Render/mobile benchmarks and soundtrack generator
```

## Development & Tests

Gameplay constants (`CFG`) and difficulty presets (`DIFFICULTY`) live at the top of `js/core.js`.

```bash
node test/smoke.mjs           # Headless simulation + AI + rule tests
node test/bench.mjs           # Seeded-PRNG simulation benchmark
```

See [TESTS.md](TESTS.md) for the full browser, render, frame-pacing, and mobile verification harness.

To regenerate and verify the soundtrack (requires `numpy`, `scipy`, and `ffmpeg`):

```bash
python3 tools/test_master.py
python3 tools/make_track.py --no-lead --soft-kit --drums 0.8 --hats 0.62 --out neon-drift-leadless
python3 tools/analyze_track.py
```
