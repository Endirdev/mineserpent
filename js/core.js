/* Mineserpent — core simulation.
 * Pure logic: no DOM, no canvas. Runs in the browser and in Node (see test/smoke.mjs).
 * Exposes a single global: Mineserpent
 */
(function (global) {
  'use strict';

  // ---------------------------------------------------------------- tuning
  var CFG = {
    world: { radius: 2600 },
    cell: 120,           // grid step: drawGrid lines and the minesweeper board share it

    food: {
      target: 1500,        // pellets kept on the field at all times
      minR: 3.2, maxR: 7.0,
      minValue: 0.8, maxValue: 2.6
    },

    snake: {
      baseMass: 12,        // mass when spawned
      startMass: 12,
      segSpacing: 6.5,     // distance between body points
      segBase: 12,         // body points at mass 0
      segPerMass: 0.9,     // body points per point of mass
      growEase: 90,        // body points the tail may gain per second — length eases in
      maxSegs: 900,        // hard cap for performance
      speed: 118,          // px/s at mass 20
      boostMul: 2.05,
      boostMinMass: 20,    // need this much mass to boost
      boostDrain: 4.0,     // mass burned per second while boosting
      graceTime: 1.2       // seconds of spawn invulnerability
    },

    bot: {
      count: 35,
      scanR: 430,          // how far a bot looks for enemies
      probeLen: 320,       // how far a bot projects its heading
      maxThreats: 34,      // enemy segments considered per steering decision
      foodScanR: 300,      // how far a bot hunts pellets
      headings: 17         // candidate headings per steering decision
    }
  };

  var DIFFICULTY = {
    chill:   { label: 'Chill',   bots: 26, lookMul: 0.75, turnMul: 0.90, boostAggro: 0.35, massMul: 0.85, mines: 0.09 },
    classic: { label: 'Classic', bots: 35, lookMul: 1.00, turnMul: 1.00, boostAggro: 0.60, massMul: 1.00, mines: 0.12 },
    ruthless:{ label: 'Ruthless',bots: 44, lookMul: 1.30, turnMul: 1.18, boostAggro: 0.85, massMul: 1.20, mines: 0.15 }
  };

  var SKINS = [
    { name: 'Ember',   a: '#ff5d5d', b: '#ffd166' },
    { name: 'Tide',    a: '#3ec6ff', b: '#eafcff' },
    { name: 'Venom',   a: '#7bff6b', b: '#0f8f4e' },
    { name: 'Amethyst',a: '#c47bff', b: '#ff7bd3' },
    { name: 'Solar',   a: '#ffb020', b: '#fff3b0' },
    { name: 'Void',    a: '#6c7bff', b: '#2a2f6b' },
    { name: 'Rose',    a: '#ff6bb5', b: '#ffd9ef' },
    { name: 'Frost',   a: '#9fe8ff', b: '#4a7ea8' },
    { name: 'Toxic',   a: '#c8ff3e', b: '#3f7a00' },
    { name: 'Copper',  a: '#ff8a4c', b: '#7a3300' }
  ];

  var BOT_NAMES = ['Slinky', 'Noodle', 'Mamba', 'Anaconda', 'Kobra', 'Coil', 'Twisty', 'Zigzag',
    'Rattlesnake', 'Hydra', 'Boop', 'Wiggles', 'Pythona', 'Slurp', 'Biscuit', 'Viperine',
    'Loopdeloop', 'Spaghetti', 'Garden', 'Cobra Kai', 'Wormwood', 'Longboi', 'Zigzag', 'Nagini',
    'Sidewinder', 'Bungee', 'Loopy', 'Slinky Malinky', 'Twister', 'Wormhole', 'Escula', 'Fang'];

  function botName() {
    var base = BOT_NAMES[randInt(0, BOT_NAMES.length - 1)];
    return base + ' ' + randInt(1, 99);
  }

  // ---------------------------------------------------------------- utils
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function randInt(a, b) { return Math.floor(rand(a, b + 1)); }
  function normAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  // Uniform spatial hash over the arena. Flat-array backed: a cell is addressed
  // by index instead of a Map key, and clear() empties only the buckets that
  // have been touched since the last clear — the rebuild-every-frame pattern
  // used to spend half the frame in Map bookkeeping.
  function Grid(cell, radius) {
    this.cell = cell;
    this.span = Math.ceil(2 * radius / cell) + 2;   // cells per axis, with padding
    this.half = this.span >> 1;
    this.bias = this.half * cell;                   // shifts world coords positive
    this.inv = 1 / cell;                            // one division, used as a multiply
    this.cells = new Array(this.span * this.span);  // buckets allocated lazily
    this.live = [];                                 // every bucket ever created
  }
  Grid.prototype.clear = function () {
    var live = this.live;
    for (var i = 0; i < live.length; i++) live[i].length = 0;
  };
  // Truncated offsets, not floor: insert and each use the identical formula, so
  // a cell-edge epsilon lands in the same bucket for both, and the clamps make
  // any negative or out-of-range result land on the edge bucket they would have.
  Grid.prototype.index = function (x, y) {
    var span = this.span, inv = this.inv, bias = this.bias;
    var ix = ((x + bias) * inv) | 0;
    var iy = ((y + bias) * inv) | 0;
    if (ix < 0) ix = 0; else if (ix >= span) ix = span - 1;
    if (iy < 0) iy = 0; else if (iy >= span) iy = span - 1;
    return iy * span + ix;
  };
  Grid.prototype.insert = function (x, y, item) {
    var i = this.index(x, y);
    var bucket = this.cells[i];
    if (bucket) bucket.push(item);
    else { bucket = [item]; this.cells[i] = bucket; this.live.push(bucket); }
    return item;
  };
  // Visit every item in cells overlapping a square around (x,y) without copying
  // buckets into an array first. Hot paths filter aggressively, so materializing
  // the full result was pure overhead.
  Grid.prototype.each = function (x, y, r, fn) {
    var inv = this.inv, bias = this.bias, span = this.span, cells = this.cells;
    var x0 = ((x - r + bias) * inv) | 0, x1 = ((x + r + bias) * inv) | 0;
    var y0 = ((y - r + bias) * inv) | 0, y1 = ((y + r + bias) * inv) | 0;
    if (x0 < 0) x0 = 0; if (x1 >= span) x1 = span - 1;
    if (y0 < 0) y0 = 0; if (y1 >= span) y1 = span - 1;
    for (var iy = y0; iy <= y1; iy++) {
      var row = iy * span;
      for (var ix = x0; ix <= x1; ix++) {
        var bucket = cells[row + ix];
        if (!bucket) continue;
        for (var i = 0; i < bucket.length; i++) fn(bucket[i]);
      }
    }
  };
  // Collect items in cells overlapping a square around (x,y). Returns a reused array.
  var _scratch = [];
  Grid.prototype.query = function (x, y, r) {
    _scratch.length = 0;
    this.each(x, y, r, function (it) { _scratch.push(it); });
    return _scratch;
  };

  // ---------------------------------------------------------------- snake
  // Continuous body plan: segsFor is the exact segment count a mass implies, and its
  // fraction is how far the tail tip reaches past the last joint. Length therefore
  // grows at the mass's own rate, instead of popping whole segments onto the tail.
  function segsFor(mass) {
    return Math.min(CFG.snake.maxSegs, CFG.snake.segBase + mass * CFG.snake.segPerMass);
  }
  function massToSegs(mass) {
    return Math.round(segsFor(mass));
  }
  function massToRadius(mass) {
    return 6 + Math.pow(mass, 0.34) * 1.9;
  }
  function massToSpeed(mass) {
    return clamp(CFG.snake.speed * Math.pow(20 / mass, 0.06), 96, CFG.snake.speed);
  }
  function massToTurn(mass, turnMul) {
    return clamp(3.7 * Math.pow(18 / mass, 0.22) * turnMul, 0.85, 4.6);
  }

  var nextId = 1;

  function Snake(opts) {
    var x = opts.x, y = opts.y;
    this.id = nextId++;
    this.name = opts.name || 'Snake';
    this.skin = opts.skin || SKINS[0];
    this.bot = opts.bot !== false;
    this.player = !!opts.player;

    this.angle = opts.angle !== undefined ? opts.angle : rand(-Math.PI, Math.PI);
    this.aim = this.angle;
    this.boost = false;
    this.mass = opts.mass || CFG.snake.startMass;
    this.score = this.mass;      // current length — rises with food, falls when boosting burns it
    this.r = massToRadius(this.mass);
    this.speed = massToSpeed(this.mass);
    this.kills = 0;
    this.eaten = 0;
    this.digsMade = 0;     // dig counter: the first dig of a run never hits a mine
    this.dead = false;
    this.grace = CFG.snake.graceTime;
    this.boostUntil = 0;
    this.boostCoolUntil = 0;
    // stagger the first steering decision: every snake was born with think 0, so
    // a fresh board (and every respawn wave) made all ~44 bots decide on the same
    // step. Spread by id — no PRNG spent, so seeded benches keep their stream
    this.think = (this.id % 6) * 0.0167;
    this.personality = rand(0, 1);   // 0 = skittish, 1 = aggressive

    // body points, head first. px/py hold the position at the start of the
    // last physics step; the painter interpolates between them so a 144Hz
    // screen sees smooth motion even though the simulation runs at 60Hz.
    this.pts = [];
    this.reach = 0;      // fractional growth: how far the tail tip reaches past its joint
    this.grown = segsFor(this.mass);   // eased body length, in segments
    var n = massToSegs(this.mass);
    for (var i = 0; i < n; i++) {
      var px = x - Math.cos(this.angle) * i * CFG.snake.segSpacing;
      var py = y - Math.sin(this.angle) * i * CFG.snake.segSpacing;
      this.pts.push({ x: px, y: py, px: px, py: py });
    }
  }

  Snake.prototype.lengthUnits = function () {
    return (this.pts.length - 1) * CFG.snake.segSpacing;
  };

  // ---------------------------------------------------------------- world
  function World(opts) {
    opts = opts || {};
    this.diff = DIFFICULTY[opts.difficulty] ? opts.difficulty : 'classic';
    this.diffCfg = DIFFICULTY[this.diff];
    this.radius = CFG.world.radius;
    this.cell = CFG.cell;
    this.sweeper = this.buildSweeper();   // the grid doubles as a minefield

    this.snakes = [];
    this.food = [];
    this.effects = [];
    this.events = [];
    this.foodGrid = new Grid(140, CFG.world.radius);
    this.segGrid = new Grid(110, CFG.world.radius);
    this.segPool = [];
    this._segPoolPrev = 0;
    this._maxSnakeR = massToRadius(CFG.snake.startMass);
    this._maxFoodV = 6.0;
    this._foodCount = 0;
    this._doomed = [];
    this._alive = [];
    this.player = null;
    this.time = 0;

    for (var i = 0; i < CFG.food.target; i++) this.spawnFood();
    for (var b = 0; b < this.diffCfg.bots; b++) this.spawnSnake({});
    this.rebuildSegGrid();
  }

  World.prototype.rebuildSegGrid = function () {
    var sg = this.segGrid, sgSpan = sg.span, sgInv = sg.inv, sgBias = sg.bias, sgCells = sg.cells, sgLive = sg.live;
    sg.clear();
    var pool = this.segPool, pn = 0, maxR = 12;
    for (var i = 0; i < this.snakes.length; i++) {
      var s = this.snakes[i];
      if (s.dead) continue;
      var pts = s.pts, sr2 = s.r;
      if (sr2 > maxR) maxR = sr2;
      for (var j = 0; j < pts.length; j += 2) {
        var pt = pts[j];
        var it = pool[pn];
        if (!it) { it = { x: 0, y: 0, r: 0, owner: null, idx: 0 }; pool[pn] = it; }
        it.x = pt.x; it.y = pt.y; it.r = sr2; it.owner = s; it.idx = j;
        var ix = ((pt.x + sgBias) * sgInv) | 0;
        var iy = ((pt.y + sgBias) * sgInv) | 0;
        if (ix < 0) ix = 0; else if (ix >= sgSpan) ix = sgSpan - 1;
        if (iy < 0) iy = 0; else if (iy >= sgSpan) iy = sgSpan - 1;
        var ci = iy * sgSpan + ix;
        var sb = sgCells[ci];
        if (sb) sb.push(it);
        else { sb = [it]; sgCells[ci] = sb; sgLive.push(sb); }
        pn++;
      }
    }
    // Keep pooled wrappers alive to avoid GC churn, but drop stale snake refs
    for (var k = pn; k < this._segPoolPrev; k++) pool[k].owner = null;
    this._segPoolPrev = pn;
    this._maxSnakeR = maxR;
  };

  World.prototype.rebuildFoodGrid = function () {
    var fg = this.foodGrid, cells = fg.cells, live = fg.live;
    fg.clear();
    var food = this.food;
    for (var i = 0; i < food.length; i++) {
      var f = food[i];
      var ci = fg.index(f.x, f.y);
      var b = cells[ci];
      if (!b) { b = []; cells[ci] = b; live.push(b); }
      f._ci = ci;
      f._bi = b.length;
      b.push(f);
    }
    this._foodCount = food.length;
  };

  World.prototype.spawnFood = function (x, y, value, radius) {
    var f;
    if (x === undefined) {
      var a = rand(-Math.PI, Math.PI);
      var d = Math.sqrt(Math.random()) * (this.radius * 0.97);
      x = Math.cos(a) * d; y = Math.sin(a) * d;
      value = rand(CFG.food.minValue, CFG.food.maxValue);
      radius = CFG.food.minR + (value - CFG.food.minValue) / (CFG.food.maxValue - CFG.food.minValue) * (CFG.food.maxR - CFG.food.minR);
    }
    var fg = this.foodGrid;
    var ci = fg.index(x, y);
    var b = fg.cells[ci];
    if (!b) { b = []; fg.cells[ci] = b; fg.live.push(b); }
    f = { x: x, y: y, v: value, r: radius, hue: randInt(0, 3), _ci: ci, _bi: b.length };
    if (value > this._maxFoodV) this._maxFoodV = value;
    b.push(f);
    this.food.push(f);
    this._foodCount++;
    return f;
  };

  // Find a roomy spot to appear in, then add a snake (a bot by default).
  World.prototype.spawnSnake = function (opts) {
    var best = null, bestScore = -Infinity;
    for (var tries = 0; tries < 24; tries++) {
      var a = rand(-Math.PI, Math.PI);
      var d = Math.sqrt(Math.random()) * (this.radius * 0.82);
      var x = Math.cos(a) * d, y = Math.sin(a) * d;
      var near = 0;
      for (var i = 0; i < this.snakes.length; i++) {
        var s = this.snakes[i];
        if (s.dead) continue;
        var sdx = s.x() - x, sdy = s.y() - y;
        var sd2 = sdx * sdx + sdy * sdy;
        if (sd2 < 270400) near += 520 - Math.sqrt(sd2);
      }
      var score = -near + Math.sqrt(x * x + y * y) * 0.05;
      if (score > bestScore) { bestScore = score; best = { x: x, y: y }; }
    }
    var mass = opts.mass || (CFG.snake.startMass * (0.7 + Math.random() * 0.9) * this.diffCfg.massMul);
    var s = new Snake({
      x: best.x, y: best.y,
      name: opts.name || botName(),
      skin: opts.skin || SKINS[randInt(0, SKINS.length - 1)],
      mass: Math.max(CFG.snake.startMass, mass),
      bot: opts.bot, player: opts.player
    });
    this.snakes.push(s);
    if (opts.player) this.player = s;
    if (opts.player) this.sweeperMakeSafe(best.x, best.y);   // never spawn on a mine
    return s;
  };

  Snake.prototype.x = function () { return this.pts[0].x; };
  Snake.prototype.y = function () { return this.pts[0].y; };

  // Flat SoA scratch buffers for per-decision steering lists: avoids JS object
  // pointer chasing inside the 17-heading inner loops and allocates nothing per
  // decision. Safe single-threadedly: steerBot holds no reference past the call.
  var MAX_THREATS = CFG.bot.maxThreats;
  var MAX_BITES = 18;
  var _tVx = new Float64Array(MAX_THREATS);
  var _tVy = new Float64Array(MAX_THREATS);
  var _tNeed = new Float64Array(MAX_THREATS);
  var _tKey = new Float64Array(MAX_THREATS);
  var _bUx = new Float64Array(MAX_BITES);
  var _bUy = new Float64Array(MAX_BITES);
  var _bVal = new Float64Array(MAX_BITES);
  // Precomputed Chebyshev ring cell offsets (ring 0..8) for center-out grid scans.
  // Visiting inner rings first primes top-K thresholds immediately and lets outer
  // rings exit early once their minimum possible distance cannot beat worstKey/worstVal.
  var _MAX_RING = 8;
  var _RING_DX = [], _RING_DY = [], _RING_START = [0];
  (function () {
    _RING_DX.push(0); _RING_DY.push(0); _RING_START.push(1);
    for (var r = 1; r <= _MAX_RING; r++) {
      for (var dx = -r; dx <= r; dx++) { _RING_DX.push(dx); _RING_DY.push(-r); }
      for (var dx2 = -r; dx2 <= r; dx2++) { _RING_DX.push(dx2); _RING_DY.push(r); }
      for (var dy = -r + 1; dy <= r - 1; dy++) { _RING_DX.push(-r); _RING_DY.push(dy); }
      for (var dy2 = -r + 1; dy2 <= r - 1; dy2++) { _RING_DX.push(r); _RING_DY.push(dy2); }
      _RING_START.push(_RING_DX.length);
    }
  })();
  // Precomputed candidate heading offsets in center-out order (0, +1, -1, ...).
  // Evaluating straight-ahead first primes bestScore high so the danger upper-bound
  // prune rejects blocked headings early, and rotating by (cos(angle), sin(angle))
  // replaces 34 trig calls per decision with 2.
  var _HEADING_OFF = [], _HEADING_COS = [], _HEADING_SIN = [], _HEADING_PEN = [];
  var _HALF_SPAN = 1.25;
  var _END_COS = Math.cos(_HALF_SPAN), _END_SIN = Math.sin(_HALF_SPAN);
  // Any pellet more than (_HALF_SPAN + arccos(0.2)) behind the snake can never
  // reach dot > 0.2 on any candidate heading.
  var _FOOD_REAR_COS2 = Math.pow(Math.cos(_HALF_SPAN + Math.acos(0.2)), 2);
  (function () {
    var N = CFG.bot.headings, span = _HALF_SPAN * 2, mid = (N - 1) / 2, step = span / (N - 1);
    var order = [mid];
    for (var d = 1; d <= mid; d++) { order.push(mid + d); order.push(mid - d); }
    for (var i = 0; i < order.length; i++) {
      var off = (order[i] - mid) * step;
      _HEADING_OFF.push(off);
      _HEADING_COS.push(Math.cos(off));
      _HEADING_SIN.push(Math.sin(off));
      _HEADING_PEN.push(off * off * 9);
    }
  })();

  function byMassDesc(a, b) { return b.mass - a.mass; }

  // ---------------------------------------------------------------- steering
  // Pick the safest, most profitable heading by scoring candidate angles.
  // Everything a heading needs is precomputed once per decision — reachable
  // forward threat vectors, top pellet unit vectors, and one combined linear
  // aim vector — so the 17-heading loop is flat-array multiply-adds with an
  // exact per-heading upper-bound prune.
  function steerBot(w, s) {
    var cfg = CFG.bot, d = w.diffCfg;
    // Skittish bots (personality 0) look slightly farther ahead; aggressive bots (1) cut closer.
    var probeLen = cfg.probeLen * d.lookMul * (0.88 + (1 - s.personality) * 0.24);
    var probeLen2 = probeLen * probeLen;
    var invProbeLen = 1 / probeLen;
    var sx = s.x(), sy = s.y();
    var baseC = Math.cos(s.angle), baseS = Math.sin(s.angle);

    // 1. Nearby reachable enemy body segments (threats), sorted by effective
    // distance key and capped at MAX_THREATS. Scan radius is bounded tightly to
    // hypot(probeLen, maxNeed) — segments farther than that cannot intersect any
    // heading ray (along <= probeLen && perp < need). Strictly-behind segments
    // are rejected outright, and behind-the-head-plane segments carry a 4x key
    // penalty so trailing snakes cannot evict lethal threats directly ahead.
    var tLen = 0, worstKey = Infinity;
    var safeRad = s.r + 26;
    var maxNeed = safeRad + (w._maxSnakeR || 26);
    var sr = Math.sqrt(probeLen2 + maxNeed * maxNeed);
    var sg = w.segGrid, sgInv = sg.inv, sgBias = sg.bias, sgSpan = sg.span, sgCells = sg.cells;
    var gx0 = ((sx - sr + sgBias) * sgInv) | 0, gx1 = ((sx + sr + sgBias) * sgInv) | 0;
    var gy0 = ((sy - sr + sgBias) * sgInv) | 0, gy1 = ((sy + sr + sgBias) * sgInv) | 0;
    if (gx0 < 0) gx0 = 0; if (gx1 >= sgSpan) gx1 = sgSpan - 1;
    if (gy0 < 0) gy0 = 0; if (gy1 >= sgSpan) gy1 = sgSpan - 1;
    var scx = ((sx + sgBias) * sgInv) | 0, scy = ((sy + sgBias) * sgInv) | 0;
    if (scx < gx0) scx = gx0; else if (scx > gx1) scx = gx1;
    if (scy < gy0) scy = gy0; else if (scy > gy1) scy = gy1;
    var tMaxRing = Math.max(scx - gx0, gx1 - scx, scy - gy0, gy1 - scy);
    if (tMaxRing > _MAX_RING) tMaxRing = _MAX_RING;
    var sgCell = sg.cell;
    for (var ring = 0; ring <= tMaxRing; ring++) {
      if (tLen === MAX_THREATS && ring >= 2) {
        // Subtract 70px slack for oncoming enemy head lookahead points
        var minTD = (ring - 1) * sgCell - 70;
        if (minTD > 0 && minTD * minTD >= worstKey) break;
      }
      var rs = _RING_START[ring], re = _RING_START[ring + 1];
      for (var ri = rs; ri < re; ri++) {
        var gx = scx + _RING_DX[ri], gy = scy + _RING_DY[ri];
        if (gx < gx0 || gx > gx1 || gy < gy0 || gy > gy1) continue;
        var bucket = sgCells[gy * sgSpan + gx];
        if (!bucket) continue;
        for (var bi = 0, blen = bucket.length; bi < blen; bi++) {
          var it = bucket[bi];
          var owner = it.owner;
          if (owner === s || owner.dead) continue;
          // segGrid indexes every 2nd point (13px) for collisions, whereas AI
          // avoidance radius is >= 47px: keeping every 4th body point (26px) plus
          // every head (idx === 0) halves dense-body work and doubles threat coverage.
          if (it.idx > 0 && (it.idx & 2)) continue;
          var tvx = it.x - sx, tvy = it.y - sy;
          var td2 = tvx * tvx + tvy * tvy;
          // keyD2 >= td2 always, so skip immediately if already worse than the cap
          if (td2 >= worstKey && it.idx !== 0) continue;
          var need = safeRad + it.r;
          var reach2 = probeLen2 + need * need;
          if (td2 < reach2 && td2 < worstKey) {
            var fwd = tvx * baseC + tvy * baseS;
            var keyD2 = td2;
            var behindAll = false;
            if (fwd <= 0) {
              var lat = tvx * baseS - tvy * baseC;
              if (fwd * _END_COS + (lat < 0 ? -lat : lat) * _END_SIN <= 0) behindAll = true;
              else keyD2 = td2 * 4;
            }
            if (!behindAll && keyD2 < worstKey) {
              var p;
              if (tLen === MAX_THREATS) {
                p = MAX_THREATS - 1;
              } else {
                p = tLen;
                tLen++;
              }
              while (p > 0 && _tKey[p - 1] > keyD2) {
                _tVx[p] = _tVx[p - 1]; _tVy[p] = _tVy[p - 1];
                _tNeed[p] = _tNeed[p - 1]; _tKey[p] = _tKey[p - 1];
                p--;
              }
              _tVx[p] = tvx; _tVy[p] = tvy; _tNeed[p] = need; _tKey[p] = keyD2;
              if (tLen === MAX_THREATS) worstKey = _tKey[MAX_THREATS - 1];
            }
          }
          // Project oncoming enemy heads 0.25s ahead so bots avoid head-on crashes.
          if (it.idx === 0) {
            var lead = owner.speed * (owner.boost ? CFG.snake.boostMul : 1) * 0.25;
            var lvx = tvx + Math.cos(owner.angle) * lead;
            var lvy = tvy + Math.sin(owner.angle) * lead;
            var ld2 = lvx * lvx + lvy * lvy;
            if (ld2 < reach2 && ld2 < worstKey) {
              var lfwd = lvx * baseC + lvy * baseS;
              var lKey = ld2;
              var lBehind = false;
              if (lfwd <= 0) {
                var llat = lvx * baseS - lvy * baseC;
                if (lfwd * _END_COS + (llat < 0 ? -llat : llat) * _END_SIN <= 0) lBehind = true;
                else lKey = ld2 * 4;
              }
              if (!lBehind && lKey < worstKey) {
                var lp;
                if (tLen === MAX_THREATS) {
                  lp = MAX_THREATS - 1;
                } else {
                  lp = tLen;
                  tLen++;
                }
                while (lp > 0 && _tKey[lp - 1] > lKey) {
                  _tVx[lp] = _tVx[lp - 1]; _tVy[lp] = _tVy[lp - 1];
                  _tNeed[lp] = _tNeed[lp - 1]; _tKey[lp] = _tKey[lp - 1];
                  lp--;
                }
                _tVx[lp] = lvx; _tVy[lp] = lvy; _tNeed[lp] = need; _tKey[lp] = lKey;
                if (tLen === MAX_THREATS) worstKey = _tKey[MAX_THREATS - 1];
              }
            }
          }
        }
      }
    }

    // 2. Top-K unbiased food scan in center-out ring order: eliminates NW cutoff
    // bias, skips rear pellets that can never satisfy dot > 0.2 on any heading,
    // and uses exact sqrt-free upper bounds to reject weaker pellets and outer rings.
    var bLen = 0, minIdx = 0, worstRawVal = -1;
    var fr = cfg.foodScanR;
    var scanR2 = fr * fr, invFoodScan = 1 / fr, invScanR2 = 1 / scanR2;
    var fg = w.foodGrid, fgInv = fg.inv, fgBias = fg.bias, fgSpan = fg.span, fgCells = fg.cells;
    var fx0g = ((sx - fr + fgBias) * fgInv) | 0, fx1g = ((sx + fr + fgBias) * fgInv) | 0;
    var fy0g = ((sy - fr + fgBias) * fgInv) | 0, fy1g = ((sy + fr + fgBias) * fgInv) | 0;
    if (fx0g < 0) fx0g = 0; if (fx1g >= fgSpan) fx1g = fgSpan - 1;
    if (fy0g < 0) fy0g = 0; if (fy1g >= fgSpan) fy1g = fgSpan - 1;
    var fcx = ((sx + fgBias) * fgInv) | 0, fcy = ((sy + fgBias) * fgInv) | 0;
    if (fcx < fx0g) fcx = fx0g; else if (fcx > fx1g) fcx = fx1g;
    if (fcy < fy0g) fcy = fy0g; else if (fcy > fy1g) fcy = fy1g;
    var fMaxRing = Math.max(fcx - fx0g, fx1g - fcx, fcy - fy0g, fy1g - fcy);
    if (fMaxRing > _MAX_RING) fMaxRing = _MAX_RING;
    var fgCell = fg.cell, maxFoodV = w._maxFoodV || 6.0;
    for (var fring = 0; fring <= fMaxRing; fring++) {
      if (bLen === MAX_BITES && fring >= 2) {
        var minFD = (fring - 1) * fgCell;
        if (maxFoodV * (1 - minFD * invFoodScan) <= worstRawVal) break;
      }
      var frs = _RING_START[fring], fre = _RING_START[fring + 1];
      for (var fri = frs; fri < fre; fri++) {
        var fx = fcx + _RING_DX[fri], fy = fcy + _RING_DY[fri];
        if (fx < fx0g || fx > fx1g || fy < fy0g || fy > fy1g) continue;
        var fbucket = fgCells[fy * fgSpan + fx];
        if (!fbucket) continue;
        for (var fbi = 0, fblen = fbucket.length; fbi < fblen; fbi++) {
          var fd = fbucket[fbi];
          if (fd.eaten) continue;
          var fx0 = fd.x - sx, fy0 = fd.y - sy;
          var d2f = fx0 * fx0 + fy0 * fy0;
          if (d2f >= scanR2) continue;
          var ffwd = fx0 * baseC + fy0 * baseS;
          if (ffwd < 0 && ffwd * ffwd > _FOOD_REAR_COS2 * d2f) continue;
          if (bLen === MAX_BITES && fd.v * (1 - d2f * invScanR2) <= worstRawVal) continue;
          var fl = Math.sqrt(d2f) || 1;
          var rawVal = fd.v * (1 - fl * invFoodScan);
          if (bLen === MAX_BITES && rawVal <= worstRawVal) continue;
          var slot = (bLen < MAX_BITES) ? bLen++ : minIdx;
          var invFl = 1 / fl;
          _bUx[slot] = fx0 * invFl;
          _bUy[slot] = fy0 * invFl;
          _bVal[slot] = rawVal * 26;
          if (bLen === MAX_BITES) {
            var wv = _bVal[0], wi = 0;
            for (var m = 1; m < MAX_BITES; m++) {
              if (_bVal[m] < wv) { wv = _bVal[m]; wi = m; }
            }
            minIdx = wi;
            worstRawVal = wv * (1 / 26);
          }
        }
      }
    }

    // 3. Prey (worth cutting off) and hunter (worth fleeing) in one pass over snakes.
    var prey = null, preyD2 = Infinity, hunter = null, hunterD2 = Infinity;
    var minPreyMass = s.mass > 100 ? 22 : 0;
    for (var q = 0; q < w.snakes.length; q++) {
      var o = w.snakes[q];
      if (o === s || o.dead || o.grace > 0) continue;
      var qdx = o.pts[0].x - sx, qdy = o.pts[0].y - sy;
      var qd2 = qdx * qdx + qdy * qdy;
      if (o.mass < s.mass * 0.8 && o.mass >= minPreyMass) {
        if (qd2 < 810000 && qd2 < preyD2) { preyD2 = qd2; prey = o; }
      } else if (o.mass > s.mass * 1.25) {
        if (qd2 < 490000 && qd2 < hunterD2) { hunterD2 = qd2; hunter = o; }
      }
    }

    // Combine linear directional terms (hunt + flee + center pull) into one vector
    // before the heading loop: 1 dot product & 0 branches per heading instead of 3.
    var dirX = 0, dirY = 0;
    var huntX = 0, huntY = 0, preyD = Infinity;
    if (prey) {
      preyD = Math.sqrt(preyD2);
      var leadDist = Math.min(preyD * 0.32, 140);
      var ipx = prey.pts[0].x + Math.cos(prey.angle) * leadDist - sx;
      var ipy = prey.pts[0].y + Math.sin(prey.angle) * leadDist - sy;
      var il = Math.sqrt(ipx * ipx + ipy * ipy) || 1;
      huntX = ipx / il; huntY = ipy / il;
      var huntW = 26 + s.personality * 34;
      // Avoid diving straight into a prey's nose at point-blank range
      if (preyD < s.r + prey.r + 45) huntW *= 0.25;
      dirX += huntX * huntW; dirY += huntY * huntW;
    }
    var fleeX = 0, fleeY = 0, hunterD = Infinity;
    if (hunter) {
      hunterD = Math.sqrt(hunterD2);
      var hx0 = sx - hunter.pts[0].x, hy0 = sy - hunter.pts[0].y;
      var hl = hunterD || 1;
      fleeX = hx0 / hl; fleeY = hy0 / hl;
      var fleeW = 40 * (1 - hunterD / 700);
      // Half urgency if the larger snake is facing away from us
      if (fleeX * Math.cos(hunter.angle) + fleeY * Math.sin(hunter.angle) < 0) fleeW *= 0.5;
      dirX += fleeX * fleeW; dirY += fleeY * fleeW;
    }
    var toCX = 0, toCY = 0;
    var dc = Math.sqrt(sx * sx + sy * sy);
    var wallDist = (w.radius - s.r) - dc;
    if (dc > w.radius * 0.62) {
      var centerW = 110 * ((dc - w.radius * 0.62) / (w.radius * 0.38));
      // Steeply escalate inward pull near the lethal boundary so food cannot lure bots out
      var wallMargin = 220 + s.r * 4;
      if (wallDist < wallMargin) {
        var wu = clamp(1 - wallDist / wallMargin, 0, 1);
        centerW += wu * wu * 1800;
      }
      var cl = dc || 1;
      toCX = -sx / cl; toCY = -sy / cl;
      dirX += toCX * centerW; dirY += toCY * centerW;
    }

    var N = cfg.headings;
    var nThreats = tLen, nBites = bLen;
    var foodUb = 0;
    for (var ubi = 0; ubi < nBites; ubi++) foodUb += _bVal[ubi];

    var wallProbe = Math.min(probeLen, 160 + s.r * 3 + (s.boost ? 70 : 0));
    var wallLim = w.radius - s.r - 12;
    var wallLim2 = wallLim * wallLim;
    var checkWall = dc > wallLim - wallProbe;
    var wallScale = 14 / Math.max(1, wallLim);

    // Quadratic-urgency danger scale: matches close-range penalty at 26px thinned
    // spacing while weighting imminent threats far higher than distant walls.
    var dangerScale = 1.44 * invProbeLen;
    var invDangerScale = 1 / dangerScale;

    var best = s.angle, bestOff = 0, bestScore = -Infinity;
    var bestDanger = 0, fwdDanger = 0, bestFoodScore = 0;
    var bestC = baseC, bestS = baseS;

    for (var k = 0; k < N; k++) {
      var oc = _HEADING_COS[k], os = _HEADING_SIN[k];
      var ca = baseC * oc - baseS * os;
      var sa = baseS * oc + baseC * os;

      var wallPen = 0;
      if (checkWall) {
        var wpx = sx + ca * wallProbe, wpy = sy + sa * wallProbe;
        var wp2 = wpx * wpx + wpy * wpy;
        if (wp2 > wallLim2) wallPen = (wp2 - wallLim2) * wallScale;
      }

      // Exact per-heading non-food/non-danger score gives a tight upper bound
      // before touching any threat or pellet.
      var baseScore = dirX * ca + dirY * sa - _HEADING_PEN[k] - wallPen;
      if (k > 0 && baseScore + foodUb <= bestScore) continue;
      var maxDanger = k > 0 ? (baseScore + foodUb - bestScore) * invDangerScale : Infinity;

      // danger: urgency-weighted closest approach of threats along this heading
      var danger = 0, dead = false;
      for (var t = 0; t < nThreats; t++) {
        var vx = _tVx[t], vy = _tVy[t];
        var along = vx * ca + vy * sa;
        if (along <= 0 || along > probeLen) continue;
        var perp = vx * sa - vy * ca;
        if (perp < 0) perp = -perp;
        var need = _tNeed[t];
        if (perp < need) {
          var rem = probeLen - along;
          danger += rem * rem * (need - perp);
          if (danger >= maxDanger) { dead = true; break; }
        }
      }
      var scaledDanger = danger * dangerScale;
      if (k === 0) fwdDanger = scaledDanger;
      if (dead) continue;

      // food: reward headings that point at high-value pellets
      var foodScore = 0;
      for (var b2 = 0; b2 < nBites; b2++) {
        var dot = _bUx[b2] * ca + _bUy[b2] * sa;
        if (dot > 0.2) foodScore += _bVal[b2] * dot;
      }

      var score = baseScore - scaledDanger + foodScore;
      if (score > bestScore) {
        bestScore = score;
        bestOff = _HEADING_OFF[k];
        best = s.angle + bestOff;
        bestDanger = scaledDanger;
        bestFoodScore = foodScore;
        bestC = ca;
        bestS = sa;
      }
    }

    s.aim = best;

    // boost: commit to short bursts when safe and actually aligned with the goal;
    // suppress during sharp turns, danger on the chosen path, or near the wall
    // (doubling speed doubles turning radius).
    var safeToBoost = s.mass > CFG.snake.boostMinMass + 14 &&
      bestDanger < 300 &&
      (bestOff < 0 ? -bestOff : bestOff) < 0.55 &&
      !(wallDist < 220 && (bestC * toCX + bestS * toCY) < 0.35);

    var wish = false;
    if (safeToBoost) {
      if (prey && preyD < 500 && (bestC * huntX + bestS * huntY) > 0.5) wish = true;
      if (hunter && hunterD < 280 && (bestC * fleeX + bestS * fleeY) > 0.3) wish = true;
      if (fwdDanger > 360 && bestDanger < 120) wish = true;
      if (bestFoodScore > 260) wish = true;
    }

    if (!safeToBoost) {
      s.boost = false;
    } else if (s.boost) {
      if (!wish && w.time >= s.boostUntil) s.boost = false;
    } else if (wish && w.time >= s.boostCoolUntil) {
      if (Math.random() < d.boostAggro) {
        s.boost = true;
        s.boostUntil = w.time + 0.35;
      } else {
        s.boostCoolUntil = w.time + 0.35;
      }
    }
  }

  // ---------------------------------------------------------------- bodies
  // Head advances, every other point keeps exact spacing behind the one in front.
  // The last link is the exception: it carries the growth reach, so the tail tip
  // slides out at the mass's own rate. A link with no direction of its own (two
  // points stacked) inherits the body's tangent rather than being skipped — that
  // skip is what left a new tail piece folded 180 degrees into the body.
  function moveBody(s, reach) {
    var pts = s.pts, spacing = CFG.snake.segSpacing;
    var n = pts.length;
    var ux = -Math.cos(s.angle), uy = -Math.sin(s.angle);   // tail-ward tangent
    // the head is already placed by the caller; one reciprocal per link replaces
    // the three divisions the stretch step used to need. px/py snapshot the
    // position this point had before the step, for the painter's interpolation.
    for (var i = 1; i < n; i++) {
      var a = pts[i - 1], b = pts[i];
      var dx = a.x - b.x, dy = a.y - b.y;
      var d = Math.sqrt(dx * dx + dy * dy);
      var want = (i === n - 1) ? spacing + reach : spacing;
      b.px = b.x;
      b.py = b.y;
      if (d < 1e-6) {
        b.x = a.x + ux * want;
        b.y = a.y + uy * want;
      } else {
        var invd = 1 / d;
        var t = 1 - want * invd;
        b.x += dx * t;
        b.y += dy * t;
        ux = -dx * invd;
        uy = -dy * invd;
      }
    }
  }

  World.prototype.eatFood = function (s, dt) {
    var sx = s.x(), sy = s.y();
    var reach = s.r + 34, reach2 = reach * reach;
    var mouth = s.r + 4;
    var ate = false;
    var fg = this.foodGrid, inv = fg.inv, bias = fg.bias, span = fg.span, cells = fg.cells;
    var r0 = reach + 20;
    var x0 = ((sx - r0 + bias) * inv) | 0, x1 = ((sx + r0 + bias) * inv) | 0;
    var y0 = ((sy - r0 + bias) * inv) | 0, y1 = ((sy + r0 + bias) * inv) | 0;
    if (x0 < 0) x0 = 0; if (x1 >= span) x1 = span - 1;
    if (y0 < 0) y0 = 0; if (y1 >= span) y1 = span - 1;
    var invReach = 1 / reach;
    for (var iy = y0; iy <= y1; iy++) {
      var row = iy * span;
      for (var ix = x0; ix <= x1; ix++) {
        var bucket = cells[row + ix];
        if (!bucket) continue;
        for (var bi = 0, blen = bucket.length; bi < blen; bi++) {
          var f = bucket[bi];
          if (f.eaten) continue;
          var fx = f.x - sx, fy = f.y - sy;
          var d2 = fx * fx + fy * fy;
          var need = mouth + f.r;
          if (d2 < need * need) {
            f.eaten = true;
            s.mass += f.v;
            s.score += f.v;
            s.eaten += 1;
            ate = true;
          } else if (d2 < reach2) {
            // gentle magnet so pellets drift into the mouth
            var d = Math.sqrt(d2) || 1;
            var pull = (1 - d * invReach) * 90 * dt / d;
            f.x -= fx * pull;
            f.y -= fy * pull;
            var nci = fg.index(f.x, f.y);
            if (nci !== f._ci) {
              var ob = cells[f._ci], obi = f._bi, olast = ob.pop();
              if (obi < ob.length) { ob[obi] = olast; olast._bi = obi; }
              var nb = cells[nci];
              if (!nb) { nb = []; cells[nci] = nb; fg.live.push(nb); }
              f._ci = nci; f._bi = nb.length;
              nb.push(f);
              if (ob === bucket) { bi--; blen = bucket.length; }
            }
          }
        }
      }
    }
    return ate;
  };

  World.prototype.compactFood = function () {
    // swap-remove eaten pellets from both food[] and their foodGrid bucket
    var food = this.food, j = food.length - 1;
    var fcells = this.foodGrid.cells;
    for (var i = j; i >= 0; i--) {
      var fi = food[i];
      if (fi.eaten) {
        if (fi._ci >= 0) {
          var fb = fcells[fi._ci], fbi = fi._bi, flast = fb.pop();
          if (fbi < fb.length) { fb[fbi] = flast; flast._bi = fbi; }
          fi._ci = -1;
        }
        food[i] = food[j]; j--;
      }
    }
    food.length = j + 1;
    this._foodCount = food.length;
  };

  World.prototype.growBody = function (s, dropFood, dt) {
    var spacing = CFG.snake.segSpacing;
    var cont = segsFor(s.mass);
    // the tail chases its mass at a fixed pace, so a fat pellet stretches the tip
    // out over a few frames instead of snapping the whole pellet on at once
    if (s.grown === undefined) s.grown = cont;
    var cap = CFG.snake.growEase * (dt === undefined ? 1 : dt);
    if (cont > s.grown) s.grown = Math.min(cont, s.grown + cap);
    else s.grown = Math.max(cont, s.grown - cap);

    var target = Math.min(CFG.snake.maxSegs + 1, Math.floor(s.grown) + 1);
    var pts = s.pts;
    while (pts.length < target) {
      // a new joint extends the tail along its own tangent, a full spacing past the
      // tip — stacking it on top of the tip is what made the piece pop in folded
      var n = pts.length;
      var tip = pts[n - 1];
      var tx, ty;
      if (n >= 2) {
        var prev = pts[n - 2];
        tx = tip.x - prev.x;
        ty = tip.y - prev.y;
      } else {
        tx = -Math.cos(s.angle);
        ty = -Math.sin(s.angle);
      }
      var tl = Math.sqrt(tx * tx + ty * ty);
      if (tl < 1e-6) {
        tx = -Math.cos(s.angle);
        ty = -Math.sin(s.angle);
        tl = 1;
      }
      var tx2 = tip.x + tx / tl * spacing, ty2 = tip.y + ty / tl * spacing;
      pts.push({ x: tx2, y: ty2, px: tx2, py: ty2 });
    }
    while (pts.length > target) {
      var tail = pts.pop();
      // burning length pays out as pellets behind you
      if (dropFood && this.food.length < CFG.food.target * 1.6) this.spawnFood(tail.x, tail.y, 1.4, 4.2);
    }
    s.reach = (s.grown - Math.floor(s.grown)) * spacing;
    s.r = massToRadius(s.mass);
    s.speed = massToSpeed(s.mass);
  };

  // ---------------------------------------------------------------- sweeper
  // The world grid doubles as a minesweeper board: every grid cell is safe or mined,
  // and hidden mines are inert — a snake slithers over them without trouble. Only
  // digging detonates. The player digs at the cell under its own head (see main.js);
  // bots never dig. Clearing the board is a run goal that coexists with surviving.
  World.prototype.buildSweeper = function () {
    var c = CFG.cell, R = this.radius;
    var k = Math.floor(R / c) + 1;        // pad one ring so edge cells get tested
    var side = 2 * k + 1;
    var n = side * side;
    var sw = { cell: c, w: side, h: side, ix0: -k, iy0: -k };
    sw.inside = new Uint8Array(n);        // cell centre inside the arena: playable
    sw.mine = new Uint8Array(n);
    sw.adj = new Uint8Array(n);           // adjacent-mine count (the number you dig up)
    sw.state = new Uint8Array(n);         // 0 hidden, 1 revealed, 2 flagged
    var p = this.diffCfg.mines;
    for (var ly = 0; ly < side; ly++) {
      for (var lx = 0; lx < side; lx++) {
        var i = ly * side + lx;
        var mx = (-k + lx + 0.5) * c, my = (-k + ly + 0.5) * c;
        if (mx * mx + my * my > (R - 1) * (R - 1)) continue;
        sw.inside[i] = 1;
        if (Math.random() < p) sw.mine[i] = 1;
      }
    }
    // world position -> cell index (-1 if outside the board or outside the arena)
    sw.at = function (x, y) {
      var lx = Math.floor(x / c) + k, ly = Math.floor(y / c) + k;
      if (lx < 0 || ly < 0 || lx >= side || ly >= side) return -1;
      var j = ly * side + lx;
      return sw.inside[j] ? j : -1;
    };
    sw.cx = function (i) { return ((i % side) - k + 0.5) * c; };
    sw.cy = function (i) { return ((i - i % side) / side - k + 0.5) * c; };
    sw.neigh = function (i, fn) {
      var lx = i % side, ly = (i - lx) / side;
      for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          var nx = lx + dx, ny = ly + dy;
          if (nx < 0 || ny < 0 || nx >= side || ny >= side) continue;
          var j = ny * side + nx;
          if (sw.inside[j]) fn(j);
        }
      }
    };
    sw.recount = function (i) {
      var cnt = 0;
      sw.neigh(i, function (j) { if (sw.mine[j]) cnt++; });
      sw.adj[i] = cnt;
    };
    sw.safeTotal = 0;
    sw.minesTotal = 0;
    sw.revealed = 0;
    sw.flags = 0;
    sw.won = false;
    for (var i2 = 0; i2 < n; i2++) {
      if (!sw.inside[i2]) continue;
      if (sw.mine[i2]) sw.minesTotal++; else sw.safeTotal++;
      sw.recount(i2);
    }
    return sw;
  };

  World.prototype.fixAdj = function (i) {
    var sw = this.sweeper;
    sw.recount(i);
    sw.neigh(i, function (j) { sw.recount(j); });
  };

  // Move the mine under cell i to a random still-hidden cell, keeping the mine count
  // exact (numbers around both ends are re-counted). If avoid is given, the mine may
  // not land on that cell or its ring.
  World.prototype.relocateMine = function (i, avoid) {
    var sw = this.sweeper;
    if (i < 0 || !sw.mine[i]) return false;
    var near = function (j) {
      if (avoid === undefined || j === avoid) return j === avoid && avoid !== undefined;
      var ax = avoid % sw.w, ay = (avoid - ax) / sw.w;
      var jx = j % sw.w, jy = (j - jx) / sw.w;
      return Math.abs(ax - jx) <= 1 && Math.abs(ay - jy) <= 1;
    };
    for (var tries = 0; tries < 800; tries++) {
      var j = Math.floor(Math.random() * sw.w * sw.h);
      if (j === i || !sw.inside[j] || sw.mine[j] || sw.state[j] !== 0 || near(j)) continue;
      sw.mine[i] = 0;
      sw.mine[j] = 1;
      this.fixAdj(i);
      this.fixAdj(j);
      return true;
    }
    sw.mine[i] = 0;   // nowhere to move it — disarm in place
    return true;
  };

  World.prototype.sweeperMakeSafe = function (x, y) {
    var i = this.sweeper.at(x, y);
    if (i >= 0) this.relocateMine(i, i);
  };

  World.prototype.revealSafeCell = function (i) {
    var sw = this.sweeper;
    if (sw.state[i] !== 0 || sw.mine[i]) return false;   // never auto-reveal a mine or a flag
    sw.state[i] = 1;
    sw.revealed++;
    if (!sw.won && sw.revealed >= sw.safeTotal) {
      sw.won = true;
      this.events.push({ type: 'sweeper', won: true });
    }
    return true;
  };

  // Dig at world (x, y): 'dig' | 'chord' | 'boom' | null. Numbers with as many flags
  // around as they show get chored: every other neighbour opens at once. The very
  // first dig of a snake is protected: a mine under the probe moves aside first.
  World.prototype.digCell = function (s, x, y) {
    var sw = this.sweeper;
    var i = sw.at(x, y);
    if (i < 0 || sw.state[i] === 2) return null;
    var first = s.digsMade === 0;
    s.digsMade += 1;
    if (first && sw.mine[i] && sw.state[i] === 0) this.relocateMine(i);
    if (sw.mine[i]) return sw.state[i] === 1 ? null : this.explodeAt(s, i);
    if (sw.state[i] === 1) return this.chordAt(s, i);
    var self = this;
    this.revealSafeCell(i);
    var stack = sw.adj[i] === 0 ? [i] : [];
    while (stack.length) {
      var c2 = stack.pop();
      sw.neigh(c2, function (j) {
        if (self.revealSafeCell(j) && sw.adj[j] === 0) stack.push(j);
      });
    }
    return 'dig';
  };

  World.prototype.chordAt = function (s, i) {
    var sw = this.sweeper;
    var n = sw.adj[i];
    if (!n || sw.state[i] !== 1) return null;
    var flags = 0;
    sw.neigh(i, function (j) { if (sw.state[j] === 2) flags++; });
    if (flags !== n) return null;
    var boom = -1, got = 0;
    var self = this;
    sw.neigh(i, function (j) {
      if (sw.state[j] === 2) return;
      if (sw.mine[j]) { if (boom < 0 && sw.state[j] !== 1) boom = j; return; }
      if (self.revealSafeCell(j)) got++;
    });
    if (boom >= 0) {
      if (s.digsMade === 1) this.relocateMine(boom, i);   // first attempt: the chord stays safe
      else return this.explodeAt(s, boom);
    }
    return got > 0 ? 'chord' : null;
  };

  // Chain blast: the mine you hit goes off, neighbouring mines follow, and safe cells
  // around the blasts clear themselves. The digger dies — credited to the mine, not the wall.
  World.prototype.explodeAt = function (s, i) {
    var sw = this.sweeper;
    var queue = [i];
    var self = this;
    while (queue.length) {
      var c2 = queue.pop();
      if (!(sw.mine[c2] && sw.state[c2] !== 1)) continue;
      sw.state[c2] = 1;
      this.effects.push({ type: 'shock', x: sw.cx(c2), y: sw.cy(c2), r: sw.cell * 0.3, max: sw.cell * 3.4, t: 0 });
      sw.neigh(c2, function (j) {
        if (sw.mine[j]) queue.push(j);
        else self.revealSafeCell(j);
      });
    }
    this.killSnake(s, null, 'mine');
    return 'boom';
  };

  World.prototype.flagCell = function (s, x, y) {
    var sw = this.sweeper;
    var i = sw.at(x, y);
    if (i < 0) return null;
    if (sw.state[i] === 0) { sw.state[i] = 2; sw.flags++; return 'flag'; }
    if (sw.state[i] === 2) { sw.state[i] = 0; sw.flags--; return 'unflag'; }
    return null;
  };

  // ---------------------------------------------------------------- death
  World.prototype.killSnake = function (s, killer, cause) {
    if (s.dead) return;
    s.dead = true;

    // the body becomes food: every other point (every 4th when the field is already
    // crowded with pellets), keeping ~75% of the mass. The pellet count is capped
    // too: a fat death used to drop 450 pellets at once, and the field stayed
    // swollen for minutes after — every step rebuilds the food grid over all of
    // it, and every snake's eat scan walks it. Fewer, fatter pellets pay the
    // same ~75% (payout is divided by the count), up to the 6.0 clamp
    var pts = s.pts;
    var dense = this.food.length > CFG.food.target * 1.5;
    var stride = dense ? 4 : 2;
    if (stride < Math.ceil(pts.length / 120)) stride = Math.ceil(pts.length / 120);
    var payout = s.mass * 0.75 / Math.max(1, Math.floor(pts.length / stride));
    for (var i = 0; i < pts.length; i += stride) {
      this.spawnFood(pts[i].x, pts[i].y, clamp(payout, 1.0, 6.0), 5.2);
    }
    this.effects.push({ type: 'shock', x: s.x(), y: s.y(), r: s.r, max: s.r * 6 + 90, t: 0 });

    // Credit the kill even if the killer died in the same frame (mutual crash):
    // killers are collected from live snakes, so a dead killer here means a
    // mutual kill — not a wall death.
    if (killer && killer !== s) {
      killer.kills += 1;
      this.events.push({ type: 'kill', killer: killer.name, victim: s.name, killerId: killer.id, victimId: s.id, playerKill: killer.player, playerVictim: s.player });
    } else {
      var ev = { type: 'kill', killer: null, victim: s.name, victimId: s.id, playerVictim: s.player };
      if (cause) ev.cause = cause;   // 'mine' for a dig blast; a plain wall death has none
      this.events.push(ev);
    }
  };

  // ---------------------------------------------------------------- step
  World.prototype.step = function (dt) {
    this.time += dt;
    var i, s;

    // --- sync foodGrid only if external code (tests/benches) mutated food[] directly;
    // normal gameplay maintains foodGrid incrementally on spawn/eat/magnet-move
    if (this.food.length !== this._foodCount) this.rebuildFoodGrid();
    this.compactFood();

    // --- steering + movement
    for (i = 0; i < this.snakes.length; i++) {
      s = this.snakes[i];
      if (s.dead) continue;
      if (s.grace > 0) s.grace -= dt;

      if (s.bot) {
        s.think -= dt;
        if (s.think <= 0) { steerBot(this, s); s.think = 0.05 + Math.random() * 0.05; }
      }

      // turning is limited, and big snakes turn slowly
      var maxTurn = massToTurn(s.mass, this.diffCfg.turnMul) * dt;
      var want = normAngle(s.aim - s.angle);
      s.angle = normAngle(s.angle + clamp(want, -maxTurn, maxTurn));

      var boosting = s.boost && s.mass > CFG.snake.boostMinMass;
      var v = s.speed * (boosting ? CFG.snake.boostMul : 1);
      var hp = s.pts[0];
      hp.px = hp.x;
      hp.py = hp.y;
      hp.x += Math.cos(s.angle) * v * dt;
      hp.y += Math.sin(s.angle) * v * dt;

      if (boosting) {
        var burn = CFG.snake.boostDrain * dt * (0.6 + s.r * 0.03);
        s.mass -= burn;
        s.score -= burn;   // boosting burns your length — the length stat must shrink too
        if (s.mass < CFG.snake.boostMinMass) s.boost = false;
      }

      moveBody(s, s.reach || 0);
      this.growBody(s, boosting, dt);
      this.eatFood(s, dt);
    }

    // --- index every body point (every 2nd point is dense enough)
    this.rebuildSegGrid();
    var sg = this.segGrid, sgSpan = sg.span, sgInv = sg.inv, sgBias = sg.bias, sgCells = sg.cells;

    // --- collisions
    var doomed = this._doomed;
    doomed.length = 0;
    for (i = 0; i < this.snakes.length; i++) {
      s = this.snakes[i];
      if (s.dead || s.grace > 0) continue;

      var hx = s.x(), hy = s.y();

      // the wall kills
      var wall = this.radius - s.r;
      if (hx * hx + hy * hy > wall * wall) { doomed.push(s, null); continue; }

      // squared-distance touch test: forgiving, only a real touch counts, and
      // grazing a tail tip is safe — no sqrt anywhere in this scan
      var hit = null, hitD2 = Infinity;
      var soft = s.r * 0.55;
      var cr = s.r + 40;
      var cx0 = ((hx - cr + sgBias) * sgInv) | 0, cx1 = ((hx + cr + sgBias) * sgInv) | 0;
      var cy0 = ((hy - cr + sgBias) * sgInv) | 0, cy1 = ((hy + cr + sgBias) * sgInv) | 0;
      if (cx0 < 0) cx0 = 0; if (cx1 >= sgSpan) cx1 = sgSpan - 1;
      if (cy0 < 0) cy0 = 0; if (cy1 >= sgSpan) cy1 = sgSpan - 1;
      for (var cy = cy0; cy <= cy1; cy++) {
        var crow = cy * sgSpan;
        for (var cx = cx0; cx <= cx1; cx++) {
          var cb = sgCells[crow + cx];
          if (!cb) continue;
          for (var cbi = 0, cbl = cb.length; cbi < cbl; cbi++) {
            var it2 = cb[cbi];
            if (it2.owner === s) continue;
            var dx2 = it2.x - hx, dy2 = it2.y - hy;
            var d2c = dx2 * dx2 + dy2 * dy2;
            var need2 = it2.r + soft;
            if (d2c < need2 * need2 && d2c < hitD2) { hitD2 = d2c; hit = it2; }
          }
        }
      }
      if (hit) {
        doomed.push(s, hit.owner);
        if (hit.idx === 0 && hit.owner.grace <= 0) doomed.push(hit.owner, s);   // head-to-head: both lose
      }
    }

    // --- resolve
    for (i = 0; i < doomed.length; i += 2) this.killSnake(doomed[i], doomed[i + 1]);

    // --- keep the field stocked
    var deficit = CFG.food.target - this.food.length;
    for (i = 0; i < Math.min(deficit, 26); i++) this.spawnFood();

    // --- effects
    for (i = this.effects.length - 1; i >= 0; i--) {
      var e = this.effects[i];
      e.t += dt;
      if (e.t > 0.7) this.effects.splice(i, 1);
    }

    // --- repopulate
    var alive = 0;
    for (i = 0; i < this.snakes.length; i++) if (!this.snakes[i].dead) alive++;
    if (alive < this.diffCfg.bots) {
      for (i = 0; i < 2 && alive + i < this.diffCfg.bots; i++) this.spawnSnake({});
    }
    // drop corpses from the list in place (zero allocation) while keeping the dead player
    if (this.snakes.length > this.diffCfg.bots + 24) {
      var wIdx = 0;
      for (i = 0; i < this.snakes.length; i++) {
        var sk = this.snakes[i];
        if (!sk.dead || sk.player) this.snakes[wIdx++] = sk;
      }
      this.snakes.length = wIdx;
    }
  };

  // ---------------------------------------------------------------- views
  World.prototype.rank = function (s) {
    if (!s || s.dead) {
      var cnt = 0;
      for (var k = 0; k < this.snakes.length; k++) if (!this.snakes[k].dead) cnt++;
      return cnt + 1;
    }
    var n = 1;
    for (var i = 0; i < this.snakes.length; i++) {
      var o = this.snakes[i];
      if (o.dead || o === s) continue;
      if (o.mass > s.mass) n++;
    }
    return n;
  };

  World.prototype.leaderboard = function (n) {
    var alive = this._alive;
    alive.length = 0;
    for (var i = 0; i < this.snakes.length; i++) {
      if (!this.snakes[i].dead) alive.push(this.snakes[i]);
    }
    alive.sort(byMassDesc);
    var lim = Math.min(n || 10, alive.length);
    var out = new Array(lim);
    for (var j = 0; j < lim; j++) {
      var x = alive[j];
      out[j] = { id: x.id, name: x.name, mass: Math.round(x.mass), player: x.player, skin: x.skin };
    }
    return out;
  };

  global.Mineserpent = {
    CFG: CFG,
    SKINS: SKINS,
    DIFFICULTY: DIFFICULTY,
    World: World,
    Snake: Snake,
    massToSegs: massToSegs,
    massToRadius: massToRadius,
    massToSpeed: massToSpeed
  };
})(typeof window !== 'undefined' ? window : globalThis);
