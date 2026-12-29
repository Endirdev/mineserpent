/* Mobile smoke pass: loads the page at phone-sized viewports in headless Chrome
 * and reports what overflows, what's clipping, and takes screenshots for a
 * human to inspect. No dependencies beyond puppeteer-core.
 *
 *   node tools/mobile-check.mjs [dir]
 *
 * Screenshots land in <dir> (default /tmp/opencode/mobile-shots).
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const page = 'file://' + join(here, '..', 'index.html');
const chrome = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const out = process.argv[2] || '/tmp/opencode/mobile-shots';
mkdirSync(out, { recursive: true });

// [width, height, label] — aspect/orientation combos chosen to stress both
// halves of the mobile trigger (max-width 720px, max-height 500px): the
// wide-phone is desktop-width but phone-short, the tablet stays desktop
const VIEWPORTS = [
  [390, 844, 'tall-phone'],
  [360, 640, 'small-phone'],
  [320, 568, 'tiny-phone'],
  [768, 1024, 'tablet-portrait'],
  [844, 390, 'wide-phone'],
];

let allProblems = 0;
const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
});

for (const [w, h, label] of VIEWPORTS) {
  const mobileView = w <= 720 || h <= 500;
  const tab = await browser.newPage();
  await tab.setViewport({ width: w, height: h, deviceScaleFactor: mobileView ? 2 : 1, isMobile: mobileView, hasTouch: mobileView });
  await tab.goto(page, { waitUntil: 'load' });
  await new Promise(r => setTimeout(r, 1200));

  const menu = await tab.evaluate(`(() => {
    const r = (el) => el.getBoundingClientRect();
    const menu = document.getElementById('menu');
    const h1 = menu.querySelector('h1');
    const cardRect = r(menu.querySelector('.card'));
    const skins = document.querySelector('#skins').getBoundingClientRect();
    return {
      innerW: window.innerWidth, innerH: window.innerHeight,
      scrollW: document.documentElement.scrollWidth,
      cardW: cardRect.width, cardH: cardRect.height,
      cardRight: cardRect.right, cardBottom: cardRect.bottom,
      skinsRight: skins.right, h1W: h1.getBoundingClientRect().width,
      menuScrollH: menu.scrollHeight, menuClientH: menu.clientHeight,
      canScroll: menu.scrollHeight > menu.clientHeight + 1,
    };
  })()`);
  const problems = [];
  if (menu.scrollW > menu.innerW + 1) problems.push(`document scrollWidth ${menu.scrollW} > viewport ${menu.innerW}`);
  if (menu.cardRight > menu.innerW + 1) problems.push(`menu card right edge ${menu.cardRight.toFixed(0)} > viewport ${menu.innerW}`);
  // a scrollable menu is fine: the card may extend below the fold, but the menu must be able to scroll
  if (!menu.canScroll && menu.cardH > menu.innerH) problems.push(`menu is too tall (${menu.cardH.toFixed(0)} > ${menu.innerH}) but not scrollable`);
  if (menu.skinsRight > menu.innerW + 1) problems.push(`skin picker row overflows right edge (${menu.skinsRight.toFixed(0)})`);

  await tab.screenshot({ path: join(out, `${label}-menu.png`) });

  // go straight into a run
  await tab.goto(page + '?autostart=1&difficulty=classic', { waitUntil: 'load' });
  await new Promise(r => setTimeout(r, 3500));
  const play = await tab.evaluate(`(() => {
    const kids = ['stats', 'board-panel', 'feed', 'bottom', 'hud-foot'];
    const out = { innerW: window.innerWidth, innerH: window.innerHeight };
    out.scrollW = document.documentElement.scrollWidth;
    out.rows = document.querySelectorAll('#board .row').length;
    out.fidelity = document.getElementById('fidelity').value;
    out.dpr = window.MineserpentRender.dpr;
    out.els = {};
    for (const id of kids) {
      const el = document.getElementById(id);
      if (!el || el.offsetParent === null) { out.els[id] = { hidden: true }; continue; }
      const r = el.getBoundingClientRect();
      out.els[id] = { top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: r.width, h: r.height };
    }
    return out;
  })()`);
  const playProblems = [];
  if (play.scrollW > play.innerW + 1) playProblems.push(`scrollWidth ${play.scrollW} > viewport ${play.innerW}`);
  for (const id of Object.keys(play.els)) {
    const e = play.els[id];
    if (e.hidden) continue;
    if (e.left < -1 || e.right > play.innerW + 1) playProblems.push(`#${id} left=${e.left.toFixed(0)} right=${e.right.toFixed(0)} (viewport ${play.innerW})`);
    if (e.bottom > play.innerH + 1 || e.top < -1) playProblems.push(`#${id} top=${e.top.toFixed(0)} bottom=${e.bottom.toFixed(0)} (viewport ${play.innerH})`);
  }

  await tab.screenshot({ path: join(out, `${label}-game.png`) });

  // kill the player: on mobile viewports the board panel must hide while
  // dead, on desktop it must stay (the death card covers the screen there)
  await tab.evaluate(`window.MineserpentGame.kill();`);
  await new Promise(r => setTimeout(r, 700));   // updateHud runs every 12 frames
  const deadPanel = await tab.evaluate(`(() => {
    const p = document.getElementById('board-panel');
    return { flagged: p.classList.contains('hidden'), gone: p.offsetParent === null };
  })()`);
  await tab.screenshot({ path: join(out, `${label}-game-dead.png`) });
  await tab.close();

  const boardProblems = [];
  if (mobileView) {
    if (play.rows !== 2) boardProblems.push(`mobile board has ${play.rows} rows, expected 2`);
    if (!deadPanel.gone) boardProblems.push('board panel still visible while dead on mobile');
    if (play.fidelity !== 'low') boardProblems.push(`mobile default fidelity is '${play.fidelity}', expected 'low'`);
    if (play.dpr !== 1.25) boardProblems.push(`mobile Low dpr is ${play.dpr}, expected 1.25`);
  } else {
    if (play.rows < 10) boardProblems.push(`desktop board has ${play.rows} rows, expected 10+`);
    if (deadPanel.flagged) boardProblems.push('board panel hidden while dead on desktop, expected it to stay');
    if (play.fidelity !== 'high') boardProblems.push(`desktop default fidelity is '${play.fidelity}', expected 'high'`);
  }

  console.log(`\n=== ${label}  (${w}x${h}) ===`);
  console.log(`menu: card ${menu.cardW.toFixed(0)}x${menu.cardH.toFixed(0)}, skins right ${menu.skinsRight.toFixed(0)}, h1 ${menu.h1W.toFixed(0)}px, scroll ${menu.scrollW}x${menu.menuScrollH}`);
  if (problems.length) problems.forEach(p => console.log(`  !! ${p}`)); else console.log('  menu layout OK');
  if (playProblems.length) playProblems.forEach(p => console.log(`  !! ${p}`)); else console.log('  game HUD OK');
  if (boardProblems.length) boardProblems.forEach(p => console.log(`  !! ${p}`));
  else console.log(`  board & fidelity OK (${mobileView ? 'mobile: 2 rows, hidden while dead, low @ dpr ' + play.dpr : 'desktop: ' + play.rows + ' rows, stays while dead, high @ dpr ' + play.dpr})`);
  console.log(`  shots: ${join(out, `${label}-menu.png`)}  ${join(out, `${label}-game.png`)}  ${join(out, `${label}-game-dead.png`)}`);
  allProblems += problems.length + playProblems.length + boardProblems.length;
}
await browser.close();
process.exit(allProblems ? 1 : 0);
