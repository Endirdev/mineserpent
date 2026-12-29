/* Mobile & tablet smoke pass: loads the page at phone, tablet, and desktop
 * viewports in headless Chrome and reports what overflows, what's clipping,
 * whether the touch HUD (status card, pause button, minimap, thumb pad) is laid
 * out without collisions, whether multi-touch steering follows the dragging
 * finger while Boost is held, whether pause freezes the board, and whether the
 * fidelity defaults match. Takes screenshots for inspection. No dependencies
 * beyond puppeteer-core.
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

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const overlaps = (a, b) => a && b && !a.hidden && !b.hidden &&
  a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;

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
  await sleep(1200);

  // ---------------------------------------------------------------- menu
  const menu = await tab.evaluate(`(() => {
    const r = (el) => el.getBoundingClientRect();
    const menu = document.getElementById('menu');
    const h1 = menu.querySelector('h1');
    const cardRect = r(menu.querySelector('.card'));
    const skins = r(document.querySelector('#skins'));
    const play = r(document.getElementById('play'));
    const segs = [...document.querySelectorAll('.seg')].map(s => r(s).right);
    return {
      innerW: window.innerWidth, innerH: window.innerHeight,
      scrollW: document.documentElement.scrollWidth,
      cardW: cardRect.width, cardH: cardRect.height,
      cardRight: cardRect.right, cardBottom: cardRect.bottom,
      skinsRight: skins.right, h1W: h1.getBoundingClientRect().width,
      menuScrollH: menu.scrollHeight, menuClientH: menu.clientHeight,
      canScroll: menu.scrollHeight > menu.clientHeight + 1,
      playTop: play.top, playBottom: play.bottom, playH: play.height,
      segRight: Math.max(...segs),
      segOn: document.querySelectorAll('.seg button.on').length,
    };
  })()`);
  const problems = [];
  if (menu.scrollW > menu.innerW + 1) problems.push(`document scrollWidth ${menu.scrollW} > viewport ${menu.innerW}`);
  if (menu.cardRight > menu.innerW + 1) problems.push(`menu card right edge ${menu.cardRight.toFixed(0)} > viewport ${menu.innerW}`);
  if (!menu.canScroll && menu.cardH > menu.innerH) problems.push(`menu is too tall (${menu.cardH.toFixed(0)} > ${menu.innerH}) but not scrollable`);
  if (menu.skinsRight > menu.innerW + 1) problems.push(`skin picker row overflows right edge (${menu.skinsRight.toFixed(0)})`);
  if (menu.segRight > menu.innerW + 1) problems.push(`segmented control overflows right edge (${menu.segRight.toFixed(0)})`);
  if (menu.segOn !== 2) problems.push(`expected one active option per segmented control, found ${menu.segOn}`);
  // on touch layouts Play must be on screen without scrolling (it docks to the bottom)
  if (mobileView && (menu.playBottom > menu.innerH + 1 || menu.playTop < 0)) problems.push(`Play button off screen (top ${menu.playTop.toFixed(0)}, bottom ${menu.playBottom.toFixed(0)}, viewport ${menu.innerH})`);
  if (mobileView && menu.playH < 44) problems.push(`Play button too small to tap (${menu.playH.toFixed(0)}px)`);

  await tab.screenshot({ path: join(out, `${label}-menu.png`) });

  // ---------------------------------------------------------------- run
  await tab.goto(page + '?autostart=1&difficulty=classic', { waitUntil: 'load' });
  await sleep(3500);
  const play = await tab.evaluate(`(() => {
    const kids = ['stats', 'board-panel', 'feed', 'bottom', 'hud-foot', 'tbar', 'pausebtn', 'pad', 'minimap', 'boostbtn', 'digbtn', 'flagbtn'];
    const out = { innerW: window.innerWidth, innerH: window.innerHeight };
    out.scrollW = document.documentElement.scrollWidth;
    out.rows = document.querySelectorAll('#board .row').length;
    out.fidelity = document.getElementById('fidelity').value;
    out.dpr = window.MineserpentRender.dpr;
    const bp = document.getElementById('board-panel');
    out.boardHidden = getComputedStyle(bp).display === 'none' || bp.classList.contains('hidden');
    out.boostBtnVisible = document.getElementById('boostbtn').offsetParent !== null;
    out.tbarVisible = getComputedStyle(document.getElementById('tbar')).display !== 'none';
    const lead = document.getElementById('m-leader').getBoundingClientRect();
    out.leaderH = lead.height;
    out.leaderRight = lead.right;
    out.leaderName = document.getElementById('m-leader-name').textContent;
    out.leaderLen = document.getElementById('m-leader-len').textContent;
    out.mLength = document.getElementById('m-length').textContent;
    out.mRank = document.getElementById('m-rank').textContent;
    out.mSwept = document.getElementById('m-swept').textContent;
    out.topLbl = document.getElementById('top-lbl').textContent;
    out.els = {};
    for (const id of kids) {
      const el = document.getElementById(id);
      if (!el || el.offsetParent === null && getComputedStyle(el).position !== 'fixed') { out.els[id] = { hidden: true }; continue; }
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) { out.els[id] = { hidden: true }; continue; }
      out.els[id] = { top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: r.width, h: r.height };
    }
    return out;
  })()`);
  const playProblems = [];
  if (play.scrollW > play.innerW + 1) playProblems.push(`scrollWidth ${play.scrollW} > viewport ${play.innerW}`);
  for (const id of Object.keys(play.els)) {
    const e = play.els[id];
    if (e.hidden || id === 'feed') continue;   // the feed is empty until something happens
    if (e.left < -1 || e.right > play.innerW + 1) playProblems.push(`#${id} left=${e.left.toFixed(0)} right=${e.right.toFixed(0)} (viewport ${play.innerW})`);
    if (e.bottom > play.innerH + 1 || e.top < -1) playProblems.push(`#${id} top=${e.top.toFixed(0)} bottom=${e.bottom.toFixed(0)} (viewport ${play.innerH})`);
  }

  await tab.screenshot({ path: join(out, `${label}-game.png`) });

  const boardProblems = [];
  let extra = '';
  if (mobileView) {
    const E = play.els;
    if (!play.boardHidden) boardProblems.push('leaderboard panel should be hidden on mobile/tablet');
    if (!play.tbarVisible) boardProblems.push('#tbar status card should be visible on mobile/tablet');
    if (!play.boostBtnVisible) boardProblems.push('#boostbtn should be visible on mobile/tablet');
    for (const id of ['stats', 'hud-foot']) if (!E[id].hidden) boardProblems.push(`desktop #${id} should be hidden on mobile/tablet`);
    for (const id of ['boostbtn', 'digbtn', 'flagbtn', 'pausebtn']) {
      if (E[id].hidden) boardProblems.push(`#${id} missing`);
      else if (E[id].w < 44 || E[id].h < 44) boardProblems.push(`#${id} is ${E[id].w.toFixed(0)}x${E[id].h.toFixed(0)}, below the 44px touch target`);
    }
    // nothing in the HUD may sit on top of anything else
    const pairs = [['tbar', 'pausebtn'], ['tbar', 'minimap'], ['tbar', 'pad'], ['pausebtn', 'minimap'], ['minimap', 'pad'],
      ['boostbtn', 'digbtn'], ['boostbtn', 'flagbtn'], ['digbtn', 'flagbtn']];
    for (const [a, b] of pairs) if (overlaps(E[a], E[b])) boardProblems.push(`#${a} overlaps #${b}`);
    if (play.leaderH > 20) boardProblems.push(`#m-leader wrapped or grew too tall (${play.leaderH.toFixed(1)}px > 20px)`);
    if (play.leaderRight > E.tbar.right + 1) boardProblems.push(`#m-leader overflows #tbar (${play.leaderRight.toFixed(0)} > ${E.tbar.right.toFixed(0)})`);
    if (!play.leaderName.startsWith('#1 ') && !play.leaderName.startsWith('#2 ')) boardProblems.push(`#m-leader-name is '${play.leaderName}', expected '#1 ...' or '#2 ...'`);
    if (!play.leaderLen) boardProblems.push('#m-leader-len is empty');
    if (!/^\d+$/.test(play.mLength)) boardProblems.push(`#m-length is '${play.mLength}'`);
    if (!/^#\d+$/.test(play.mRank)) boardProblems.push(`#m-rank is '${play.mRank}'`);
    if (!/%$/.test(play.mSwept)) boardProblems.push(`#m-swept is '${play.mSwept}'`);
    if (play.fidelity !== 'low') boardProblems.push(`mobile default fidelity is '${play.fidelity}', expected 'low'`);
    if (play.dpr !== 1.25) boardProblems.push(`mobile Low dpr is ${play.dpr}, expected 1.25`);

    // multi-touch: hold Boost with one finger, steer with another. The snake must
    // aim at the steering finger, not at the Boost button.
    const B = E.boostbtn;
    const bx = (B.left + B.right) / 2, by = (B.top + B.bottom) / 2;
    const sx = w * 0.5, sy = h * 0.42;   // open board straight above the centre
    const cdp = await tab.createCDPSession();
    await tab.evaluate(() => { const me = window.MineserpentGame.me(); me.mass = 120; me.score = 120; });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: bx, y: by, id: 1 }] });
    await sleep(60);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: bx, y: by, id: 1 }, { x: sx, y: sy, id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: bx, y: by, id: 1 }, { x: sx, y: sy - 40, id: 2 }] });
    await sleep(120);
    const mt = await tab.evaluate(() => {
      const me = window.MineserpentGame.me();
      return { aim: me.aim, boost: me.boost, on: document.getElementById('boostbtn').classList.contains('on'), dead: me.dead };
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(60);
    const afterUp = await tab.evaluate(() => ({ on: document.getElementById('boostbtn').classList.contains('on') }));
    if (!mt.dead) {
      const want = -Math.PI / 2;
      const diff = Math.abs(Math.atan2(Math.sin(mt.aim - want), Math.cos(mt.aim - want)));
      if (diff > 0.6) boardProblems.push(`multi-touch steering aims ${mt.aim.toFixed(2)} rad, expected ~${want.toFixed(2)} (toward the dragging finger)`);
      if (!mt.on || !mt.boost) boardProblems.push(`holding Boost while steering: pressed=${mt.on}, boosting=${mt.boost}`);
      if (afterUp.on) boardProblems.push('Boost stayed pressed after the finger lifted');
      extra += `, 2-finger aim ${mt.aim.toFixed(2)}`;
    }

    // pause: the board stands still until Resume
    const P = E.pausebtn;
    await tab.touchscreen.tap((P.left + P.right) / 2, (P.top + P.bottom) / 2);
    await sleep(150);
    const p1 = await tab.evaluate(() => ({ state: window.MineserpentGame.state(), t: window.MineserpentGame.world().time, sheet: !document.getElementById('pause').classList.contains('hidden') }));
    await sleep(400);
    const p2 = await tab.evaluate(() => ({ t: window.MineserpentGame.world().time }));
    await tab.screenshot({ path: join(out, `${label}-pause.png`) });
    if (p1.state !== 'paused' || !p1.sheet) boardProblems.push(`pause button: state=${p1.state}, sheet shown=${p1.sheet}`);
    if (p2.t !== p1.t) boardProblems.push(`world kept running while paused (${p1.t.toFixed(2)} -> ${p2.t.toFixed(2)})`);
    const pauseFit = await tab.evaluate(() => {
      const r = document.querySelector('#pause .card').getBoundingClientRect();
      return { right: r.right, bottom: r.bottom, top: r.top };
    });
    if (pauseFit.right > w + 1 || pauseFit.top < -1) boardProblems.push('pause sheet does not fit the viewport');
    await tab.evaluate(() => document.getElementById('resume').click());
    await sleep(300);
    const p3 = await tab.evaluate(() => ({ state: window.MineserpentGame.state(), t: window.MineserpentGame.world().time }));
    if (p3.state !== 'playing' || p3.t === p2.t) boardProblems.push(`resume: state=${p3.state}, world time moved=${p3.t !== p2.t}`);

    // on tall-phone, verify that being rank #1 flips the leader line to rank #2
    if (label === 'tall-phone') {
      await tab.evaluate(() => { const me = window.MineserpentGame.me(); if (me && !me.dead) { me.mass = 9999; me.score = 9999; } });
      await sleep(350);
      const r2 = await tab.evaluate(() => {
        const wd = window.MineserpentGame.world();
        const top2 = wd.leaderboard(2);
        return {
          lbl: document.getElementById('m-leader-name').textContent,
          len: document.getElementById('m-leader-len').textContent,
          h: document.getElementById('m-leader').getBoundingClientRect().height,
          expectName: top2[1] ? top2[1].name : '',
          expectLen: top2[1] ? String(Math.round(top2[1].mass)) : '',
        };
      });
      if (r2.lbl !== '#2 ' + r2.expectName) boardProblems.push(`when #1, leader line is '${r2.lbl}', expected '#2 ${r2.expectName}'`);
      if (r2.len !== r2.expectLen) boardProblems.push(`when #1, leader length is '${r2.len}', expected '${r2.expectLen}'`);
      if (r2.h > 20) boardProblems.push(`when #1, leader line wrapped (${r2.h.toFixed(1)}px > 20px)`);
    }
  } else {
    if (play.boardHidden || play.rows < 10) boardProblems.push(`desktop board hidden=${play.boardHidden}, rows=${play.rows}, expected visible with 10+ rows`);
    if (play.boostBtnVisible) boardProblems.push('#boostbtn should be hidden on desktop');
    if (play.tbarVisible) boardProblems.push('#tbar should be hidden on desktop');
    if (play.topLbl !== 'Best:') boardProblems.push(`desktop #top-lbl is '${play.topLbl}', expected 'Best:'`);
    if (play.fidelity !== 'high') boardProblems.push(`desktop default fidelity is '${play.fidelity}', expected 'high'`);
  }

  // ---------------------------------------------------------------- death
  await tab.evaluate(`window.MineserpentGame.kill();`);
  await sleep(700);   // updateHud runs every 12 frames
  const dead = await tab.evaluate(`(() => {
    const p = document.getElementById('board-panel');
    const c = document.querySelector('#dead .card').getBoundingClientRect();
    const again = document.getElementById('again').getBoundingClientRect();
    const tiles = [...document.querySelectorAll('#dead .tile b')].some(b => b.scrollWidth > b.clientWidth + 1);
    return { flagged: p.classList.contains('hidden'), gone: p.offsetParent === null,
      cardTop: c.top, cardBottom: c.bottom, cardRight: c.right, againBottom: again.bottom, againH: again.height, tilesClipped: tiles };
  })()`);
  await tab.screenshot({ path: join(out, `${label}-game-dead.png`) });
  await tab.close();

  const deadProblems = [];
  if (dead.cardRight > w + 1) deadProblems.push(`death card overflows right edge (${dead.cardRight.toFixed(0)})`);
  if (dead.againBottom > h + 1) deadProblems.push(`Play again is below the fold (${dead.againBottom.toFixed(0)} > ${h})`);
  if (dead.againH < 44) deadProblems.push(`Play again too small to tap (${dead.againH.toFixed(0)}px)`);
  if (dead.tilesClipped) deadProblems.push('a death-card stat is clipped');
  if (mobileView && !dead.gone) deadProblems.push('leaderboard panel should be hidden on mobile/tablet while dead');
  if (!mobileView && dead.flagged) deadProblems.push('board panel hidden while dead on desktop, expected it to stay');

  console.log(`\n=== ${label}  (${w}x${h}) ===`);
  console.log(`menu: card ${menu.cardW.toFixed(0)}x${menu.cardH.toFixed(0)}, play ${menu.playTop.toFixed(0)}-${menu.playBottom.toFixed(0)}, h1 ${menu.h1W.toFixed(0)}px, scroll ${menu.scrollW}x${menu.menuScrollH}`);
  if (problems.length) problems.forEach(p => console.log(`  !! ${p}`)); else console.log('  menu layout OK');
  if (playProblems.length) playProblems.forEach(p => console.log(`  !! ${p}`)); else console.log('  game HUD in bounds');
  if (boardProblems.length) boardProblems.forEach(p => console.log(`  !! ${p}`));
  else console.log(`  UI & fidelity OK (${mobileView ? `touch: "${play.leaderName} ${play.leaderLen}" (${play.leaderH.toFixed(1)}px), low @ dpr ${play.dpr}${extra}, pause freezes` : `desktop: ${play.rows} rows, #top-lbl "${play.topLbl}", high @ dpr ${play.dpr}`})`);
  if (deadProblems.length) deadProblems.forEach(p => console.log(`  !! ${p}`)); else console.log(`  death card OK (${dead.cardTop.toFixed(0)}-${dead.cardBottom.toFixed(0)})`);
  console.log(`  shots: ${join(out, `${label}-menu.png`)}  ${join(out, `${label}-game.png`)}  ${join(out, `${label}-game-dead.png`)}`);
  allProblems += problems.length + playProblems.length + boardProblems.length + deadProblems.length;
}
await browser.close();
process.exit(allProblems ? 1 : 0);
