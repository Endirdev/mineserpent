/* Mineserpent — glue: input, camera, UI, sound.
 * Talks to the simulation (Mineserpent.World) and the painter (MineserpentRender).
 */
(function () {
  'use strict';

  var S = window.Mineserpent;
  var R = window.MineserpentRender;
  var CFG = S.CFG;

  // ------------------------------------------------------------- dom
  function el(id) { return document.getElementById(id); }
  var canvas = el('game');
  var dom = {
    menu: el('menu'), hud: el('hud'), dead: el('dead'), board: el('board'), boardPanel: el('board-panel'),
    minimap: el('minimap'), feed: el('feed'), flash: el('flash'),
    name: el('name'), skins: el('skins'), difficulty: el('difficulty'),
    play: el('play'), again: el('again'), mute: el('mute'), music: el('music'), menuMusic: el('menu-music'),
    gfx: el('gfx'), fidelity: el('fidelity'),
    length: el('stat-length'), kills: el('stat-kills'), rank: el('stat-rank'),
    boost: el('boost-meter'), boostWrap: el('boostwrap'), topfill: el('top-fill'),
    topHint: el('top-hint'), topLbl: el('top-lbl'), toplen: el('top-len'),
    deadTitle: el('dead-title'), deadBy: el('dead-by'),
    deadLength: el('dead-length'), deadKills: el('dead-kills'),
    deadRank: el('dead-rank'), deadTime: el('dead-time'),
    swept: el('stat-swept'), mines: el('stat-mines'), deadSwept: el('dead-swept'),
    // touch HUD: status card, thumb pad, pause sheet
    mLength: el('m-length'), mRank: el('m-rank'), mOf: el('m-of'), mKills: el('m-kills'),
    mLeader: el('m-leader'), mLeaderName: el('m-leader-name'), mLeaderLen: el('m-leader-len'),
    mLeaderFill: el('m-leader-fill'), mMines: el('m-mines'), mSwept: el('m-swept'),
    boostBtn: el('boostbtn'), digBtn: el('digbtn'), flagBtn: el('flagbtn'),
    pause: el('pause'), pauseBtn: el('pausebtn'), resume: el('resume'),
    pSound: el('p-sound'), pMusic: el('p-music'), pGfx: el('p-gfx'), pQuit: el('p-quit'),
    deadMenu: el('dead-menu'), skinName: el('skin-name'), diffNote: el('diff-note'), howto: el('howto')
  };

  // ------------------------------------------------------------- sound
  function Sfx() {
    this.ctx = null;
    this.master = null;
    this.boostGain = null;
    this.boostOsc = null;
    this.muted = false;
    this.lastEat = 0;
    // what the boost param's timeline currently ends at: the hum is a single
    // continuous oscillator, so its gain only moves when the boost moves
    this.boostState = false;
  }
  Sfx.prototype.start = function () {
    if (this.ctx) return;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(this.ctx.destination);
    if (!this.muted) this.armBoost();
  };
  // the hum is one oscillator running for the whole session, so it is only built
  // while there is something to hear: muted, the graph has no source node left for
  // the audio thread to render every quantum
  Sfx.prototype.armBoost = function () {
    if (this.muted || !this.ctx || this.boostOsc) return;
    var osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 62;
    this.boostGain = this.ctx.createGain();
    this.boostGain.gain.value = 0;
    osc.connect(this.boostGain);
    this.boostGain.connect(this.master);
    osc.start();
    this.boostOsc = osc;
    // a fresh timeline: re-arm whatever the boost is doing now, so unmuting mid-boost
    // carries on rather than starting the hum from silence
    if (this.boostState) this.boostGain.gain.setTargetAtTime(0.05, this.ctx.currentTime, 0.08);
  };
  Sfx.prototype.quietBoost = function () {
    if (!this.boostOsc) return;
    this.boostOsc.stop(this.ctx.currentTime);
    this.boostOsc.disconnect();
    this.boostGain.disconnect();
    this.boostOsc = null;
    this.boostGain = null;
  };
  Sfx.prototype.setMuted = function (m) {
    this.muted = m;
    if (!this.master) return;
    this.master.gain.value = m ? 0 : 0.5;
    if (m) this.quietBoost(); else this.armBoost();
  };
  Sfx.prototype.blip = function (freq, dur, gain, type) {
    if (!this.ctx || this.muted) return;   // master gain 0: the nodes would be silent
    var t = this.ctx.currentTime;
    var o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type || 'triangle';
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(40, freq * 0.55), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  };
  Sfx.prototype.eat = function () {
    if (!this.ctx) return;
    var now = this.ctx.currentTime;
    if (now - this.lastEat < 0.075) return;
    this.lastEat = now;
    this.blip(880, 0.07, 0.10, 'triangle');
  };
  Sfx.prototype.kill = function () { this.blip(1320, 0.22, 0.16, 'square'); };
  Sfx.prototype.death = function () { this.blip(180, 0.55, 0.35, 'sawtooth'); };
  Sfx.prototype.spawn = function () { this.blip(520, 0.16, 0.12, 'sine'); };
  Sfx.prototype.boost = function (on) {
    // called every frame, so this used to append 60 timeline events a second to one
    // long-lived AudioParam: Safari <= 14 prunes nothing, so both the audio thread and
    // the insert scan the whole history from event 0, all session. The value only ever
    // moves with the boost, so append on change and leave the timeline flat in between
    if (on === this.boostState) return;
    this.boostState = on;
    // the pair is torn down while muted, but the state is still tracked so
    // unmuting mid-boost re-arms at the right target instead of at silence
    if (!this.boostGain) return;
    this.boostGain.gain.setTargetAtTime(on ? 0.05 : 0, this.ctx.currentTime, 0.08);
  };
  var sfx = new Sfx();

  // ------------------------------------------------------------- state
  var state = 'menu';
  var world = null;
  var me = null;
  var ghost = null;              // who killed us, for the camera
  var selectedSkin = 0;
  var cam = { x: 0, y: 0, zoom: 1 };
  var shake = 0, flash = 0;
  var lastKills = 0, started = 0;
  var lastFlash = null;
  var pendingDeathKiller = null, pendingKillerId = null;
  var pendingDeathCause = null;
  var feedTimers = [];

  var input = { mx: 0, my: 0, boost: false, keyBoost: false, midBoost: false, keys: {} };
  var touchSeen = false;   // once a finger is about, taps steer only — they must not dig squares

  var NAMES = ['Slinky', 'Noodle', 'Rattlesnake', 'Anaconda', 'Boop', 'Zigzag', 'Mamba',
    'Wiggles', 'Coil', 'Hydra', 'Pythona', 'Slurp', 'Kobra', 'Twisty', 'Biscuit'];

  // ------------------------------------------------------------- start
  function newRun() {
    var diff = dom.difficulty.value;
    if (!world) world = new S.World({ difficulty: diff });
    // a menu pick that never fired the change event (a replay URL, a driven page)
    // still lands at the next run: only when it disagrees, so dialled knobs stay.
    // setFidelity mirrors every level into the select, so the only way to disagree
    // here is a select moved outside the page — a level taken by G or the HUD
    // button survives the respawn that used to walk it back
    if (dom.fidelity.value !== gfxLevel) setFidelity(dom.fidelity.value);
    var name = (dom.name.value || '').trim().slice(0, 14) || NAMES[Math.floor(Math.random() * NAMES.length)];
    dom.name.value = name;
    me = world.spawnSnake({ name: name, skin: S.SKINS[selectedSkin], player: true, bot: false, mass: CFG.snake.startMass });
    me.score = CFG.snake.startMass;
    state = 'playing';
    started = world.time;
    lastKills = 0;
    ghost = null;
    pendingDeathKiller = null;
    pendingKillerId = null;
    shake = 0;
    flash = 0;
    dom.feed.innerHTML = '';
    feedTimers.length = 0;
    cam.x = me.x(); cam.y = me.y(); cam.zoom = targetZoom();
    dom.menu.classList.add('hidden');
    dom.dead.classList.add('hidden');
    dom.pause.classList.add('hidden');
    dom.hud.classList.remove('hidden');
    sfx.start();
    sfx.spawn();
    if (window.MineserpentMusic) { window.MineserpentMusic.duck(false); window.MineserpentMusic.start(); }
  }

  function targetZoom() {
    if (!me || me.dead) return 0.62;
    var z = 1.08 * Math.pow(26 / Math.max(12, me.mass), 0.24);
    return Math.max(0.40, Math.min(1.12, z));
  }

  // ------------------------------------------------------------- input
  // Cached canvas offset and mobile flag updated on resize so touchmove/mousemove
  // and frame() never trigger synchronous layout via getBoundingClientRect().
  var canvasLeft = 0, canvasTop = 0;
  var mobileMQ = window.matchMedia
    ? window.matchMedia('(max-width: 720px), (max-height: 500px), (pointer: coarse)')
    : null;
  function isMobileLayout() {
    return mobileMQ ? mobileMQ.matches : (window.innerWidth <= 720 || window.innerHeight <= 500);
  }
  var mobileViewport = isMobileLayout();
  var _hoverPt = { x: 0, y: 0 };
  function syncViewportMetrics() {
    var r = canvas.getBoundingClientRect();
    canvasLeft = r.left;
    canvasTop = r.top;
    mobileViewport = isMobileLayout();
  }
  window.addEventListener('resize', syncViewportMetrics);
  if (mobileMQ && mobileMQ.addEventListener) mobileMQ.addEventListener('change', syncViewportMetrics);
  syncViewportMetrics();

  // world point under a pointer event — a click names a square on the board
  function pointerWorld(e, out) {
    var z = cam.zoom || 1;
    out = out || { x: 0, y: 0 };
    out.x = cam.x + (e.clientX - canvasLeft - R.w / 2) / z;
    out.y = cam.y + (e.clientY - canvasTop - R.h / 2) / z;
    return out;
  }

  canvas.addEventListener('mousemove', function (e) {
    input.mx = e.clientX - canvasLeft;
    input.my = e.clientY - canvasTop;
    // the square under the pointer is where a click would dig: mark it
    if (world && state === 'playing' && me && !me.dead) world.hover = pointerWorld(e, _hoverPt);
  });
  canvas.addEventListener('mousedown', function (e) {
    if (touchSeen) return;               // taps steer only: they must not dig squares
    if (e.button === 1) { input.midBoost = true; return; }   // middle click holds boost
    if (e.button !== 0) return;          // right click flags, on contextmenu
    // left click digs the square you aimed at
    var p = pointerWorld(e);
    trySweeper(false, p.x, p.y);
  });
  canvas.addEventListener('contextmenu', function (e) {
    e.preventDefault();                // the browser's own menu must not shadow our right click
    if (touchSeen) return;
    var p2 = pointerWorld(e);
    trySweeper(true, p2.x, p2.y);
  });
  // overlays can send the contextmenu up to the document while the pointer is still
  // over the board, so guard that path too
  document.addEventListener('contextmenu', function (e) {
    var t = e.target;
    if (t && t !== canvas && t.tagName !== 'CANVAS') return;   // html UI keeps its menu
    e.preventDefault();
  });
  // boost holds per button: letting go of a dig or a flag must not cancel a
  // boost you are still holding on the middle button
  window.addEventListener('mouseup', function (e) {
    if (e.button === 1) input.midBoost = false;
    else input.boost = false;
  });
  window.addEventListener('blur', function () { input.boost = false; input.midBoost = false; input.keys = {}; });

  // ------------------------------------------------------------- sweeper
  // Digging is mine to aim: a left click names any square on the board, while the
  // keys and the touch buttons dig where the snake's head is. Bots never dig.
  function trySweeper(flag, x, y) {
    if (!(world && state === 'playing' && me && !me.dead)) return;
    if (x === undefined) { x = me.x(); y = me.y(); }   // keys / buttons: where you are
    if (flag) {
      var f = world.flagCell(me, x, y);
      if (f === 'flag') { sfx.blip(360, 0.07, 0.06, 'square'); buzz(12); }
      else if (f === 'unflag') { sfx.blip(300, 0.05, 0.05, 'square'); buzz(8); }
    } else {
      var r = world.digCell(me, x, y);
      if (r === 'boom') sfx.blip(90, 0.5, 0.4, 'sawtooth');
      else if (r === 'chord') { sfx.blip(980, 0.09, 0.07, 'triangle'); buzz(14); }
      else if (r) { sfx.blip(720, 0.06, 0.06, 'sine'); buzz(10); }
    }
  }

  window.addEventListener('keydown', function (e) {
    var tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;   // let the menu fields type
    if (e.code === 'Space' || e.code === 'ShiftLeft') { input.keyBoost = true; e.preventDefault(); }
    if (e.key === 'Escape' && state !== 'menu') toMenu();
    if ((e.key === 'p' || e.key === 'P') && !input.keys[e.key]) {
      if (state === 'paused') resumeGame(); else pauseGame();
    }
    if (e.key === 'm' || e.key === 'M') toggleMute();
    // digging on key-hold auto-repeat would fire every frame: only take fresh presses
    if ((e.key === 's' || e.key === 'S' || e.key === '.') && !input.keys[e.key]) trySweeper(false);
    if ((e.key === 'f' || e.key === 'F') && !input.keys[e.key]) trySweeper(true);
    if ((e.key === 'k' || e.key === 'K') && !input.keys[e.key]) toggleTune();
    if ((e.key === 'g' || e.key === 'G') && !input.keys[e.key]) cycleFidelity();
    input.keys[e.key] = true;
  });
  window.addEventListener('keyup', function (e) {
    if (e.code === 'Space' || e.code === 'ShiftLeft') input.keyBoost = false;
    delete input.keys[e.key];
  });

  // touch: drag anywhere on the board to steer, the thumb pad to boost / dig / flag.
  // CSS touch-action: none on #game prevents browser panning/zooming on the compositor
  // thread, so touchmove can be passive (zero input-blocking stalls on mobile).
  // Steering follows one finger by identifier: e.touches[0] is whichever finger
  // landed first anywhere on the page, so holding Boost and then dragging used to
  // steer toward the Boost button instead of the dragging finger.
  var steerId = null;
  function steerFrom(t) {
    input.mx = t.clientX - canvasLeft;
    input.my = t.clientY - canvasTop;
  }
  function findTouch(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].identifier === id) return list[i];
    return null;
  }
  canvas.addEventListener('touchstart', handleTouch, { passive: false });
  canvas.addEventListener('touchmove', handleTouchMove, { passive: true });
  canvas.addEventListener('touchend', handleTouchEnd, { passive: true });
  canvas.addEventListener('touchcancel', handleTouchEnd, { passive: true });
  function handleTouch(e) {
    e.preventDefault();
    touchSeen = true;
    // the newest finger on the board takes the steering
    var t = e.changedTouches[0];
    steerId = t.identifier;
    steerFrom(t);
    // touch has no pointer parked on a square: the cursor goes back to the head
    if (world) world.hover = null;
  }
  function handleTouchMove(e) {
    if (steerId === null) return;
    var t = findTouch(e.changedTouches, steerId);
    if (t) steerFrom(t);
  }
  function handleTouchEnd(e) {
    if (steerId === null || !findTouch(e.changedTouches, steerId)) return;
    // hand the steering to another finger still on the board; with none left the
    // last aim stands, so the snake keeps its heading
    var rest = e.targetTouches;
    steerId = rest.length ? rest[rest.length - 1].identifier : null;
    if (steerId !== null) steerFrom(rest[rest.length - 1]);
  }

  // a short tick under the thumb on phones that support it
  function buzz(pattern) {
    if (!touchSeen || !navigator.vibrate) return;
    try { navigator.vibrate(pattern); } catch (e) { }
  }

  // thumb-pad buttons: pressed state while held, one action per press
  function padButton(btn, down, up) {
    var held = false;
    function press() { held = true; btn.classList.add('on'); down(); }
    function release() {
      if (!held) return;
      held = false;
      btn.classList.remove('on');
      if (up) up();
    }
    btn.addEventListener('touchstart', function (e) { e.preventDefault(); touchSeen = true; press(); }, { passive: false });
    btn.addEventListener('touchend', function (e) { e.preventDefault(); release(); }, { passive: false });
    btn.addEventListener('touchcancel', release);
    btn.addEventListener('mousedown', function (e) { if (e.button === 0) press(); });
    btn.addEventListener('mouseup', release);
    btn.addEventListener('mouseleave', release);
  }
  padButton(dom.boostBtn, function () { input.boost = true; }, function () { input.boost = false; });
  // dig / flag act on the cell under the head (desktop also has the S / F keys)
  padButton(dom.digBtn, function () { trySweeper(false); });
  padButton(dom.flagBtn, function () { trySweeper(true); });

  function toMenu() {
    state = 'menu';
    input.boost = false;
    dom.menu.classList.remove('hidden');
    dom.hud.classList.add('hidden');
    dom.dead.classList.add('hidden');
    dom.pause.classList.add('hidden');
    paintSegs();
    if (window.MineserpentMusic) window.MineserpentMusic.duck(false);
  }

  // ------------------------------------------------------------- pause
  // The simulation stands still while the sheet is up (frame() skips world.step);
  // the board keeps drawing behind the glass.
  function pauseGame() {
    if (state !== 'playing' || !me || me.dead) return;
    state = 'paused';
    input.boost = false; input.keyBoost = false; input.midBoost = false;
    dom.boostBtn.classList.remove('on');
    dom.pause.classList.remove('hidden');
    if (window.MineserpentMusic) window.MineserpentMusic.duck(true);
  }
  function resumeGame() {
    if (state !== 'paused') return;
    state = 'playing';
    dom.pause.classList.add('hidden');
    if (window.MineserpentMusic) window.MineserpentMusic.duck(false);
  }
  dom.pauseBtn.addEventListener('click', pauseGame);
  dom.resume.addEventListener('click', resumeGame);
  dom.pQuit.addEventListener('click', toMenu);
  // switching apps on a phone must not leave the snake driving blind
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && mobileViewport) pauseGame();
  });

  function toggleMute() {
    sfx.setMuted(!sfx.muted);
    dom.mute.textContent = sfx.muted ? 'Sound: off' : 'Sound: on';
    dom.mute.classList.toggle('off', sfx.muted);
    paintToggle(dom.pSound, !sfx.muted, sfx.muted ? 'Off' : 'On');
  }
  function paintToggle(btn, on, label) {
    btn.classList.toggle('off', !on);
    btn.querySelector('b').textContent = label;
  }

  // ------------------------------------------------------------- segmented controls
  // Each .seg drives the hidden <select> it names, so every reader of
  // dom.difficulty.value / dom.fidelity.value (and the change listeners) is unchanged.
  var DIFF_NOTE = { chill: 'forgiving, fewer snakes', classic: 'standard crowd', ruthless: 'mean, fast, hungry' };
  var segs = document.querySelectorAll('.seg');
  function paintSegs() {
    for (var i = 0; i < segs.length; i++) {
      var sel = el(segs[i].getAttribute('data-for'));
      var bs = segs[i].querySelectorAll('button');
      for (var j = 0; j < bs.length; j++) {
        var on = bs[j].getAttribute('data-v') === sel.value;
        bs[j].classList.toggle('on', on);
        bs[j].setAttribute('aria-checked', on ? 'true' : 'false');
      }
    }
    if (dom.diffNote) dom.diffNote.textContent = DIFF_NOTE[dom.difficulty.value] || '';
  }
  Array.prototype.forEach.call(segs, function (seg) {
    var sel = el(seg.getAttribute('data-for'));
    seg.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b || sel.value === b.getAttribute('data-v')) return;
      sel.value = b.getAttribute('data-v');
      sel.dispatchEvent(new Event('change'));
      paintSegs();
    });
  });

  // ------------------------------------------------------- graphics fidelity
  // A level says what it turns off against the shipped LOOK table; a switch writes
  // every knob back from that copy and then applies its own overrides, so a level
  // always lands on a known look, even if the dev lab had dialled knobs. The three
  // levels ride the costs the shape lab measured (TESTS.md): the halo is a third of
  // the snake slice, the mark veil 8% of a wide-open frame, and the bots' glass
  // stripes another 30% of the slice. High is the shipped look itself, and the
  // names say what each level drops: High keeps the halo, the glass stripes and
  // the mark veil on the snake you steer and leaves the bots without them; Medium
  // also takes the halo and the veil off your snake and lets fewer distant halos
  // through; Low also makes the bots one solid tube while you keep the glass, and
  // drops the distant halos further still.
  var FIDELITY = {
    high: {},
    // Medium removes your own halo/veil, tightens the CSS-px halo floor, gently
    // simplifies curves, and caps backing-store DPR at 1.5x (44% fewer pixels than 2x)
    medium: { rimGrow: 0, veilAlpha: 0, glowMinPx: 10, decimatePx: 0.35 },
    // Low also renders bots as solid tubes (no per-bot dashed strokes), skips
    // the full-screen vignette texture blend, keeps glows for big pellets only,
    // and caps DPR at 1.25x (61% fewer pixels than 2x) to hold 60 FPS on low-end phones
    low: { rimGrow: 0, veilAlpha: 0, glassPlayerOnly: true, glowMinPx: 16, decimatePx: 0.45, vignette: false }
  };
  window.MineserpentFidelity = FIDELITY;   // bench-pass reads the same table
  // the shipped table, copied before anything moves it: a level writes every knob
  // back from here, so nothing outside its own list can leak across a switch
  var LOOK0 = {};
  for (var k0 in R.LOOK) LOOK0[k0] = R.LOOK[k0];
  window.MineserpentLook0 = LOOK0;         // bench-pass pins this as its baseline

  var gfxLevel = 'high';
  function setFidelity(level, savePref) {
    if (!FIDELITY[level]) level = 'high';
    gfxLevel = level;
    var off = FIDELITY[level];
    for (var k1 in LOOK0) R.LOOK[k1] = (k1 in off) ? off[k1] : LOOK0[k1];
    R.refreshPaints();
    // High keeps full 2x HiDPI; Medium caps at 1.5x; Low caps at 1.25x (with
    // smooth scaling — far sharper than the reverted 1x nearest-neighbor test
    // while cutting 61% of fragment fill-rate vs 2x on low-end mobile GPUs)
    var wantDpr = level === 'high' ? 2 : (level === 'medium' ? 1.5 : 1.25);
    if (R.maxDpr !== wantDpr) {
      R.maxDpr = wantDpr;
      if (R.canvas) R.resize();
    } else if (!R.LOOK.vignette && R.vignetteBitmap) {
      R.vignetteBitmap = null;
    }
    dom.fidelity.value = level;
    dom.gfx.textContent = 'Graphics: ' + level;
    paintToggle(dom.pGfx, true, level.charAt(0).toUpperCase() + level.slice(1));
    paintSegs();
    if (savePref) {
      try { localStorage.setItem('mineserpent.fidelity', level); } catch (e) { }
    }
  }
  function cycleFidelity() {
    setFidelity(gfxLevel === 'high' ? 'medium' : gfxLevel === 'medium' ? 'low' : 'high', true);
  }
  function defaultFidelity() {
    try {
      var saved = localStorage.getItem('mineserpent.fidelity');
      if (saved && FIDELITY[saved]) return saved;
    } catch (e) { }
    if (mobileViewport) return 'low';
    return dom.fidelity.value;
  }
  setFidelity(defaultFidelity(), false);
  dom.fidelity.addEventListener('change', function () { setFidelity(dom.fidelity.value, true); });
  dom.gfx.addEventListener('click', cycleFidelity);
  dom.pGfx.addEventListener('click', cycleFidelity);
  dom.pSound.addEventListener('click', toggleMute);

  // ------------------------------------------------------------- skin picker
  function buildSkins() {
    S.SKINS.forEach(function (sk, i) {
      var b = document.createElement('button');
      b.className = 'skin';
      b.type = 'button';
      b.title = sk.name;
      b.setAttribute('aria-label', sk.name);
      // banded like the body it paints, with a glossy highlight
      b.style.background = 'radial-gradient(circle at 34% 28%, rgba(255,255,255,0.38), rgba(255,255,255,0) 46%),' +
        'repeating-linear-gradient(135deg,' + sk.a + ' 0 8px,' + sk.b + ' 8px 16px)';
      b.addEventListener('click', function () {
        selectedSkin = i;
        var all = dom.skins.querySelectorAll('.skin');
        for (var k = 0; k < all.length; k++) all[k].classList.remove('sel');
        b.classList.add('sel');
        dom.skinName.textContent = sk.name;
      });
      dom.skins.appendChild(b);
      if (i === 0) { b.classList.add('sel'); dom.skinName.textContent = sk.name; }
    });
  }

  // ------------------------------------------------------------- kill feed
  function pushFeed(html, strong) {
    var row = document.createElement('div');
    row.className = 'feed-row' + (strong ? ' strong' : '');
    row.innerHTML = html;
    dom.feed.appendChild(row);
    feedTimers.push({ node: row, t: 5 });
    while (dom.feed.children.length > 5) dom.feed.removeChild(dom.feed.firstChild);
  }
  function tickFeed(dt) {
    for (var i = feedTimers.length - 1; i >= 0; i--) {
      feedTimers[i].t -= dt;
      if (feedTimers[i].t < 1.2) feedTimers[i].node.style.opacity = (feedTimers[i].t / 1.2).toFixed(2);
      if (feedTimers[i].t <= 0) {
        if (feedTimers[i].node.parentNode) feedTimers[i].node.parentNode.removeChild(feedTimers[i].node);
        feedTimers.splice(i, 1);
      }
    }
  }
  function drainEvents() {
    for (var i = 0; i < world.events.length; i++) {
      var e = world.events[i];
      if (e.type === 'sweeper') {
        pushFeed('<b class="me">You</b> cleared the whole minefield <b class="me">+60</b>', true);
        if (me && !me.dead) {
          me.mass += 60;
          me.score += 60;   // keep the length stat on the real body
          sfx.kill();
        }
        continue;
      }
      var involved = e.playerKill || e.playerVictim;
      var big = false;
      if (e.killerId) {
        for (var k = 0; k < world.snakes.length; k++) {
          if (world.snakes[k].id === e.killerId && world.snakes[k].mass > 260) big = true;
        }
      }
      if (!involved && !big) continue;
      if (e.playerVictim) {
        if (e.cause === 'mine') {
          pushFeed('<b class="me">You</b> dug a mine', true);
          pendingDeathCause = 'mine';
        } else {
          pushFeed('<b class="me">You</b> were eaten by <b>' + (e.killer ? e.killer : 'the wall') + '</b>', true);
          pendingDeathKiller = e.killer;
          pendingKillerId = e.killerId;
        }
      } else if (e.playerKill) {
        pushFeed('<b class="me">You</b> ate <b>' + e.victim + '</b>', true);
      } else {
        pushFeed('<b>' + e.killer + '</b> ate ' + e.victim);
      }
    }
    world.events.length = 0;
  }

  // ------------------------------------------------------------- hud
  var hudTick = 0;
  var hudLast = {
    topLbl: '', topYou: null, topFill: '', topLen: '',
    length: '', kills: '', rank: '', boost: '', canBoost: null,
    swept: '', mines: ''
  };
  // Reused DOM rows for #board so 5 Hz leaderboard updates never call innerHTML
  // or allocate/destroy DOM subtrees during gameplay.
  var boardPool = [];
  function syncBoardRows(entries) {
    var n = entries.length;
    while (boardPool.length < n) {
      var row = document.createElement('div');
      row.className = 'row';
      var rk = document.createElement('span'); rk.className = 'rk';
      var nm = document.createElement('span'); nm.className = 'nm';
      var len = document.createElement('span'); len.className = 'len';
      row.appendChild(rk); row.appendChild(nm); row.appendChild(len);
      dom.board.appendChild(row);
      boardPool.push({ row: row, rk: rk, nm: nm, len: len, lastRk: '', lastNm: '', lastLen: '', lastYou: false, attached: true });
    }
    for (var i = 0; i < boardPool.length; i++) {
      var slot = boardPool[i];
      if (i < n) {
        var e = entries[i];
        if (!slot.attached) { dom.board.appendChild(slot.row); slot.attached = true; }
        if (slot.lastYou !== e.you) { slot.lastYou = e.you; slot.row.className = e.you ? 'row you' : 'row'; }
        var rks = String(e.rk);
        if (slot.lastRk !== rks) { slot.lastRk = rks; slot.rk.textContent = rks; }
        if (slot.lastNm !== e.nm) { slot.lastNm = e.nm; slot.nm.textContent = e.nm; }
        var lens = String(e.len);
        if (slot.lastLen !== lens) { slot.lastLen = lens; slot.len.textContent = lens; }
      } else if (slot.attached) {
        dom.board.removeChild(slot.row);
        slot.attached = false;
      }
    }
  }
  var _boardEntries = [];
  function updateHud() {
    hudTick++;
    var phase = hudTick % 12;
    // Stagger minimap (phase 6) away from DOM text/board updates (phase 0) so
    // the 5 Hz HUD budget never stacks into a single-frame stutter spike.
    if (phase === 6) {
      R.drawMinimap(world, dom.minimap, me);
      return;
    }
    if (phase !== 0) return;
    var mobile = mobileViewport;
    // the two layouts write different nodes: crossing the breakpoint (a phone
    // rotating, a window resized) forgets the cache so the new one paints in full
    if (hudLast.mode !== mobile) hudLast = { mode: mobile };
    var board = world.leaderboard(mobile ? 2 : 10);
    var myRank = (me && !me.dead) ? world.rank(me) : 0;
    var topMass = board.length ? board[0].mass : 1;
    var topRatio = Math.min(1, me && !me.dead ? me.mass / topMass : 0);
    var topFillStr = 'scaleX(' + topRatio.toFixed(3) + ')';

    if (mobile) {
      // the status card names whoever is #1 — or, when that is you, who is
      // chasing you at #2
      var lblStr, lenVal, you = false, lead = false;
      if (board.length > 1 && board[0].player) {
        lblStr = '#2 ' + board[1].name; lenVal = board[1].mass; lead = true;
      } else if (board.length) {
        lblStr = '#1 ' + board[0].name; lenVal = board[0].mass; you = !!board[0].player; lead = you;
      } else {
        lblStr = '#1'; lenVal = 0;
      }
      if (lblStr !== hudLast.topLbl) { hudLast.topLbl = lblStr; dom.mLeaderName.textContent = lblStr; }
      var cls = 'tb-leader' + (you ? ' you' : '') + (lead ? ' lead' : '');
      if (cls !== hudLast.topYou) { hudLast.topYou = cls; dom.mLeader.className = cls; }
      var lenTop = String(Math.round(lenVal));
      if (lenTop !== hudLast.topLen) { hudLast.topLen = lenTop; dom.mLeaderLen.textContent = lenTop; }
      if (topFillStr !== hudLast.topFill) { hudLast.topFill = topFillStr; dom.mLeaderFill.style.transform = topFillStr; }
    } else {
      var entries = _boardEntries;
      var en = 0;
      for (var i = 0; i < board.length; i++) {
        var b = board[i];
        var o = entries[en] || (entries[en] = { rk: 0, nm: '', len: 0, you: false });
        o.rk = i + 1; o.nm = b.name; o.len = b.mass; o.you = !!b.player;
        en++;
      }
      if (myRank > 10) {
        var o3 = entries[en] || (entries[en] = { rk: 0, nm: '', len: 0, you: false });
        o3.rk = myRank; o3.nm = me.name; o3.len = Math.round(me.score); o3.you = true;
        en++;
      }
      entries.length = en;
      syncBoardRows(entries);
      if (hudLast.topLbl !== 'Best:') { hudLast.topLbl = 'Best:'; dom.topLbl.textContent = 'Best:'; dom.topHint.classList.remove('you'); }
      if (topFillStr !== hudLast.topFill) { hudLast.topFill = topFillStr; dom.topfill.style.transform = topFillStr; }
      var topLenStr = String(Math.round(topMass));
      if (topLenStr !== hudLast.topLen) { hudLast.topLen = topLenStr; dom.toplen.textContent = topLenStr; }
    }

    if (!me) return;
    var lenStr = String(Math.round(me.score));
    var killsStr = String(me.kills);
    var rankStr = String(myRank || world.rank(me));
    var sw = world.sweeper;
    var minesStr = String(Math.max(0, sw.minesTotal - sw.flags));
    var canBoost = me.mass > CFG.snake.boostMinMass;
    var fuel = Math.max(0, Math.min(1, (me.mass - CFG.snake.boostMinMass) / (CFG.snake.boostMinMass * 2)));

    if (mobile) {
      if (lenStr !== hudLast.length) { hudLast.length = lenStr; dom.mLength.textContent = lenStr; }
      if (killsStr !== hudLast.kills) { hudLast.kills = killsStr; dom.mKills.textContent = killsStr; }
      if (rankStr !== hudLast.rank) { hudLast.rank = rankStr; dom.mRank.textContent = '#' + rankStr; }
      var alive = 0;
      for (var a = 0; a < world.snakes.length; a++) if (!world.snakes[a].dead) alive++;
      var ofStr = '/' + alive;
      if (ofStr !== hudLast.of) { hudLast.of = ofStr; dom.mOf.textContent = ofStr; }
      if (minesStr !== hudLast.mines) { hudLast.mines = minesStr; dom.mMines.textContent = minesStr; }
      var pct = sw.safeTotal ? 100 * sw.revealed / sw.safeTotal : 0;
      var sweptStr = (pct > 0 && pct < 10 ? pct.toFixed(1) : String(Math.floor(pct))) + '%';
      if (sweptStr !== hudLast.swept) { hudLast.swept = sweptStr; dom.mSwept.textContent = sweptStr; }
      // the ring around Boost is the fuel gauge
      var fuelStr = fuel.toFixed(2);
      if (fuelStr !== hudLast.boost) { hudLast.boost = fuelStr; dom.boostBtn.style.setProperty('--fuel', fuelStr); }
      if (canBoost !== hudLast.canBoost) { hudLast.canBoost = canBoost; dom.boostBtn.classList.toggle('dry', !canBoost); }
    } else {
      if (lenStr !== hudLast.length) { hudLast.length = lenStr; dom.length.textContent = lenStr; }
      if (killsStr !== hudLast.kills) { hudLast.kills = killsStr; dom.kills.textContent = killsStr; }
      if (rankStr !== hudLast.rank) { hudLast.rank = rankStr; dom.rank.textContent = rankStr; }
      var boostStr = 'scaleX(' + Math.max(0.03, fuel).toFixed(2) + ')';
      if (boostStr !== hudLast.boost) { hudLast.boost = boostStr; dom.boost.style.transform = boostStr; }
      if (canBoost !== hudLast.canBoost) { hudLast.canBoost = canBoost; dom.boostWrap.classList.toggle('ready', canBoost); }
      var sweptD = sw.revealed + '/' + sw.safeTotal;
      if (sweptD !== hudLast.swept) { hudLast.swept = sweptD; dom.swept.textContent = sweptD; }
      if (minesStr !== hudLast.mines) { hudLast.mines = minesStr; dom.mines.textContent = minesStr; }
    }
  }

  // ------------------------------------------------------------- dev tuning panel
  // Playground sliders for every MineserpentRender.LOOK knob. The seven that shade
  // or shape the snakes are listed first because they are the ones whose value
  // changes the work a frame does: the body cost tracks painted area, so rimGrow 0
  // drops the halo stroke (37% of the body-stroke cost at the shipped 5 px),
  // glass false paints one solid tube (no dash, no translucent pass) and
  // veilAlpha 0 retires the mark veil pass over the snakes (10% of a worst frame).
  // A live draw ms readout shows the cost of whatever look is dialled in, and
  // Export writes the LOOK block (clipboard, and shown for selecting) plus a URL
  // that replays it. DEV ONLY — delete buildTune/toggleTune, the 'k' keydown
  // line, the tuneOn lines in frame() and the .tune CSS block when shipping.
  var tunePanel = null;
  var tuneCostLine = null;
  var tuneOn = false;
  var tuneSum = 0, tuneN = 0, tuneMax = 0, tuneAt = 0;
  var SHIPLOOK = null;

  function buildTune() {
    var LK = window.MineserpentRender.LOOK;
    SHIPLOOK = {};
    for (var k0 in LOOK0) SHIPLOOK[k0] = LOOK0[k0];

    var p = document.createElement('div');
    p.className = 'tune tune-off';   // hidden until K shows it: a bench or a QA run
    var head = document.createElement('div');
    head.className = 'thead';
    head.textContent = 'Look knobs \u2014 dev only (K shows / hides)';
    p.appendChild(head);

    // the cost line first: sliders below it never shift it, so it stays legible
    var cost = document.createElement('div');
    cost.className = 'tcost';
    cost.textContent = 'draw \u2014 ms/frame';
    p.appendChild(cost);
    tuneCostLine = cost;

    // 0/1 knobs are shown off/on; step 0.5 suits the halo width
    var ranges = {
      stripeAlpha: [0, 1], bandMul: [0.5, 3], rimAlpha: [0, 1],
      rimGrow: [0, 12, 0.5], glass: [0, 1, 1], rimPlayerOnly: [0, 1, 1],
      glassPlayerOnly: [0, 1, 1], veilAlpha: [0, 0.8], veilPlayerOnly: [0, 1, 1], headDisc: [0, 1, 1],
      washRevealed: [0, 0.3], washFlag: [0, 0.3], washMine: [0, 0.5],
      cursorAlpha: [0, 1], numScale: [0.15, 0.8],
      spokes: [0, 8, 1], numMinPx: [0, 40, 2],
      glowMul: [0, 3, 0.1], glowMinPx: [0, 24, 2],
      decimatePx: [0, 1, 0.05], vignette: [0, 1, 1]
    };
    // only these four go through buildPaints, so only they need the strings re-derived
    var paints = { washRevealed: 1, washFlag: 1, washMine: 1, cursorAlpha: 1 };

    function tuneRow(k, range) {
      var row = document.createElement('div');
      row.className = 'trow';
      var lbl = document.createElement('span');
      lbl.className = 'tlbl';
      lbl.textContent = k;
      var val = document.createElement('span');
      val.className = 'tval';
      var sl = document.createElement('input');
      sl.type = 'range';
      sl.min = String(range[0]);
      sl.max = String(range[1]);
      sl.step = String(range[2] || 0.01);
      // a range input cannot hold "false": an invalid value snaps to its default,
      // which for 0..1 is the midpoint 0.5 — that would show a boolean knob as on
      // and leave it stuck there. Booleans start as 0/1 numbers
      sl.value = String(typeof LK[k] === 'boolean' ? (LK[k] ? 1 : 0) : LK[k]);
      var fmt = function (v) {
        // any knob shipped as a boolean is shown off/on rather than 0/1
        if (SHIPLOOK[k] === true || SHIPLOOK[k] === false) return parseFloat(v) >= 0.5 ? 'on' : 'off';
        return v;
      };
      val.textContent = fmt(sl.value);
      var apply = function () {
        var v = parseFloat(sl.value);
        if (v !== v) return;
        // back to a boolean when the shipped knob is one, so the painter's tests
        // (LK.glass, LK.rimPlayerOnly) keep seeing true/false
        LK[k] = (typeof SHIPLOOK[k] === 'boolean') ? v >= 0.5 : v;
        val.textContent = fmt(sl.value);
        if (k in paints) window.MineserpentRender.refreshPaints();
      };
      sl.addEventListener('input', apply);
      sl.addEventListener('change', apply);
      row.appendChild(lbl);
      row.appendChild(sl);
      row.appendChild(val);
      return row;
    }
    for (var k1 in ranges) {
      if (k1 in LK) p.appendChild(tuneRow(k1, ranges[k1]));
    }

    var msg = document.createElement('div');
    msg.className = 'tmsg';
    msg.textContent = 'Export copies the LOOK block (paste it back as typed) and a URL replaying it';
    p.appendChild(msg);
    var out = document.createElement('div');
    out.className = 'tout';
    p.appendChild(out);
    var exp = document.createElement('button');
    exp.className = 'texp';
    exp.textContent = 'Export look';
    exp.addEventListener('click', function () {
      var lines = [];
      var parts = [];
      for (var k2 in LK) {
        var v = LK[k2];
        if (typeof SHIPLOOK[k2] === 'boolean') v = !(v === 0 || v === false);
        else if (typeof v === 'number') v = Math.round(v * 1000) / 1000;
        var moved = SHIPLOOK[k2] !== LK[k2];
        // the comment marks what a dialled look changed, so pasting it back into
        // the LOOK table is reviewable at a glance
        lines.push('      ' + k2 + ': ' + v + ',' + (moved ? '  // was ' + SHIPLOOK[k2] : ''));
        parts.push(k2 + '=' + v);
      }
      var url = location.href.split('?')[0] + '?' + parts.join('&');
      out.textContent = lines.join('\n') + '\n\n' + url;
      // headless Chrome and non-secure contexts have no clipboard: the block is
      // shown in the panel either way, so a rejected write is not an error
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(out.textContent).catch(function () { });
      }
    });
    p.appendChild(exp);
    document.body.appendChild(p);
    tunePanel = p;
  }

  function toggleTune() {
    if (!tunePanel) buildTune();
    tuneOn = !tuneOn;
    if (tuneOn) tunePanel.classList.remove('tune-off');
    else tunePanel.classList.add('tune-off');
  }

  function showDeath(killerName, cause) {
    state = 'dead';
    if (window.MineserpentMusic) window.MineserpentMusic.duck(true);
    dom.hud.classList.add('hidden');
    dom.dead.classList.remove('hidden');
    // the camera line only earns its place when something actually got you
    el('dead-spec').classList.add('hidden');
    if (cause === 'mine') {
      dom.deadTitle.textContent = 'You dug a mine';
      dom.deadBy.textContent = 'The minefield hides under the grid — mines only go off when you dig on them.';
    } else if (killerName) {
      dom.deadTitle.textContent = 'Eaten by ' + killerName;
      dom.deadBy.textContent = '';
      el('spec').textContent = killerName;
      el('dead-spec').classList.remove('hidden');
    } else {
      dom.deadTitle.textContent = 'You hit the wall';
      dom.deadBy.textContent = 'The red ring is not a fence.';
    }
    dom.deadLength.textContent = Math.round(me.score);
    dom.deadKills.textContent = me.kills;
    dom.deadRank.textContent = world.rank(me);
    dom.deadTime.textContent = Math.max(0, Math.round(world.time - started)) + 's';
    var swd = world.sweeper;
    dom.deadSwept.textContent = swd.revealed + '/' + swd.safeTotal + (swd.won ? ' cleared' : '');
  }

  // ------------------------------------------------------------- loop
  var STEP = 1 / 60;
  var acc = 0;
  var last = performance.now();
  var fps = 60;
  var camView = { x: 0, y: 0, zoom: 1, shakeX: 0, shakeY: 0, lerp: 1 };

  function frame(now) {
    var dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    if (dt > 0) fps = fps * 0.92 + (1 / dt) * 0.08;
    acc += dt;

    var lerp = 1;
    if (state === 'paused') acc = 0;   // a paused board stands still; no backlog on resume
    if (world && state !== 'menu' && state !== 'paused') {
      var maxSteps = mobileViewport ? 2 : 4;
      var steps = 0;
      while (acc >= STEP && steps < maxSteps) { world.step(STEP); acc -= STEP; steps++; }
      if (acc > STEP) acc = STEP;   // cap the backlog at one step, so lerp stays in [0,1]
      lerp = acc / STEP;            // the painter interpolates between the last two steps
      drainEvents();
      tickFeed(dt);
      updateHud();
    }

    // ---- player control
    if (world && state === 'playing' && me && !me.dead) {
      var z = cam.zoom;
      var wx = cam.x + (input.mx - R.w / 2) / z;
      var wy = cam.y + (input.my - R.h / 2) / z;
      var dx = wx - me.x(), dy = wy - me.y();
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) me.aim = Math.atan2(dy, dx);

      // arrow keys steer too, for people without a mouse
      if (input.keys['ArrowLeft'] || input.keys['a']) me.aim = me.angle - 1.4;
      if (input.keys['ArrowRight'] || input.keys['d']) me.aim = me.angle + 1.4;

      var boosting = (input.boost || input.keyBoost || input.midBoost) && me.mass > CFG.snake.boostMinMass;
      me.boost = boosting;
      sfx.boost(boosting);
      if (boosting) sfx.eat();           // the hum is the "eating your own length" sound
    } else if (sfx.ctx) {
      sfx.boost(false);
    }

    // the pointer target only exists during a run
    if (world && !(state === 'playing' && me && !me.dead)) world.hover = null;

    // ---- camera (follows the interpolated head, not the raw step position,
    // so the screen motion matches what the painter draws)
    var focus = (state === 'playing' && me && !me.dead) ? me : (ghost && !ghost.dead ? ghost : me);
    if (focus) {
      cam.zoom += (targetZoom() - cam.zoom) * Math.min(1, dt * 3.2);
      var lead = 0.16;
      var fp = focus.pts[0];
      var fx = fp.px + (fp.x - fp.px) * lerp;
      var fy = fp.py + (fp.y - fp.py) * lerp;
      var tx = fx + Math.cos(focus.angle) * focus.r * lead * 4;
      var ty = fy + Math.sin(focus.angle) * focus.r * lead * 4;
      cam.x += (tx - cam.x) * Math.min(1, dt * 6.5);
      cam.y += (ty - cam.y) * Math.min(1, dt * 6.5);
    }
    shake *= Math.pow(0.0015, dt);
    flash *= Math.pow(0.02, dt);
    // only touch the DOM when the opacity actually changed — writing a style
    // per frame is a layout/reflow hook the flash doesn't need
    var flashCss = flash.toFixed(3);
    if (flashCss !== lastFlash) {
      lastFlash = flashCss;
      dom.flash.style.opacity = flashCss;
    }

    // ---- death check (events are drained above, so use what drainEvents captured)
    if (state === 'playing' && me && me.dead) {
      ghost = null;
      if (pendingKillerId) {
        for (var j = 0; j < world.snakes.length; j++) {
          if (world.snakes[j].id === pendingKillerId) ghost = world.snakes[j];
        }
      }
      shake = 14;
      flash = 0.9;
      sfx.death();
      buzz([60, 40, 120]);
      showDeath(pendingDeathKiller, pendingDeathCause);
      pendingDeathKiller = null;
      pendingKillerId = null;
      pendingDeathCause = null;
      sfx.boost(false);
    }

    // ---- kill chime
    if (me && me.kills > lastKills) { sfx.kill(); }
    lastKills = me ? me.kills : 0;

    if (world) {
      camView.x = cam.x;
      camView.y = cam.y;
      camView.zoom = cam.zoom;
      camView.shakeX = shake > 0.01 ? (Math.random() - 0.5) * shake : 0;
      camView.shakeY = shake > 0.01 ? (Math.random() - 0.5) * shake : 0;
      camView.lerp = lerp;
      // only the lab pays the clock: with the panel hidden the call stays bare,
      // so the shipped loop spends nothing on the readout
      if (tuneOn) {
        var t0 = performance.now();
        R.draw(world, camView);
        var ms = performance.now() - t0;
        tuneSum += ms;
        tuneN++;
        if (ms > tuneMax) tuneMax = ms;
        if (now - tuneAt > 250) {
          tuneAt = now;
          if (tuneCostLine) {
            tuneCostLine.textContent = 'draw ' + (tuneSum / Math.max(1, tuneN)).toFixed(2) +
              ' ms/frame  max ' + tuneMax.toFixed(2) + '  ' + fps.toFixed(0) + ' fps';
          }
          tuneSum = 0; tuneN = 0; tuneMax = 0;
        }
      } else {
        R.draw(world, camView);
      }
    }

    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------- boot
  buildSkins();
  dom.name.value = NAMES[Math.floor(Math.random() * NAMES.length)];

  var M = window.MineserpentMusic;
  function paintMusicButtons() {
    var on = M.isEnabled();
    dom.music.textContent = 'Music: ' + (on ? 'on' : 'off');
    dom.music.classList.toggle('off', !on);
    dom.menuMusic.checked = on;
    paintToggle(dom.pMusic, on, on ? 'On' : 'Off');
  }
  M.loadPreference();
  paintMusicButtons();
  dom.menuMusic.addEventListener('change', function () {
    M.setEnabled(dom.menuMusic.checked);
    paintMusicButtons();
    if (dom.menuMusic.checked) M.start();
  });
  dom.music.addEventListener('click', toggleMusic);
  dom.pMusic.addEventListener('click', toggleMusic);
  function toggleMusic() {
    M.setEnabled(!M.isEnabled());
    paintMusicButtons();
    if (M.isEnabled()) M.start();
  }
  dom.deadMenu.addEventListener('click', toMenu);
  paintSegs();
  // the controls list is worth showing up front where there is room for it
  if (!mobileViewport && window.innerHeight >= 860) dom.howto.open = true;

  dom.play.addEventListener('click', function () { sfx.start(); newRun(); });
  dom.again.addEventListener('click', function () {
    // clear the corpse list so respawn is cheap
    if (world) world.snakes = world.snakes.filter(function (s) { return !s.dead; });
    newRun();
  });
  dom.mute.addEventListener('click', toggleMute);
  el('quit').addEventListener('click', toMenu);
  dom.difficulty.addEventListener('change', function () {
    if (world) {
      world.diff = dom.difficulty.value;
      world.diffCfg = S.DIFFICULTY[world.diff];
    }
  });
  R.init(canvas);
  requestAnimationFrame(frame);

  // dev/QA hook: index.html?autostart=1&secs=6 jumps straight into a run
  var qs = new URLSearchParams(location.search);

  // look knobs straight from the URL, so an exported URL replays a dialled look:
  // index.html?stripeAlpha=0.4&veilAlpha=0.3&headDisc=0
  var LKU = window.MineserpentRender.LOOK;
  for (var kL in LKU) {
    var vL = qs.get(kL);
    if (vL === null) continue;
    if (typeof LKU[kL] === 'boolean') LKU[kL] = vL === '1' || vL === 'true';
    else {
      var nL = parseFloat(vL);
      if (nL === nL) LKU[kL] = nL;
    }
  }
  // the whole ladder in one knob: index.html?fidelity=low. This comes after the
  // per-knob overrides, so a replay URL can pin a level over dialled knobs
  if (qs.get('fidelity')) setFidelity(qs.get('fidelity'));

  if (qs.get('autostart') === '1') {
    dom.difficulty.value = qs.get('difficulty') || 'classic';
    newRun();
    var ms = (parseInt(qs.get('secs') || '0', 10)) * 1000;
    if (ms > 0) setTimeout(function () {
      // park the camera on the biggest snake so screenshots show a full arena
      var board = world.leaderboard(1);
      if (board.length) {
        for (var i = 0; i < world.snakes.length; i++) {
          if (world.snakes[i].id === board[0].id) { cam.x = world.snakes[i].x(); cam.y = world.snakes[i].y(); }
        }
      }
    }, ms);
  }

  // test/QA handle: lets a headless browser drive and inspect a live game
  window.MineserpentGame = {    world: function () { return world; },
    me: function () { return me; },
    state: function () { return state; },
    fps: function () { return fps; },
    cam: function () { return { x: cam.x, y: cam.y, zoom: cam.zoom }; },
    kill: function () { if (world && me && !me.dead) world.killSnake(me, world.leaderboard(1)[0]); },
    setMouse: function (x, y) { input.mx = x; input.my = y; },
    setBoost: function (on) { input.boost = on; },
    dig: function (x, y) {
      if (world && me && !me.dead) return world.digCell(me, x === undefined ? me.x() : x, y === undefined ? me.y() : y);
    },
    flag: function (x, y) {
      if (world && me && !me.dead) return world.flagCell(me, x === undefined ? me.x() : x, y === undefined ? me.y() : y);
    }
  };
})();
