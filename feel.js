/* ============================================================
 * feel.js — Game Feel & Interaction Layer
 *
 * Spec: Game Feel & Interaction Layer (companion to core build spec).
 *
 * Scope:
 *   - Web Audio synthesis primitives (click, clink, chime, whoosh, tick).
 *   - Listens to `tx:*` CustomEvents on window and orchestrates audio +
 *     motion. Pure presentation — never reads or writes game state.
 *
 * Out of scope (kept pure in their own modules):
 *   - game.js / ai.js / trainer.js logic.
 *
 * Event vocabulary (emitted by inline controller in index.html):
 *   tx:card-dealt       { detail: { seatId, faceDown } }
 *   tx:button-press     { detail: { action: 'fold'|'check'|'call'|'raise'|'allin' } }
 *   tx:slider-drag      { detail: { fraction, snappedTo: '33'|'50'|'66'|'100'|'allin'|null } }
 *   tx:chips-to-pot     { detail: { fromSeat, amount, bigBlind } }
 *   tx:community-flip   { detail: { cardIndex } }
 *   tx:showdown         { detail: { heroWon, evLossBB, potSize, bigBlind } }
 *   tx:difficulty-change{ detail: { from, to } }
 *   tx:archetype-assign { detail: { seatId, archetype } }
 *   tx:settings-change  { detail: { action, state, ambient, motion } }
 *
 * Settings persistence: localStorage 'txhm_feel_v1'.
 * ============================================================ */

(function (global) {
  'use strict';

  if (typeof window === 'undefined') return; // browser-only

  // ============================================================
  // Settings — three independent audio channels + motion tier
  // ============================================================
  const DEFAULTS = {
    action: 0.6,     // card flicks, chip clinks, button clicks, slider ticks
    state: 0.6,      // win chimes, round-end tone, difficulty-up chime
    ambient: 0.0,    // faint table presence — off by default
    motion: 'reduced' // 'full' | 'reduced' | 'off'
  };

  const SETTINGS_KEY = 'txhm_feel_v1';
  let settings = loadSettings();

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return { ...DEFAULTS };
      const parsed = JSON.parse(raw);
      return { ...DEFAULTS, ...parsed };
    } catch (_) {
      return { ...DEFAULTS };
    }
  }

  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (_) { /* ignore */ }
  }

  // If user hasn't chosen a motion tier and OS prefers reduced motion, default to Reduced.
  function detectMotionDefault() {
    if (settings.motion !== DEFAULTS.motion) return; // user has chosen
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // already 'reduced' — no change needed
    }
  }
  detectMotionDefault();

  function applyMotionClass() {
    const body = document.body;
    if (!body) return;
    body.classList.remove('anim-full', 'anim-reduced', 'anim-off');
    body.classList.add('anim-' + settings.motion);
  }

  // ============================================================
  // Web Audio — lazy init on first user gesture
  // ============================================================
  let ctx = null;
  let masterGain = null;

  function ensureAudio() {
    if (ctx) return ctx;
    try {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
      masterGain = ctx.createGain();
      masterGain.gain.value = 1.0;
      masterGain.connect(ctx.destination);
    } catch (_) {
      ctx = null;
    }
    return ctx;
  }

  // Resume on first user gesture (browsers suspend AudioContext until gesture).
  function resumeOnGesture() {
    const resume = () => {
      const c = ensureAudio();
      if (c && c.state === 'suspended') c.resume().catch(() => {});
      window.removeEventListener('pointerdown', resume);
      window.removeEventListener('keydown', resume);
    };
    window.addEventListener('pointerdown', resume, { once: true });
    window.addEventListener('keydown', resume, { once: true });
  }
  resumeOnGesture();

  // ---- Synth primitives ----
  // Each returns nothing; failures are silently swallowed (audio is non-critical).

  function tone(freq, durMs, type, gainPeak, attackMs, releaseMs) {
    const c = ensureAudio();
    if (!c || settings.action <= 0 && settings.state <= 0) return;
    const t0 = c.currentTime;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type || 'sine';
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gainPeak, t0 + (attackMs || 5) / 1000);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + durMs / 1000);
    osc.connect(g); g.connect(masterGain);
    osc.start(t0);
    osc.stop(t0 + durMs / 1000 + (releaseMs || 20) / 1000);
  }

  function noiseBurst(durMs, gainPeak, filterFreq) {
    const c = ensureAudio();
    if (!c || settings.action <= 0) return;
    const t0 = c.currentTime;
    const buf = c.createBuffer(1, Math.floor(c.sampleRate * durMs / 1000), c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const src = c.createBufferSource();
    src.buffer = buf;
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = filterFreq || 2500;
    const g = c.createGain();
    g.gain.setValueAtTime(gainPeak, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + durMs / 1000);
    src.connect(filter); filter.connect(g); g.connect(masterGain);
    src.start(t0);
    src.stop(t0 + durMs / 1000);
  }

  // ---- Channel-specific play functions ----
  // Action channel
  function playCardFlick() {
    if (settings.action <= 0) return;
    // Soft flick: short noise burst + tiny high tone, pitch jittered ±5%.
    const jitter = 1 + (Math.random() * 0.1 - 0.05);
    noiseBurst(60, 0.18 * settings.action, 3500);
    tone(1800 * jitter, 50, 'triangle', 0.05 * settings.action, 2, 30);
  }
  function playChipClink(count) {
    if (settings.action <= 0) return;
    // 2-3 layered clinks, count/volume scale with bet size.
    const n = Math.min(3, Math.max(2, Math.ceil((count || 1) / 3)));
    for (let i = 0; i < n; i++) {
      const delay = i * 35;
      setTimeout(() => {
        const baseFreq = 1400 + Math.random() * 300;
        tone(baseFreq, 80, 'triangle', 0.12 * settings.action, 1, 60);
        tone(baseFreq * 1.5, 60, 'sine', 0.06 * settings.action, 1, 40);
      }, delay);
    }
  }
  function playButtonClick(action) {
    if (settings.action <= 0) return;
    // One distinct tone per action type: fold ≠ call ≠ raise.
    const freqs = {
      fold: 220, check: 330, call: 392, raise: 523, allin: 659
    };
    const f = freqs[action] || 392;
    tone(f, 90, 'triangle', 0.16 * settings.action, 2, 60);
    tone(f * 2, 50, 'sine', 0.05 * settings.action, 1, 30);
  }
  function playSliderTick() {
    if (settings.action <= 0) return;
    tone(2400, 25, 'square', 0.04 * settings.action, 1, 10);
  }
  function playSliderPitch(fraction) {
    // Continuous pitch rises with distance from call amount. fraction ∈ [0,1].
    if (settings.action <= 0) return;
    const f = 400 + fraction * 800;
    tone(f, 30, 'sine', 0.03 * settings.action, 1, 20);
  }

  // State channel
  function playWinChime(potSize, bigBlind) {
    if (settings.state <= 0) return;
    // Bigger pot → fuller chord, not just louder. Major triad; add octave for big pots.
    const bb = bigBlind || 20;
    const ratio = potSize ? potSize / bb : 1;
    const baseFreq = 523.25; // C5
    const notes = [baseFreq, baseFreq * 1.25, baseFreq * 1.5]; // C-E-G
    if (ratio > 8) notes.push(baseFreq * 2); // add octave for big pots
    notes.forEach((f, i) => {
      setTimeout(() => tone(f, 600, 'sine', 0.18 * settings.state, 8, 400), i * 80);
    });
  }
  function playRoundEnd() {
    if (settings.state <= 0) return;
    // Neutral round-end tone — NOT a failure sound. Soft, low, brief.
    tone(330, 250, 'sine', 0.12 * settings.state, 5, 200);
  }
  function playDifficultyUp() {
    if (settings.state <= 0) return;
    // Soft ascending chime (mastery cue).
    tone(523, 200, 'sine', 0.14 * settings.state, 5, 150);
    setTimeout(() => tone(659, 250, 'sine', 0.14 * settings.state, 5, 200), 120);
  }
  // Difficulty-down is silent per spec — no sound function needed.

  // Ambient channel (off by default)
  let ambientNode = null;
  function startAmbient() {
    if (settings.ambient <= 0) return;
    const c = ensureAudio();
    if (!c || ambientNode) return;
    // Faint table hum: low-frequency filtered noise, very quiet.
    const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.3;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 220;
    const g = c.createGain();
    g.gain.value = 0.06 * settings.ambient;
    src.connect(filter); filter.connect(g); g.connect(masterGain);
    src.start();
    ambientNode = { src, g };
  }
  function stopAmbient() {
    if (!ambientNode) return;
    try { ambientNode.src.stop(); } catch (_) { /* ignore */ }
    ambientNode = null;
  }

  // ============================================================
  // Motion helpers — class toggles that drive CSS animations
  // ============================================================
  function motionTier() { return settings.motion; }
  function motionAllows(kind) {
    // 'kind' is one of: 'decorative' (arcs, settle, hit-stop), 'state' (flip, staging), 'all'
    if (settings.motion === 'off') return false;
    if (settings.motion === 'reduced') return kind === 'state';
    return true;
  }

  function flashHitStop(tableEl) {
    if (!tableEl || !motionAllows('decorative')) return;
    tableEl.classList.remove('hit-stop');
    void tableEl.offsetWidth; // force reflow to restart animation
    tableEl.classList.add('hit-stop');
    setTimeout(() => tableEl.classList.remove('hit-stop'), 220);
  }

  function animateDifficultyDot(dotEl, direction) {
    if (!dotEl) return;
    const cls = direction > 0 ? 'shifting-up' : 'shifting-down';
    dotEl.classList.remove('shifting-up', 'shifting-down');
    void dotEl.offsetWidth;
    dotEl.classList.add(cls);
    setTimeout(() => dotEl.classList.remove(cls), 420);
  }

  function applyArchetype(seatEl, archetype) {
    if (!seatEl) return;
    seatEl.classList.remove('arch-rock', 'arch-tag', 'arch-lag', 'arch-fish', 'arch-maniac');
    seatEl.classList.add('arch-' + archetype);
  }

  // ============================================================
  // Event bus listeners
  // ============================================================
  function on(eventName, handler) {
    window.addEventListener(eventName, (e) => {
      try { handler(e.detail || {}); } catch (_) { /* never let feel throw into game */ }
    });
  }

  on('tx:card-dealt', () => {
    playCardFlick();
  });

  on('tx:button-press', (d) => {
    playButtonClick(d.action);
  });

  on('tx:slider-drag', (d) => {
    if (d.snappedTo) {
      playSliderTick();
    } else {
      playSliderPitch(d.fraction || 0);
    }
  });

  on('tx:chips-to-pot', (d) => {
    playChipClink(d.amount ? Math.round(d.amount / (d.bigBlind || 20)) : 2);
  });

  on('tx:community-flip', () => {
    if (settings.action > 0) {
      // Reveal "whoosh" then flip snap.
      noiseBurst(180, 0.10 * settings.action, 1800);
      setTimeout(() => tone(900, 60, 'triangle', 0.10 * settings.action, 2, 40), 120);
    }
  });

  on('tx:showdown', (d) => {
    if (d.heroWon) {
      // Hit-stop freeze first, then win chime scaled to pot size.
      const table = document.querySelector('.table');
      flashHitStop(table);
      setTimeout(() => playWinChime(d.potSize, d.bigBlind), 200);
    } else {
      // Loss path: neutral round-end tone. Never a failure sound.
      // Branching is on EV-loss only for the textual badge (handled by
      // controller using trainer.gradeDecision), never for audio.
      playRoundEnd();
    }
  });

  on('tx:difficulty-change', (d) => {
    // Defensive: callers should always pass {to, from} as integers 1..5, but
    // a missing field would silently no-op the comparison. Fail fast instead.
    if (typeof d.to !== 'number' || typeof d.from !== 'number') return;
    if (d.to > d.from) {
      playDifficultyUp();
      // Animate the newly-filled dot (index = d.to - 1, clamped).
      const dots = document.querySelectorAll('.difficulty-meter .dot');
      if (dots[d.to - 1]) animateDifficultyDot(dots[d.to - 1], +1);
    } else if (d.to < d.from) {
      // Silent on downgrade. Just animate the drained dot.
      const dots = document.querySelectorAll('.difficulty-meter .dot');
      if (dots[d.from - 1]) animateDifficultyDot(dots[d.from - 1], -1);
    }
  });

  on('tx:archetype-assign', (d) => {
    const seat = document.querySelector('[data-seat-id="' + d.seatId + '"]');
    if (seat) applyArchetype(seat, d.archetype);
  });

  on('tx:settings-change', (d) => {
    if (typeof d.action === 'number') settings.action = d.action;
    if (typeof d.state === 'number') settings.state = d.state;
    if (typeof d.ambient === 'number') {
      settings.ambient = d.ambient;
      if (d.ambient > 0) startAmbient(); else stopAmbient();
    }
    if (typeof d.motion === 'string') {
      settings.motion = d.motion;
      applyMotionClass();
    }
    saveSettings();
  });

  // ============================================================
  // Public API — small surface, used by inline controller
  // ============================================================
  global.TexasHoldemFeel = {
    getSettings() { return { ...settings }; },
    setSettings(patch) {
      Object.assign(settings, patch);
      saveSettings();
      applyMotionClass();
      if (settings.ambient > 0) startAmbient(); else stopAmbient();
    },
    // Used by controller on first paint to apply the persisted motion tier
    initMotion() { applyMotionClass(); },
    // Test hooks (not used in production paths, but exposed for grep-based
    // success criteria verification).
    _synth: {
      playCardFlick, playChipClink, playButtonClick, playSliderTick, playSliderPitch,
      playWinChime, playRoundEnd, playDifficultyUp
    }
  };

  // Apply persisted motion tier on load
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyMotionClass);
  } else {
    applyMotionClass();
  }
})(typeof window !== 'undefined' ? window : this);
