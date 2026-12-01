# Performance TODO (perf-testing branch)

Baseline numbers (this machine, headless SwiftShader, `node tools/bench-page.mjs` / `bench-draw.mjs`):
- world.step: calm 0.49ms mean / 0.70 p95; stressed 1.36ms / 1.90 p95
- Render.draw: calm 0.30ms / 0.50 p95; stressed 0.48ms / 0.70 p95
- bench-draw (44 snakes, ~20k pts, 1500 pellets, revealed/flags): 6.24ms mean, p95 8.20ms, minimap 0.059ms

## Ordered work
- [x] 1. Frustum cull snake body segments + simplify strokes at low zoom (render.js)
  - Off-screen runs skipped in the body path (contiguous subpaths); sub-4px device tubes skip halo/stripes/boost glow
  - Measured: bench-draw 6.25 -> 5.55ms mean (-16%), p95 8.20 -> 7.20ms (-22%); bench-page unchanged (focused camera)
- [x] 2. Reusable scratch buffers in steerBot (threats / bites) in core.js
  - Module-level pools; only fields rewritten per decision
  - Measured: step 0.49->0.42ms calm / 1.43->1.26ms stressed (~-13%); draw also low this run (0.27->0.17 calm)
- [x] 3. Flash-opacity write guard + skip DOM writes when unchanged (main.js)
  - Guard `dom.flash.style.opacity` writes (skip when unchanged)
  - Verified: updateHud is time-gated (every 12th tick), feed only rebuilds on pushFeed (kill events)
  - Measured: step calm 0.49->0.47ms, stressed 1.43->1.15ms (-19%); draw stressed 0.49->0.38ms (-22%)
- [x] 4. Fixed-timestep accumulator — ALREADY IMPLEMENTED (no change made)
  - Loop already runs STEP = 1/60 with acc, max 4 steps, backlog cap, lerp = acc/STEP
  - Painter interpolates head/body via lerp; verified by bench-pacing: 1.00 steps/frame, 0 stalled frames
  - Judder concern therefore not triggered; nothing rewired

## Notes
- Item 4/5 (fixed timestep) is deliberately separate: visual judder risk. Land as a
  dedicated commit after 1–3 and verify on a dedicated branch/diff before merging.
