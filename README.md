# Mineserpent

A local, offline clone of Slither.io. No server, no build step, no dependencies — the
bots play the game exactly the way people do: they hunt pellets, dodge bodies, chase
smaller snakes, cut things off, and die to the ring.

Open `index.html` in a browser and you are playing.

## Published

**https://endirdev.github.io/mineserpent/** — GitHub Pages, served from the root of `main`.
No build step: Pages copies the files verbatim (`.nojekyll` opts out of Jekyll so nothing
is transformed), so the deployed page is byte-for-byte the one in this repo.

Redeploying is just pushing; Pages picks up a push to `main` in about a minute.

```
git add -A && git commit -m "what changed" && git push
```

The browser only ever fetches `index.html`, `styles.css`, the four `js/` files and
`audio/neon-drift.ogg`. `tools/` and `test/` are for regenerating and checking, and are
public alongside the rest.

```
mineserpent/
  index.html        the page: canvas + menu + HUD + death card
  styles.css        UI chrome
  js/core.js        the simulation (no DOM: runs in Node too)
  js/render.js      canvas painter (no logic)
  js/main.js        glue: input, camera, sound, UI
  js/music.js       background music: fade-in, ducking, on/off
  audio/            neon-drift.ogg (3.9 MB) + .mp3 fallback
  tools/make_track.py    synthesizes the soundtrack from scratch
  tools/test_master.py   unit checks for the master-chain blocks
  tools/analyze_track.py checks the rendered track (tempo, tuning, headroom, clipping)
  tools/bench-page.mjs   headless-Chrome frame bench: world.step and Render.draw on the real page
  tools/bench-draw.mjs   painter bench: one fixed scene, timed as a batch
  tools/bench-pacing.mjs frame pacing bench: what the rAF loop renders per frame at any refresh rate
  test/smoke.mjs    headless simulation + rule tests
  test/bench.mjs    seeded-PRNG simulation bench (match + stress scenarios)
```

## Play

| Input | Action |
| --- | --- |
| Mouse | steer toward the cursor |
| Space, Shift **or** middle click | boost (burns your own length, drops it as food behind you) |
| A / D, arrows | steer without a mouse |
| Left click | dig **any** grid square on the board |
| Right click | flag or unflag any grid square |
| S / F | dig / flag the grid cell your head is on |
| M | mute |
| Esc | back to the menu |
| Touch | drag to steer, the **Boost**, **Dig** and **Flag** buttons appear on small screens |

Rules, same as the real thing:

- Eat pellets to grow. Length is your score.
- Your head touching another snake's body kills **you**; their body bursts into food.
- Head to head kills **both**.
- The red ring kills you.
- Boost is paid for with length, so a boosted snake shrinks.

**The minefield** — this branch frankensteins a minesweeper onto the same grid: every
world grid square hides either a safe cell or a mine (~9/12/15% by difficulty). A left
click names any square and digs it, a right click flags or unflags it; `S` / `F` dig and
flag the square your **head** is on, for when you would rather dig where you are. Blanks
cascade, numbers with matching flags chord (dig again on a satisfied number and the rest
of the ring opens). Hidden mines are inert — a snake slithers over them without trouble;
only a dig detonates, and a blast chain-detonates neighbouring mines and kills the digger,
credited honestly on the death card ("You dug a mine", not "you hit the wall"). Clear all
~1300 safe cells and the feed awards +60 length. The cleared area paints onto the minimap
so you can plan routes across the board, and the death card reports how much you swept.
The two games never otherwise interact: bots never dig, and mines never touch movement.
The first dig of every run is a guaranteed safe probe — if a mine sat under it, the mine
just moves to a hidden cell somewhere else (spawn cells are mine-free for the same reason).

## Running the tests

Simulation and game rules, headless, no browser:

```
node test/smoke.mjs
```

It plays 90 simulated seconds of *Ruthless*, prints the match report, then runs
deterministic rule checks: cut-offs, head-to-head, ring deaths, growth, boost cost and
boost payout — plus the minefield: density, adjacent counts, dig/flag/chord behaviour,
full-clear and spawn safety. It also asserts `world.step` stays well inside a 16.6 ms frame.

If you have Chrome and puppeteer-core, a page-level QA run drives the real UI
(menu, real mouse and keyboard events, HUD, kill feed, death card, respawn, mute) and
writes screenshots to `/tmp/opencode/shots`.

## Performance

The simulation is benchmarked headless with a **seeded PRNG**, so a run before a change
and a run after it play the same match and the numbers mean something:

```
npm install --no-save puppeteer-core   # dev-only; the game itself has no deps
node test/bench.mjs                    # medians for two scenarios, vs the saved baseline
node test/bench.mjs --baseline         # re-record the baseline after a deliberate change
node tools/bench-page.mjs              # real page in headless Chrome: step + draw per frame
node tools/bench-draw.mjs              # painter-only: one fixed scene, 300 draws as a batch
node tools/bench-draw.mjs --baseline   # re-record; also prints frame p50/p95/max
node tools/bench-pass.mjs              # what each pass of a frame is worth, both cameras
node tools/pixel-diff.mjs . 9e21ae7    # two painters, one scene: how many pixels moved
node tools/bench-pacing.mjs --simhz=144  # frame pacing emulating a 144Hz display
node tools/bench-pass.mjs --look glass=false,veilAlpha=0  # price a dialled look
node tools/bench-pass.mjs --fidelity low    # price a shipped graphics level
node tools/pixel-diff.mjs . . --view worst --look rimPlayerOnly=true  # what a look does to the picture
```

Reading the render benches needs four facts about how they run:

- **Software raster.** They pass `--disable-gpu`, and headless Chrome builds no GL
  context at all, so absolute ms describe this machine, not your GPU. Only same-machine
  before/after counts mean something; the same code measured in two sittings drifts ~10%
  (the fixed scene read 10.0–10.3 ms one session and 11.0–11.4 ms the next).
- **Chromium defers 2D canvas work.** A frame or a pass measured on its own only times
  the recording of its display list until a flush runs, so `bench-pass` forces a flush
  (a 1x1 readback) per pass and per frame and calibrates the readback out. That is also
  why `bench-pass`'s passes do not sum to its frame line, and why its frame line sits
  above `bench-draw`'s batch mean: forcing flushes stops Chromium coalescing across
  frames. The pass *shares* are the point; the absolute ms are not comparable across
  benches.
- **Camera matters.** `tools/bench-draw.mjs` is pinned to a mid-play camera, where only
  ~59 revealed cells land on the canvas, so a change whose cost grows with the opened
  board reads flat there; measure those with `tools/bench-pass.mjs --view worst` (1248
  revealed cells at zoom 0.40, which is also where the click hitch lives).
- **A frame sample is only honest once its warm-up frames are flushed too.** Chromium
  keeps the display lists of frames that were never flushed, so the first timed flush
  realises the whole backlog: five unflushed warm-up frames make that first sample six
  frames of raster, 219.7 ms against a 38 ms steady frame at the wide-open camera (8
  warm frames read 336.6 ms, so the backlog is linear in what is queued). With a dozen
  samples p95 *is* that sample, which is why the p95 and max columns of the older
  `bench-pass` sittings said 200–330 ms while nothing in the game takes that long, and
  why their means sit ~20% above p50. `bench-pass` now flushes its warm-ups, prints how
  many frames sit over twice p50, and blits the baked vignette sheet the way the painter
  does (`R.vignette` has been null since the bake shipped, so the pass used to paint an
  opaque full-canvas rect). The honest worst-camera tail is a 39.2 ms p50, 42.7 ms p95,
  44.3 ms max and 0/40 frames over twice p50.

Nothing in the painter stutters. The real page at the same camera — 2560x1440, zoom 0.40
with the whole board open, 1476 revealed cells — runs 1.4 ms of `draw` and 0.9 ms of `step`
per frame; its rAF intervals sit at 33 ms (one dropped frame, 271 of 394) and 50 ms (two,
90 of 394), max 50 ms. The limiter is Skia's raster of the translucent area — ~0.7 canvases
of dashed strokes, 0.78 of wash, 0.13 of additive glow — which the compositor realises
between frames, so a wide-open screen plays at 30 Hz rather than 60 and never hitches.
The fidelity ladder is what moves that number: p50 frame 39.2 ms at High, 35.1 at Medium,
26.0 at Low.

`tools/pixel-diff.mjs` is what makes a painter change safe: both painters render the
same pinned scene in one page, since a screenshot of two runs is not comparable — the
scene is only reproducible inside one page. It reports the purity guard, pixels above
8/255, and what each pass leaves in the 2D context, which later passes inherit.

`test/bench.mjs` measures a normal 90s Ruthless match and a *stress* board — everyone
force-fed past 600 mass, bodies at the segment cap, the worst `world.step` ever sees:

| scenario | mean step before | mean step after |
| --- | --- | --- |
| match  | 3.88 ms | **1.08 ms** (−72%) |
| stress | 12.44 ms | **2.96 ms** (−76%), p95 4.3 ms |

What bought that, in order of payoff:

- **Spatial hash, flat array.** The hash keyed buckets in a `Map` and computed
  `Math.floor(x / cell)` per item; profiling showed that indexing was ~47% of a
  stressed step. Cells are now addressed by index in a plain array, with one
  reciprocal multiply replacing each division, and `clear()` empties buckets in
  place.
- **Squared distances everywhere.** Steering, collisions, pellet pickup, and spawn
  placement all compared `d²` against a squared threshold; the old code ran
  `Math.sqrt` millions of times a second, including twice per comparison inside the
  threat sort.
- **Per-decision precomputation.** Bot steering recomputed threat vectors, pellet
  directions, and normalized hunt/flee/center vectors once *per candidate heading* —
  seventeen times over. Everything a heading needs is now computed once per decision,
  and the heading loop is pure multiply-adds.
- **Bucket-direct queries.** Hot paths iterate hash buckets through a callback
  instead of copying a search window's contents into a shared scratch array.
- **Body chain step.** `moveBody` used three divisions per link; it now uses one
  reciprocal. It is the remaining top item (~48% of a stressed step), and it is
  `sqrt`-bound by the exact-spacing constraint — that part is the algorithm, not overhead.
- **Painter allocations.** Colour strings (pellet glow, sweeper washes, per-skin rim
  and stripe shades), dash arrays, and the nameplate font were assembled per pellet,
  per snake, per frame; they are built once and reused. Headless Chrome cannot show
  the win — SwiftShader raster dominates the ~10 ms software frame — but it retires
  a few hundred string allocations per frame on real hardware, and the live-page bench
  measures step −14% game / −25% stressed with draw unregressed.
- **Sweeper marks pass.** Digging and flagging cells by hand reported a hitch that grew
  with the part of the board already open: the layer painted every cleared cell on its
  own, so a dig left behind another per-cell wash plus up to six stroke/fill calls per
  flag or mine — each of which re-resolved its paint and re-applied the arena clip —
  and that cost was paid again by every later frame. The visible cells are now walked
  once into reused lists, and the fills (washes by tint, flag sheets, mine discs, rims,
  spokes) share paths in runs. The flag's pole and base keep their own stroke: batched
  with other cells' strokes the software raster widens the antialiased edge of a thin
  line, which moved the base by ~8% of a channel. Output is otherwise pixel-for-pixel
  the old painter — max channel delta 4/255, no pixel above 8 — and the layer alone
  goes 0.059 → **0.049 ms** on the fixed scene, frame ~10.8 → ~10.1 ms.
- **Vignette bake.** The vignette is screen-space and static between resizes, but it
  was rasterised as a radial-gradient fill over the whole canvas every frame: **8.36 ms
  of a 81.7 ms worst-case frame** (2560×1440, zoom 0.40, whole board open) and 2.08 ms
  of the 14.25 ms normal one. `resize()` now bakes it once into an offscreen sheet at
  device resolution with the same transform and the same shape as the painted rect, and
  the frame pays one 1:1 `drawImage` instead: **0.48 ms and 0.12 ms**, i.e. 8.4 ms and
  2.1 ms of every frame retired. The sheets agree to max channel delta 2/255 everywhere
  — all of it from the 8-bit alpha a bitmap has to carry — with nothing above 8, at both
  dpr 1 and a forced dpr 2. It trades one more full-canvas buffer (the canvas memory
  doubles; 133 MB at a 4K HiDPI desktop), paid per resize. Fixed-scene draw 10.58 →
  **8.82 ms** in the same sitting.
- **Sweeper wash runs.** The washes are a per-op cost, not a blend cost: painting the
  same 1248 rects opaque retired 3% of their 13.1 ms, while merging each row's
  consecutive same-tint cells into one rect retired 70% of it (1248 rects → 327). An
  open board's wash went 13.1 → **3.97 ms** and the `drawSweeper` slice 18.3 → **9.9 ms**
  (29.2% → 15.7% of the flush-forced worst-case frame, p50 61.5 → 53.1 ms). Joining
  rects is coverage-exact by construction — axis-aligned `fillRect` coverage is whole
  pixels (0/1), so disjoint rects cover the same set of pixels however they are joined,
  measured at max channel delta 0 with nothing different at all, at both cameras and a
  forced dpr 2. Merging into a single path per tint keeps the last 0.8 ms but is not a
  candidate: one path cancels the shared edges of adjacent subpaths and drops coverage
  over whole regions. Note that `tools/bench-draw.mjs` reads this change as flat (8.4
  vs 8.4 ms) — its mid-play camera leaves only ~59 revealed cells on the canvas.

- **What the marks layer is made of, and the cuts the lab offers.** With the High
  default painting, `drawSweeper` at the wide-open camera is 11.2 ms over 1248
  revealed cells, and the split by op kind (`bench-pass` now prints it) says: 327
  wash rects 4.6 ms (41%), 746 number glyphs 3.3 ms, 211 mines' rims and spokes
  2.9 ms, mine discs 1.0 ms. Ops match cost — 12.7 us a wash rect, 5.6 us a glyph —
  so the layer is per-op bound and the exact routes are out: the digits cannot be
  blitted from a cached sheet (11.84 → 14.4 ms in the earlier attempt) and the
  washes are already one rect per row run. What pays is a look change, so it ships
  as two `LOOK` knobs with lab rows (`spokes`, `numMinPx`), both defaulting to the
  shipped shape: `spokes=0` takes a mine's asterisk to a ringed disc, 11.2 → **8.7 ms**
  and 0.39% of pixels moved at the worst camera; `spokes=4` keeps a four-point mine,
  10.2 ms, 0.20%; `numMinPx=56` skips the digits when a cell is under that many
  device px — where a wide-open board's numbers read as smudges — 11.2 → **7.4 ms**,
  1.8% of pixels at the worst camera and 0% at the normal one, where cells are 84 px
  and the guard never fires. This is the layer a click repaints, so these are the
  dig and chord hitch: the slice scales with revealed cells and the board never
  stops costing something.

- **What the food layer is made of, and the cuts the lab offers.** The pass is
  4.5 ms of the 54.7 ms worst frame over 1287 pellets: 2574 arc/fill pairs at
  0.61 us an op, and the same loop with every canvas op removed is 0.009 ms, so the
  layer is entirely raster plus per-call setup — the walk itself costs nothing. Its
  two discs split 2.6 ms halo against 1.9 ms core even though a halo is only 5.9
  device px across here, because a halo is 4.4× the core's area and every one of
  them is an antialiased additive blend on an opaque canvas. The halo is therefore
  the whole lever, and it ships as two `LOOK` knobs with lab rows: `glowMinPx` skips a
  halo under a device-px floor and `glowMul` shrinks one, so the cuts can be dialled
  without touching the painter. The floor is the one that pays and does not blind
  anyone, and it shipped at **8 device px**: the pass goes 4.5 → **3.8 ms** for 0.47%
  of pixels moved at the worst camera (0.32% by more than 8/255, max delta 52) and
  leaves the mid-play camera pixel-identical, max delta 0 at the same 0.95 ms, since
  mid-play pellets carry 9.4–20.6 px of halo. The floors step down the ladder: Medium's
  10 takes the pass to **2.4 ms** (0.81% of pixels worst, 0.03% and max delta 26 mid-play,
  four pellets in view lose their glow) and Low's 12 to **1.9 ms** (1.50% worst, 0.25%
  mid-play). `glowMul=0` buys the same 2.0 ms at both cameras but moves 3.2% of mid-play
  pixels, and a tight `glowMul=1.4` only retires 12% — shrinking a halo is not where the
  cost is.

- **The boundary pass, which the camera never got to skip.** `drawBoundary` painted a
  2,645 world px disc of `rgba(255,40,85,0.07)` and then three strokes of the whole
  arena circle — 26, 9 and a dashed 2.5 — regardless of where the camera was, so at a
  mid-play camera it paid a full canvas of translucent blend plus ~16.6k device px of
  circumference for an edge that is a chord off the bottom of the screen. Neither the
  wash nor the rim has a `LOOK` knob, so this cost is fidelity-independent and survived
  every graphics level. Both halves are now camera-gated: when the padded window sits
  wholly inside the arena, the wash is one `fillRect` over the window — an axis-aligned
  rect covers the same device pixels the disc covered there, coverage-exact by
  construction — and the rim is skipped unless its 26 px band can reach the window
  (`near ≤ R + 13` and `far ≥ R − 13`, from the rect-to-origin distance). The pass
  always exits with the same context it used to, so a camera that hides the edge cannot
  change what a later pass inherits. Mid-play the pass goes **0.288 → 0.122 ms** (4.5% →
  1.9% of the 6.4 ms frame); wide-open the edge is on screen and the arc path is taken,
  so it reads **0.76 → 0.81 ms**, noise. `pixel-diff` at both cameras and a forced dpr 2
  says max channel delta 0, nothing different at all, with every probed pass leaving the
  same context. The same window is threaded to `drawEffects`, which drops a shock ring
  once its 9 px stroke clears the padded window — kills run at ~1.9/s in a ruthless
  match and most of them happen off camera, each one previously paying an additive arc.
  On this machine that pass sits at the instrument floor (0.001 ms), so the win is
  geometric rather than measured here: it is the tessellation a software raster would
  otherwise pay. The dash table behind the stripes also stopped growing without bound —
  `band` tracks a live radius, so the key space wandered at ~0.4 new tenths a second —
  recycling after 96 entries, which hands back an equal array and cannot move a pixel.
- **The boost hum's param timeline.** `sfx.boost()` is called every frame, and the old
  body appended a `setTargetAtTime` to one long-lived `AudioParam` every time: on the
  real page with the graph running and the boost held, that is **2,470 events in 60 s —
  41.17 a second, one per drawn frame**, and Safari ≤ 14 prunes nothing from a param
  timeline, so the audio thread re-scans the whole history from event 0 on every render
  quantum and the insert scan walks it too, all session: 148k events after an hour of
  play, streamed 345 times a second. The hum is one continuous oscillator whose gain
  only moves when the boost moves, so the append is now guarded on the state actually
  changing, and the same run reads **10 events in 60 s** — one per boost state change,
  which is how often the player dies and respawns. The sound is unchanged exactly, not
  approximately: a `setTargetAtTime` leaves `v(t) = target + (v₀ − target)·e^(−(t−t₀)/0.08)`,
  and re-issuing it every frame composes to `e^(−Δt/0.08)` over the whole hold, the same
  curve one event from the frame the state moved would leave. `boostGain.gain.value` is
  written nowhere else, so the guard cannot desync.
- **Mute only silenced the wire.** `setMuted` wrote `master.gain.value = 0` and left
  the graph alone, so the boost hum stayed a live source node for the whole session —
  the audio thread rendered a sawtooth at gain 0 every quantum, whether or not anyone
  was listening — and every blip still allocated an oscillator/gain pair and re-resolved
  its param timeline. Measured on the real page over a 90 s run with the button clicked
  mid-run: **1 oscillator started and never stopped, 1 live source at peak during the
  26.6 s of "Sound: off", 4.40 osc/s plus 4.40 gain/s of node churn in it against 3.38
  osc/s with sound on, and 59.29 setTargetAtTime a second into the dead param**. The pair
  is now torn down on mute — `stop()` then `disconnect()` — and rebuilt on unmute, which
  re-issues the one `setTargetAtTime` the boost was holding, so unmuting mid-boost carries
  the hum on rather than starting it from silence; `blip` returns early while muted since
  master is at 0 anyway. The same run reads **0 live sources, 0 nodes a second and 0
  param events while muted**, 1 source while audible, and exactly **1 event** in the 300
  ms after unmuting with the boost held — the re-arm, and nothing else.
- **Music "off" never turned the music off.** `setEnabled` flipped a flag; the element
  carried on with everything. The ramp interval was opened once and never cleared, so it
  wrote `el.volume` every 60 ms forever — long after any fade had landed — and the media
  stack kept decoding the 3:14 track ahead. Over the 13.5 s of a run with music off:
  **the element's own clock advanced 13.44 s of song, a full playthrough of decode for a
  track nobody hears, and the ramp spent 223 volume writes in it**, against 16.67 writes/s
  for the whole 90 s session with the ramp settled. The ramp now stops once a fade lands
  (`stopRamp`) and is put back only when a goal moves (`wake`, on the toggle, on ducking
  and on `start`), the volume is written only when the value actually changed, and a fade
  to zero pauses the element — so the same window reads **1.01 s of song, which is the
  fade-out itself, 15 writes, 0.93 of samples paused, and the timer held across 12% of
  samples instead of 100%**, with 13 intervals opened and 13 cleared against the shipped
  1 opened and never cleared. The audible fade is untouched: off lands on silence at
  **1005 ms against the shipped 1006 ms**, the fade-in writes at the same rate (23 writes
  per 1.5 s both ways, landing 2209 ms after the click against 2105 ms, one 60 ms tick
  apart), and what the fix removes is the writes after the ramp ended — 15 where the
  shipped code wrote 23 over the same window. Re-enabling resumes the paused element from
  where it paused rather than from bar 1, and the autoplay-policy resume path is shared
  by the boot and the toggle, so a deliberate off is not undone by the next tap. The
  same hold from the menu is measured end to end: music off 2.5 s into a run used to
  leave the element playing at 2.45 s of decoded song and ready 4, and now leaves it
  **paused at 0 s**, and switching it back on mid-play fades in on the identical curve
  in both trees — 0.504 at 1.5 s into the fade — with 9.46 s of song played at run end
  against the shipped 11.95 s, the difference being exactly the 2.45 s HEAD had decoded
  while the toggle said off.

### Shapes that were measured and did not pay

Paint is either a per-op cost or a raster cost, and which one a layer pays is not
guessable: each candidate below was measured against the shipped shape on the pinned
scene, same sitting, and none of them beat it.

- **Board numbers as cached glyph tiles.** Offscreen tiles plus `drawImage` read
  **11.84 → ~14.4 ms** on the repo bench: a blit of a resampled bitmap costs more than
  `fillText` of a small glyph. Not retried.
- **Batching the food pass.** Fully batched is slower at both cameras, **6.39 vs 4.31 ms**
  worst and **1.22 vs 0.72 ms** normal — and re-probed against the eight fat paths
  grouped by hue, **6.6 vs 4.7 ms**, same verdict. Its glow area is only **0.13 canvases**
  even at the widest camera, so there is no area to trade and Chromium's per-call setup is
  what the shipped 8-calls-per-pellet shape already keeps cheap.
- **The food pass, blitted.** A per-hue offscreen sprite carrying both discs, at the
  largest pellet's device size, reads **3.2 vs 4.5 ms**: one 12 px blit instead of six
  calls does buy 30%, but it moves 1.98% of pixels by more than 8/255 at max delta 236
  where the shipped pass moves none — every pellet resamples the sheet, and at these
  sizes resampling is the whole picture. Keeping the shape means keeping the discs.
- **The food pass without the additive blend.** Painting the same discs with
  `source-over` instead of `lighter` retires 27% of the pass at the worst camera and
  31% mid-play, but moves max delta 117: halos stack where pellets crowd, which is
  also why removing one halo's contribution moves delta 89 pixels rather than the
  26/255 a single halo would add. A blend change is not a knob the painter should
  take quietly.
- **The snake bodies, 46% of the worst-case frame and 71% of the normal one.** They are
  three thick dashed strokes per snake — rim at `2r + 5`, body at `2r`, the stripe at
  `2r` half a dash period over — so the question was whether the cost is per-stroke
  overhead, dash tiling, path geometry, translucent blend, or the raster. It is the
  raster, and every shape probe retired nothing at either camera:

  | shape probe (worst / normal) | retired |
  | --- | --- |
  | batch each pass across snakes, grouped by width + paint | **−6%** (28.9 vs 27.2 ms worst, 6.84 vs 6.42 ms normal) — fewer, fatter paths lose the coalescing, same verdict as the food pass |
  | dash pattern removed (solid strokes) | 1–2% (0.60 ms at worst, 0.11 at normal) |
  | stripe made opaque | 1–4% (0.35 ms at worst, 0.07 at normal) |
  | polyline points collapsed within a device pixel | 0–2% — and the workload has **zero** points closer than one device pixel, the body lattice is coarser than the raster |
  | `Path2D` built once and stroked three times | ±2%, i.e. noise |
  | marginal cost of each stroke | rim 10.1, body 9.3, stripe 9.0 ms worst — near-equal, so the cost tracks painted area |

  Painted area is what the look dictates: ~0.7 canvases of stroke on screen at the
  worst camera over ~2255 antialiased dash subpaths, and at ~40 ms per canvas that
  raster is where the time goes. The one retirable item is the rim's interior, which
  the body stroke paints over again (~33% of the slice), and it cannot be skipped here:
  the context is created with `{ alpha: false }`, so a composite-behind op like
  `destination-over` is a no-op against pixels that are already opaque. Clipping the
  polylines to the window is not a lever either — 60% of the walked centreline is
  offscreen at the normal camera yet costs nothing, because Skia discards offscreen
  raster before it costs anything.

  The look-coupled route is the veil: `LOOK.veilAlpha` at 0 turns the
  `drawSweeperOverlay` pass off, retiring ~10% of the worst frame, and covered marks
  then read only through the body's stripe windows — a look change, and
  not one this pass has taken.

  Cost per look, one sitting of `tools/bench-pass.mjs --look` (median frame at each
  camera; the snakes column is that slice's mean at the worst camera):

  | look | worst frame | normal frame | snakes, worst |
  | --- | --- | --- | --- |
  | the look these knobs were dialled against (`rimPlayerOnly=false, veilPlayerOnly=false`, the default before the High level shipped) | 50.1 ms | 8.80 ms | 28.3 ms |
  | `rimGrow=0` — no halo stroke on anything | 41.3 ms | 6.80 ms | 19.2 ms |
  | `rimPlayerOnly=true` — halo on your snake only | 41.4 ms | 6.90 ms | 19.1 ms |
  | `glass=false` — one solid tube, halo still on | 42.7 ms | — | 20.5 ms |
  | `glassPlayerOnly=true` — bots solid, you keep the glass | 43.6 ms | 7.00 ms | 20.2 ms |
  | `veilAlpha=0` — no mark veil anywhere | 44.8 ms | — | 28.8 ms |
  | `veilPlayerOnly=true` — veil under your body only | 46.1 ms | 8.90 ms | 27.7 ms |
  | all three, everywhere (`rimGrow=0,glass=false,veilAlpha=0`) | 27.1 ms | 4.30 ms | 10.4 ms |
  | all three, player-only | 28.0 ms | 4.90 ms | 11.0 ms |

  Read as shares: the halo is a third of the snake slice, the stripe windows a
  further 27% of it, and the veil is 5.8 ms — 8% of a worst frame but 0.1 ms (1%)
  of a mid-play one. Each knob retires its shape whole: `rimGrow=0` takes 9.1 ms of
  the 28.3 ms slice, `glass=false` takes 7.8, `veilAlpha=0` takes all 5.8 of the
  overlay pass. The High default has since shipped with `rimPlayerOnly` and
  `veilPlayerOnly` already on, so the rows that put a halo or a veil back on the
  bots describe a look the game no longer plays; the current ladder is priced in
  the fidelity section below.

  The player-only question — can the shape changes be limited to the bots? —
  measures as nearly free, because 43 of the 44 snakes on a worst-case screen are
  bots. Retiring a shape on the bots only, and keeping your own snake exactly as
  shipped:

  | shape | retired everywhere | retired on bots only | share kept |
  | --- | --- | --- | --- |
  | halo | 9.1 ms | 9.2 ms | ~97%, the gap is measurement noise |
  | stripe windows | 7.8 ms | 8.1 ms | ~97% |
  | mark veil | 5.8 ms | 5.2 ms | 89% |
  | all three | 17.9 ms of slice + 5.8 ms of veil | 17.3 ms + 5.2 ms | 97% / 89% |

  At the normal camera the halo retires 2.17 ms everywhere and 1.90 player-only
  (88%), and the all-three combo 4.36 and 3.85 (88%) — but the veil retires 0.067 ms
  either way, so player-only or not is immaterial mid-play. The bench pins the
  **fattest** snake as the player when a player-only knob is in play, the
  pessimistic case for a real run: your own body is usually the longest thing on the
  screen, so yours is the one tube still paying the strokes you kept. `veilPlayerOnly`
  stamps the cells your body touches — 43 of the 2025 in that scene, printed by
  `bench-pass` — from the post-step body points with 6 world px of slack, so the
  veil edge sits on cell boundaries around the tube rather than hugging it, and the
  walk is a few thousand array writes against the 5.2 ms of paint it retires.

  The appearance half of the same trade, from `pixel-diff` with the look applied to
  one renderer and the code identical on both sides:

  | look | worst camera | normal camera |
  | --- | --- | --- |
  | `rimPlayerOnly=true` | 3.9% of pixels move, 2.4% by more than 8/255 | 4.7%, 3.1% |
  | `veilPlayerOnly=true` | 2.8% move, 0.35% by more than 8 (max delta 26) | 0.9%, 0.2% |
  | all three, player-only | 15.2% move, 12.5% by more than 8 | 20.2%, 18.9% |

  So the veil is the saving you cannot see past alpha 26/255 — marks under bot
  bodies stop ghosting — the halo is a visible thinning of every bot outline, and
  the solid-bot tube is the loud one.

### Graphics fidelity

High is what ships: the `LOOK` table carries it, so a level says what it turns off
against the shipped look rather than adding to it. The menu picks it, **G** and the
HUD `Graphics` button cycle High, Medium and Low, and `?fidelity=low` pins one. A
level writes knobs, it does not branch the painter: the switch puts every knob back
from a copy of the shipped table and then applies its own list, so a level always
lands on a known look even if the dev lab had dialled sliders. The level is a session
setting, not a per-run one: `setFidelity` mirrors it into the menu's select, so a level
taken by **G** or the HUD button survives the respawn after a death — and the select
only wins at a run start when something outside the page moved it.

  | level | knobs it turns off | worst frame | normal frame | snakes, worst | food, worst |
  | --- | --- | --- | --- | --- | --- |
  | High (the shipped table: halo, glass stripes and veil on your snake only, and pellet halos floored at `glowMinPx 8` device px) | — | 38.8 ms | 7.10 ms | 20.0 ms | 3.61 ms |
  | Medium (`rimGrow=0, veilAlpha=0, glowMinPx=10`) | the halo and the veil off your snake too, and a tighter halo floor | 35.1 ms | 6.70 ms | 20.5 ms | 2.38 ms |
  | Low (Medium's list + `glassPlayerOnly`, halo floor at 12) | plus the bots' glass stripes and every halo when you are zoomed out | 26.0 ms | 4.80 ms | 11.4 ms | 1.80 ms |
  | the look before both changes (everything, everywhere, every halo) | — | 54.7 ms | 9.30 ms | 29.8 ms | 4.40 ms |

  One sitting, medians; the veil mask covers 43 of the 2025 board cells under your
  body wherever a veil still exists, and the sweeper layer costs the same at every
  level (~10.2 ms of marks at the wide-open camera), so Low still spends a third of
  its frame on the board.

  High is where the saving is and where the picture is hurt least: the snake you
  steer is painted exactly as the old default painted it — halo, glass stripes and
  marks ghosting under its body — while 43 of the 44 snakes on a wide-open screen
  are bots, so High retires 8.8 of the ~9.4 ms the halo costs and 5.3 of the 5.9 ms
  of the veil pass. Against the look before both changes that is 6.6% of pixels at
  the worst camera (2.7% of them by more than 8/255, max delta 188: the bots' outlines
  lose their dark halo) and 5.6% mid-play, and High's own halo floor adds 0.47% at
  the worst camera and none of mid-play's, for 7.0% and 5.6% all told. Medium is now
  the cheap step in both senses: the shapes it drops only exist on your own snake, so
  the whole step is 1.03% of pixels worst and 0.77% mid-play, and most of that is its
  floor of 10 device px — alone that floor is 0.81% worst, and 0.03% and max delta 26
  mid-play, the four smallest pellets in view losing their glow. What it buys is 3.7
  ms of the 38.8 ms frame, 3.61 → 2.38 ms of the food pass. Low stays the loud step
  (12.6% of pixels against High at the worst camera, 17.9% mid-play, max delta 171/179)
  and the big one: bots collapse to one solid tube, the snake slice drops from 20.0 to
  11.4 ms, and its floor of 12 takes the pellet pass to 1.80 ms.

`tools/bench-pass.mjs` prices a level directly (`--fidelity low`, reading the table
in js/main.js, published as `window.MineserpentFidelity`), and with neither flag it
pins the shipped table, so the baseline row above is what the game plays. Both
bench-pass and `pixel-diff` pin the fattest pinned snake as a player when either
side of the comparison wants a player-only look — with no player in the scene, an
"on your snake only" look would paint no halo and no veil at all.
### The shape lab

Whether any of those looks is acceptable is a judgement about the picture, not a
number, so the game page carries a dev panel for dialling it in: press **K** in a run
to show it (K again hides it). One slider per `LOOK` knob — the ten that shade or
shape the snakes first (`stripeAlpha`, `bandMul`, `rimAlpha`, `rimGrow`,
`rimPlayerOnly`, `glass`, `glassPlayerOnly`, `veilAlpha`, `veilPlayerOnly`,
`headDisc`), then the board's seven (`washRevealed`, `washFlag`, `washMine`,
`cursorAlpha`, `numScale`, and the two marks cuts `spokes` and `numMinPx`), then the
field's two (`glowMul`, `glowMinPx`) — with the value shown beside each, a live
**`draw ms/frame`** readout so the cost of the look follows the appearance, and an
**Export look** button that writes the `LOOK` table back as typed (a `// was` comment
marks what moved) for pasting, plus a URL that replays the same look in the page.
The three `*PlayerOnly` knobs apply a shape change to the bots only, which keeps your
own snake exactly as shipped. `tools/pixel-diff.mjs` takes the same `--look` string
and applies it to its B renderer, so `node tools/pixel-diff.mjs . . --view worst --look
rimPlayerOnly=true,glassPlayerOnly=true,veilPlayerOnly=true` counts how many pixels a
dialled look moves with the code unchanged — the appearance half of the trade, next
to the cost table above.
`LOOK` starts at the shipped High values, so the lab changes nothing until a slider
moves; the picture at those defaults is the old painter's with the bots stripped of
halo and veil — 6.6% of pixels at the worst camera, 2.7% of them by more than 8/255,
which `pixel-diff . <the commit before this>` counts, while the guard that matters
for painter changes, the same code on both sides, still reads max channel delta 0. The panel is dev-only: the shape knobs,
`buildTune`/`toggleTune`, the `k` keydown line, the `tuneOn` lines in the frame loop
and the `.tune` CSS block are what to delete when the dialled look is shipped, as
`git log` shows was done once before (`4b6117c`).

### Frame pacing

Fast frames are useless if the motion they show stutters. The simulation ticks at a
fixed 1/60 s, so on a 120/144/165Hz screen the old loop drew the same world state for
over half the frames — `tools/bench-pacing.mjs` (which swaps in a synthetic rAF clock,
since headless Chrome pins rAF to its own scheduler) measured **58% of rendered frames
stalled at 144Hz and 64% at 165Hz**.

The fix is standard render interpolation: every body point keeps the position it had
at the start of the last step (`px`/`py`), and the painter draws each snake between
that history and the current state at `lerp = acc / STEP` — the leftover fraction of
the accumulator. The camera tracks the interpolated head, so screen motion matches
what is drawn. Stalled frames are now **0%** at every emulated refresh rate. At a true
60Hz display the accumulator drains fully each frame, so `lerp ≈ 0` and the painter
draws the exact physics state; with frame-time jitter it slides smoothly between the
last two steps instead of popping. The accumulator's overflow after the 4-step-per-
frame cap is clamped to one step instead of discarded, so the world clock no longer
silently drifts behind wall time after a load spike. The cost is two stores
per point per step and one lerp per point per drawn frame — the step benchmark shows
no regression, and draw picks up ~0.04 ms, invisible against raster.

## How it works

**Bodies** are a chain of points. The head moves, then every point behind it is pulled
to an exact spacing from the one in front, which is what makes the snake bend smoothly.
Mass decides how many points exist (`12 + 0.9 × mass`, capped at 900), how fat the tube
is, how fast it goes, and how sharply it can turn — so a fat snake is slow to steer.

**Rendering** draws each snake as three strokes of one path: a dark outline, the body
colour, then the second colour through a dash pattern, which gives the ringed Slither.io
skin. Bands use butt caps: round caps stretch every dash by half the tube width and
fuse the rings into a solid line. Everything is culled to the camera.

**Collisions** use a spatial hash rebuilt every frame from every other body point, and a
second hash for food. A head dies when it lands within `body radius + 0.55 × own radius`
of a foreign point; hitting point zero of a snake (its head) kills both.

**Bots** do not follow a script. Each steering decision scores 17 candidate headings:
penalty for any enemy body segment projected along that heading, reward for pellets in
that direction, reward for intercepting a smaller snake (aimed where it is *going*),
reward for running away from a bigger one, a strong pull toward the middle near the
ring, and a preference for small corrections so movement looks alive. They think 15-20
times per second and boost to close a gap, to escape, or to reach a rich patch.

Difficulty (`Chill / Classic / Ruthless`) changes bot count, how far they see, how
sharply they turn, how eager they are to boost, and how big they spawn.

## Music — *Neon Drift*

A 3:14 synthwave track, written and synthesized from scratch by `tools/make_track.py`:
no samples, no soundfont, no external instruments — additive band-limited oscillators,
butterworth filters, ADSR, sidechain pumping, chorus, a dotted delay on the lead and a
five-tap comb reverb, arranged as intro → main → hook → break → climax → outro.

```
92 BPM · A minor · i–VI–III–VII (Am – F – C – G)
drums: synthesized kick, snare, hats, clap, crash, tambourine — low saturation drive,
       top end kept under ~13 kHz (hard-saturated noise transients are what a lossy
       codec turns into audible clipping, and they are the loudest thing in the mix)
bass: 16th-note octave-jumping saw with a sub octave
pad:  detuned saws, chorus, slow filter, pumped on the kick
lead: pick-in saw with vibrato and delay; the hook melody, an octave up in the climax
master: mid/side width, section level matching, RMS glue, 8 ms lookahead limiter,
        true-peak normalization at -5.2 dBTP for lossy-encode headroom
```

The master chain has no saturation on the bus. It used to be a `tanh` on the summed mix,
which is a distortion unit: the loud sections drove it hardest, so the section that
*should* be the biggest was the one that sounded clipped (measured on the old render:
crest factor 3.55 in the main section collapsing to 2.41 in the climax — the transients
being shaved off). It is now gain control that adds no harmonics: a stereo-linked
lookahead limiter whose ceiling sits 1.4 dB above the target, and a final normalization
measured on the **true** peak (4× oversampled), because the inter-sample maxima are what
clips in a DAC and the lossy encoders add a few dB of transient overshoot on top.

Regenerate it (numpy + scipy, and ffmpeg for the encodes):

```
python3 tools/test_master.py           # ~1s, checks the limiter/glue/balance blocks
python3 tools/make_track.py            # ~2 min, writes audio/neon-drift.{ogg,mp3}
python3 tools/analyze_track.py         # checks what it produced
```

`test_master.py` checks each master block against the property it needs — the lookahead
window must see a peak *before* it arrives, gain must fall fast and rise slowly, filters
must warm-start (one that starts from zero mutes the intro), the limiter must hold its
ceiling, section trims must only ever cut. All of those were found by testing, not by
reading.

`analyze_track.py` decodes the finished file and measures the things that are easy to get
wrong: the beat grid (92.3 BPM detected against the 92.0 written), every bar's bass
fundamental against the chord plan (16/16 bars in tune), band energy per section,
dropouts, flat-topped runs, true peak after lossy encoding, and the per-section crest
factor — the objective signature of saturation, loudness rising while transient headroom
collapses. Current: PASS, true peak 0.605 (-4.4 dBTP), crest 3.54 main vs 3.23 climax,
zero flat-topped runs.

In game, the track fades in over 2s when you start, ducks to 35% while the death card is
up and comes back on respawn. The Music toggle is remembered between visits. It plays
through a plain audio element on purpose: WebAudio cannot read local files on a `file://`
page, so a graph-based player would break the "open index.html" workflow. The music is
generated here, so it is yours to use — nothing to license.

## Tuning

Everything lives in `CFG` at the top of `js/core.js` — world radius, food density, body
spacing, speed, boost drain, bot scan ranges. `DIFFICULTY` holds the three presets.
Camera zoom, colours and skins are in `js/render.js` and `js/core.js`.
