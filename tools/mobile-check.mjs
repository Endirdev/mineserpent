/* Mobile & tablet smoke pass: loads the page at phone, tablet, and desktop
 * viewports in headless Chrome and reports what overflows, what's clipping,
 * whether the compact touch UI / repurposed #top-hint / fidelity defaults match,
 * and takes screenshots for inspection. No dependencies beyond puppeteer-core.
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

// [width, height, label, isMobileTouch] — exercises all branches of the
// (max-width: 720px), (max-height: 500px), (pointer: coarse) trigger plus a
// desktop control viewport.
const VIEWPORTS = [
  [390, 844, 'tall-phone', true],
  [360, 640, 'small-phone', true],
  [320, 568, 'tiny-phone', true],
  [844, 390, 'wide-phone', true],
  [768, 1024, 'tablet-portrait', true],
  [1024, 768, 'tablet-landscape', true],
  [1280, 720, 'desktop', false],
];

let allProblems = 0;
const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
});

for (const [w, h, label, mobileView] of VIEWPORTS) {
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
    const bp = document.getElementById('board-panel');
    const btn = document.getElementById('boostbtn');
    const th = document.getElementById('top-hint').getBoundingClientRect();
    const st = document.getElementById('stats').getBoundingClientRect();
    out.boardHidden = getComputedStyle(bp).display === 'none' || bp.classList.contains('hidden');
    out.boostBtnVisible = getComputedStyle(btn).display !== 'none';
    out.topHintH = th.height;
    out.topHintRight = th.right;
    out.statsRight = st.right;
    out.topLbl = document.getElementById('top-lbl').textContent;
    out.topLen = document.getElementById('top-len').textContent;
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

  // on tall-phone, verify that being rank #1 flips #top-hint to show rank #2
  let rank2Info = null;
  if (label === 'tall-phone') {
    const alive = await tab.evaluate(() => {
      const me = window.MineserpentGame.me();
      if (!me || me.dead) return null;
      me.mass = 9999; me.score = 9999;
      return true;
    });
    if (alive) {
      await new Promise(r => setTimeout(r, 350));
      rank2Info = await tab.evaluate(() => {
        const w = window.MineserpentGame.world();
        const top2 = w.leaderboard(2);
        const th = document.getElementById('top-hint').getBoundingClientRect();
        return {
          lbl: document.getElementById('top-lbl').textContent,
          len: document.getElementById('top-len').textContent,
          h: th.height,
          expectName: top2[1] ? top2[1].name : '',
          expectLen: top2[1] ? String(Math.round(top2[1].mass)) : '',
        };
      });
    }
  }

  // kill the player: leaderboard stays hidden on mobile/tablets and visible on desktop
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
    if (!play.boardHidden) boardProblems.push('leaderboard panel should be hidden on mobile/tablet while alive');
    if (!deadPanel.gone) boardProblems.push('leaderboard panel should be hidden on mobile/tablet while dead');
    if (!play.boostBtnVisible) boardProblems.push('#boostbtn should be visible on mobile/tablet');
    if (play.topHintH > 20) boardProblems.push(`#top-hint wrapped or grew too tall (${play.topHintH.toFixed(1)}px > 20px)`);
    if (play.topHintRight > play.statsRight + 1) boardProblems.push(`#top-hint overflows #stats (${play.topHintRight.toFixed(0)} > ${play.statsRight.toFixed(0)})`);
    if (!play.topLbl.startsWith('#1 ') && !play.topLbl.startsWith('#2 ')) boardProblems.push(`mobile #top-lbl is '${play.topLbl}', expected '#1 ...' or '#2 ...'`);
    if (rank2Info) {
      if (rank2Info.lbl !== '#2 ' + rank2Info.expectName) boardProblems.push(`when #1, #top-lbl is '${rank2Info.lbl}', expected '#2 ${rank2Info.expectName}'`);
      if (rank2Info.len !== rank2Info.expectLen) boardProblems.push(`when #1, #top-len is '${rank2Info.len}', expected '${rank2Info.expectLen}'`);
      if (rank2Info.h > 20) boardProblems.push(`when #1, #top-hint wrapped (${rank2Info.h.toFixed(1)}px > 20px)`);
    }
    if (!play.topLen) boardProblems.push('mobile #top-len is empty');
    if (play.fidelity !== 'low') boardProblems.push(`mobile default fidelity is '${play.fidelity}', expected 'low'`);
    if (play.dpr !== 1.25) boardProblems.push(`mobile Low dpr is ${play.dpr}, expected 1.25`);
  } else {
    if (play.boardHidden || play.rows < 10) boardProblems.push(`desktop board hidden=${play.boardHidden}, rows=${play.rows}, expected visible with 10+ rows`);
    if (deadPanel.flagged) boardProblems.push('board panel hidden while dead on desktop, expected it to stay');
    if (play.boostBtnVisible) boardProblems.push('#boostbtn should be hidden on desktop');
    if (play.topLbl !== 'Best:') boardProblems.push(`desktop #top-lbl is '${play.topLbl}', expected 'Best:'`);
    if (play.fidelity !== 'high') boardProblems.push(`desktop default fidelity is '${play.fidelity}', expected 'high'`);
  }

  console.log(`\n=== ${label}  (${w}x${h}) ===`);
  console.log(`menu: card ${menu.cardW.toFixed(0)}x${menu.cardH.toFixed(0)}, skins right ${menu.skinsRight.toFixed(0)}, h1 ${menu.h1W.toFixed(0)}px, scroll ${menu.scrollW}x${menu.menuScrollH}`);
  if (problems.length) problems.forEach(p => console.log(`  !! ${p}`)); else console.log('  menu layout OK');
  if (playProblems.length) playProblems.forEach(p => console.log(`  !! ${p}`)); else console.log('  game HUD OK');
  if (boardProblems.length) boardProblems.forEach(p => console.log(`  !! ${p}`));
  else console.log(`  UI & fidelity OK (${mobileView ? `mobile: no board, #top-hint "${play.topLbl} ${play.topLen}" (${play.topHintH.toFixed(1)}px), low @ dpr ${play.dpr}` : `desktop: ${play.rows} rows, #top-lbl "${play.topLbl}", high @ dpr ${play.dpr}`})`);
  console.log(`  shots: ${join(out, `${label}-menu.png`)}  ${join(out, `${label}-game.png`)}  ${join(out, `${label}-game-dead.png`)}`);
  allProblems += problems.length + playProblems.length + boardProblems.length;
}
await browser.close();
process.exit(allProblems ? 1 : 0);
