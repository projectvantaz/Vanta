/* Vanta's Profile — glitch typing/deletion driver for the profile name. */
(function () {
  'use strict';

  function boot() {
    var Core = window.VantaCore;
    var h1 = document.getElementById('profileName');
    var textEl = document.getElementById('heroNameText');
    if (!Core || !h1 || !textEl || typeof Core.createNameGlitchEngine !== 'function') return;

    var target = h1.getAttribute('data-text') || 'Vanta';
    h1.setAttribute('aria-label', target);

    var motionQuery = null;
    try {
      motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    } catch (_) {
      motionQuery = null;
    }

    var reducedMotion = !!(motionQuery && motionQuery.matches);
    var timer = null;
    var stopped = false;
    var engine = Core.createNameGlitchEngine(target, Math.random);
    var currentPhase = 'hold';
    var glitching = false;

    function renderFrame(text, phase, isGlitch) {
      if (textEl.textContent !== text) textEl.textContent = text;
      currentPhase = phase;
      glitching = !!isGlitch;
      h1.setAttribute('data-phase', phase);
      h1.classList.toggle('is-glitching', glitching);
    }

    function settleReduced() {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      renderFrame(target, 'hold', false);
    }

    function step() {
      timer = null;
      if (stopped || reducedMotion || document.hidden) return;
      var frame = engine.next();
      renderFrame(frame.text, frame.phase, frame.glitch);
      timer = window.setTimeout(step, frame.delayMs);
    }

    function scheduleNextFromVisible() {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      if (!reducedMotion && !stopped && !document.hidden) {
        timer = window.setTimeout(step, 60);
      }
    }

    function onMotionChange() {
      reducedMotion = !!(motionQuery && motionQuery.matches);
      if (reducedMotion) {
        settleReduced();
      } else {
        engine = Core.createNameGlitchEngine(target, Math.random);
        scheduleNextFromVisible();
      }
    }

    if (motionQuery) {
      if (typeof motionQuery.addEventListener === 'function') {
        motionQuery.addEventListener('change', onMotionChange);
      } else if (typeof motionQuery.addListener === 'function') {
        motionQuery.addListener(onMotionChange);
      }
    }

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (timer !== null) {
          window.clearTimeout(timer);
          timer = null;
        }
      } else if (!reducedMotion && !stopped) {
        scheduleNextFromVisible();
      }
    });

    if (reducedMotion) {
      settleReduced();
    } else {
      // First engine frame is the clean initial hold of `target` (1800ms) before deletion-glitch starts.
      step();
    }

    window.VantaName = {
      target: target,
      getState: function () {
        return {
          text: textEl.textContent,
          ariaLabel: h1.getAttribute('aria-label'),
          target: target,
          phase: currentPhase,
          glitching: glitching,
          reducedMotion: reducedMotion,
          running: timer !== null && !reducedMotion && !stopped
        };
      },
      restart: function () {
        if (reducedMotion) { settleReduced(); return; }
        engine = Core.createNameGlitchEngine(target, Math.random);
        if (timer !== null) window.clearTimeout(timer);
        step();
      }
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
