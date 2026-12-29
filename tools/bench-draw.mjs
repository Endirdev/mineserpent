/* Deterministic painter benchmark: builds the SAME scene (seeded PRNG, fixed
 * camera) and times MineserpentRender.draw() calls, so canvas raster noise can't
 * mask JS-side paint costs. Uses the shared scene from tools/bench-common.mjs.
 *
 * The batch mean is the headline number. The p50/p95/max come from per-frame
 * samples that force a flush after each frame, because Chromium defers 2D canvas
 * raster until the next flush and an unforced sample only times the recording of
 * a frame.
 *
 * Requires google-chrome (or CHROME_PATH) and puppeteer-core:
 *   npm install --no-save puppeteer-core
 *
 *   node tools/bench-draw.mjs
 *   node tools/bench-draw.mjs --baseline    # re-record test/bench-draw-baseline.json
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { SCENE, openPage, statOf } from './bench-common.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const BASELINE_FILE = join(here, '..', 'test', 'bench-draw-baseline.json');

const { browser, tab } = await openPage(1280, 720, 1);

const out = await tab.evaluate(`
  (() => {
    ${SCENE}
    // the shipped look paints the halo and the veil "on your snake only", and the
    // cast above was truncated so it may not contain the player: without a player
    // such a look paints no halo and no veil at all, which would read as a much
    // cheaper workload than the game plays. Marking a survivor changes its colours
    // and nameplate ink, not the work, so the shares stay comparable
    const LOOK0 = MineserpentRender.LOOK;
    let wantsPlayer = false;
    for (const wk in LOOK0) if (/PlayerOnly/.test(wk) && LOOK0[wk]) wantsPlayer = true;
    if (wantsPlayer && w.snakes.every(function (s) { return !s.player; })) big.player = true;
    const view = { x: big.x(), y: big.y(), zoom: 0.7, shakeX: 0, shakeY: 0 };

    const N = 300;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) MineserpentRender.draw(w, view);
    const drawMs = (performance.now() - t0) / N;

    // per-frame samples: the readback forces Chromium to run the raster inside the
    // sample, otherwise a frame is only timed as far as recording its display list
    function flush() { MineserpentRender.ctx.getImageData(0, 0, 1, 1); }
    for (let i = 0; i < 10; i++) { MineserpentRender.draw(w, view); flush(); }
    const samples = [];
    for (let i = 0; i < 120; i++) {
      const a = performance.now();
      MineserpentRender.draw(w, view);
      flush();
      samples.push(performance.now() - a);
    }

    const mini = document.getElementById('minimap');
    const t1 = performance.now();
    for (let i = 0; i < N; i++) MineserpentRender.drawMinimap(w, mini, big);
    const miniMs = (performance.now() - t1) / N;

    let segs = 0, alive = 0;
    for (const s of w.snakes) if (!s.dead) { segs += s.pts.length; alive++; }
    return { drawMs, samples, miniMs, segs, alive, food: w.food.length, revealed: sw.revealed, flags: sw.flags };
  })()
`);
await browser.close();

const frame = statOf(out.samples);
const scene = `[${out.alive} snakes, ${out.segs} body pts, ${out.food} pellets, ${out.revealed} revealed, ${out.flags} flags]`;
console.log(`draw ${out.drawMs.toFixed(3)}ms/frame  frame p50 ${frame.p50.toFixed(2)} p95 ${frame.p95.toFixed(2)} max ${frame.max.toFixed(2)}ms  minimap ${out.miniMs.toFixed(3)}ms  ${scene}`);

const rec = {
  label: 'draw',
  meanMs: out.drawMs,
  p50Ms: frame.p50,
  p95Ms: frame.p95,
  maxMs: frame.max,
  miniMs: out.miniMs,
  scene: { alive: out.alive, segs: out.segs, food: out.food, revealed: out.revealed, flags: out.flags },
};
if (process.argv.includes('--baseline')) {
  writeFileSync(BASELINE_FILE, JSON.stringify({ stamp: new Date().toISOString(), results: [rec] }, null, 2));
  console.log('saved as the baseline -> test/bench-draw-baseline.json');
} else if (existsSync(BASELINE_FILE)) {
  const base = JSON.parse(readFileSync(BASELINE_FILE, 'utf8')).results.find((x) => x.label === 'draw');
  if (base) {
    const dm = ((out.drawMs - base.meanMs) / base.meanMs) * 100;
    const d50 = ((frame.p50 - base.p50Ms) / base.p50Ms) * 100;
    const dp = ((frame.p95 - base.p95Ms) / base.p95Ms) * 100;
    console.log(`baseline mean ${base.meanMs.toFixed(3)} -> ${out.drawMs.toFixed(3)}ms (${dm >= 0 ? '+' : ''}${dm.toFixed(1)}%)  p50 ${base.p50Ms.toFixed(2)} -> ${frame.p50.toFixed(2)}ms (${d50 >= 0 ? '+' : ''}${d50.toFixed(1)}%)  p95 ${base.p95Ms.toFixed(2)} -> ${frame.p95.toFixed(2)}ms (${dp >= 0 ? '+' : ''}${dp.toFixed(1)}%)  minimap ${base.miniMs.toFixed(3)} -> ${out.miniMs.toFixed(3)}ms`);
  }
}
