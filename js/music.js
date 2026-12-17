/* Mineserpent — background music.
 * Plain HTMLAudioElement on purpose: file:// pages can play local media, but they
 * cannot fetch it into WebAudio, so the graph-based route would break "just open
 * index.html". Volume ramps are done in JS.
 */
(function (global) {
  'use strict';

  // Variant without the horn-like lead voice, electronic kit (--soft-kit), kit ~2 dB
  // down, hats ~4 dB down
  // (tools/make_track.py --no-lead --soft-kit --drums 0.8 --hats 0.62 --out neon-drift-leadless);
  // the original pair stays on disk as the fallback if the variant is missing.
  var FILES = ['audio/neon-drift-leadless.ogg', 'audio/neon-drift-leadless.mp3',
               'audio/neon-drift.ogg', 'audio/neon-drift.mp3'];
  // The file is mastered with 4.4 dB of true-peak headroom (see tools/make_track.py), so
  // this number is higher than the peak amplitude suggests: 0.70 * 0.605 peaks at 0.42,
  // which leaves the gameplay sounds sitting on top of the music instead of fighting it.
  var LEVEL = 0.70;                       // music sits under the gameplay sounds
  var DUCK = 0.35;                        // ...and drops out of the way when you die

  var el = null;
  var fileIndex = 0;
  var enabled = true;
  var ducked = false;
  var want = 0;
  var ramp = 0;
  var pending = false;
  var from = 0;
  var t0 = 0;
  var dur = 2000;
  var lastWritten = 0;

  function goal() {
    return enabled ? LEVEL * (ducked ? DUCK : 1) : 0;
  }
  // the interval stops once a ramp settles, so anything that moves the goal has to
  // wake it: this is the whole difference between "quiet" and "not decoding, not
  // writing volume, and not holding a timer"
  function wake() {
    if (goal() !== want) ensureRamp();
  }

  function setGoal() {
    var g = goal();
    if (g === ramp) return;
    from = ramp;
    t0 = performance.now();
    // fade in slowly from silence, duck fast, fade out in between
    dur = g === 0 ? 900 : (from <= 0.001 ? 2000 : 500);
  }

  function step() {
    if (!el) { stopRamp(); return; }   // nothing to fade: do not hold a timer
    var g = goal();
    if (g !== want) { want = g; setGoal(); }
    var p = dur > 0 ? Math.min(1, (performance.now() - t0) / dur) : 1;
    ramp = from + (want - from) * p;
    var v = Math.max(0, Math.min(1, ramp));
    // the volume setter is a media-stack call and this used to run 16.7 times a
    // second forever, long after the ramp had settled and even with the music off
    if (v !== lastWritten) { el.volume = v; lastWritten = v; }
    if (p < 1) return;
    stopRamp();
    // faded to nothing: stop the element, so a disabled or ducked-to-zero track
    // stops decoding and buffering ahead; play() resumes from where it paused
    if (want <= 0 && !el.paused) { el.pause(); ramp = 0; }
  }
  function stopRamp() {
    if (!global.__mineserpentMusicRamp) return;
    global.clearInterval(global.__mineserpentMusicRamp);
    global.__mineserpentMusicRamp = null;
  }
  // the ramp only lives while something is moving: a goal change or a start wakes it
  function ensureRamp() {
    if (global.__mineserpentMusicRamp) return;
    global.__mineserpentMusicRamp = global.setInterval(step, 60);
  }

  function build(src) {
    var a = new Audio();
    a.src = src;
    a.loop = true;
    a.preload = 'auto';
    a.volume = 0;
    a.addEventListener('error', function () {
      fileIndex++;
      if (fileIndex < FILES.length) {
        el = build(FILES[fileIndex]);
        if (pending) start();
      }
    });
    return a;
  }

  function start() {
    if (!el) el = build(FILES[fileIndex]);
    pending = true;
    // only fetch when there is nothing buffered, and only when the track is wanted:
    // load() would restart the song from bar 1, and an off track has no reason to
    // be downloaded at all — playIt() will load it on demand if it is ever turned on
    if (enabled && el.readyState < 2) el.load();
    playIt();                              // load() would restart the song from bar 1
    // the volume is already at goal through a respawn, so only a goal that moved
    // needs the ramp put back
    wake();
  }

  // play() under an autoplay policy hands back a rejected promise: the first real
  // gesture resumes it. Both the boot and a mid-session re-enable need that, and a
  // deliberate off must not be undone by the next tap
  function playIt() {
    if (!el || !enabled) return;
    var p = el.play();
    if (p && p.catch) {
      p.catch(function () {
        global.addEventListener('pointerdown', resumeOnce, { once: true });
        global.addEventListener('keydown', resumeOnce, { once: true });
      });
    }
  }
  function resumeOnce() {
    if (el && enabled && el.paused) playIt();
  }

  function duck(on) {
    ducked = !!on;
    wake();
  }

  function setEnabled(on) {
    enabled = !!on;
    try {
      global.localStorage.setItem('mineserpent.music', enabled ? 'on' : 'off');
    } catch (e) { /* private mode: the toggle still works for this session */ }
    // off means off: the element stops, so nothing decodes or buffers for an
    // unheard track. The pause belongs at the end of the fade, not at the click:
    // step() stops the element once the ramp reaches 0, so the click still sounds
    // like a fade. Re-enabling has to unpause before the ramp climbs, or a paused
    // element would hold a nonzero volume and stay silent
    if (el && enabled && el.paused) playIt();
    wake();
  }

  function isEnabled() { return enabled; }

  function loadPreference() {
    try {
      enabled = global.localStorage.getItem('mineserpent.music') !== 'off';
    } catch (e) { enabled = true; }
  }

  global.MineserpentMusic = {
    start: start,
    duck: duck,
    setEnabled: setEnabled,
    isEnabled: isEnabled,
    loadPreference: loadPreference,
    // test/QA view of the real element state
    probe: function () {
      return el ? {
        volume: +el.volume.toFixed(3), paused: el.paused, time: +el.currentTime.toFixed(2),
        ready: el.readyState, src: el.src.split('/').pop(), ramp: +ramp.toFixed(3),
        ducked: ducked, enabled: enabled
      } : null;
    },
    title: 'Neon Drift',
    by: 'Mineserpent (synthesized in tools/make_track.py)'
  };
})(typeof window !== 'undefined' ? window : globalThis);
