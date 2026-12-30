/* Vanta's Profile — dual-video crossfade, sequential audio crossfade, clock & media dock controller. */
(function () {
  'use strict';

  var Core = window.VantaCore;
  if (!Core) return;

  var STORAGE_MUSIC = 'vanta.music';
  var STORAGE_VOLUME = 'vanta.volume';
  var STORAGE_MUTED = 'vanta.muted';
  var HISTORY_LIMIT = 120;

  function storageGet(key) {
    try {
      return window.sessionStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      window.sessionStorage.setItem(key, value);
    } catch (_) {
      /* sessionStorage unavailable (private mode / policy); state still works in memory */
    }
  }

  function boot() {
    var site = window.__VANTA_SITE__ || {};
    var config = site.config || {};
    var switchIntervalMs = Number(config.switch_interval_ms) > 0 ? Number(config.switch_interval_ms) : 16000;
    var crossfadeMs = Number(config.crossfade_ms) > 0 ? Number(config.crossfade_ms) : 1600;
    var defaultVolumePct = Core.clamp(Number(config.default_volume != null ? config.default_volume : 65), 0, 100);

    var SOURCES = [];
    if (Array.isArray(site.videos)) {
      for (var i = 0; i < site.videos.length; i++) {
        var item = site.videos[i];
        if (item && typeof item.src === 'string' && item.src) {
          SOURCES.push({
            id: typeof item.id === 'string' ? item.id : 'scene-' + (i + 1),
            src: item.src,
            label: typeof item.label === 'string' ? item.label : 'Scene ' + (i + 1)
          });
        }
      }
    }

    var videoA = document.getElementById('videoA');
    var videoB = document.getElementById('videoB');
    var clockTimeEl = document.getElementById('clockTime');
    var clockDateEl = document.getElementById('clockDate');
    var clockWidgetEl = document.getElementById('clockWidget');
    var musicToggleEl = document.getElementById('musicToggle');
    var musicStateEl = document.getElementById('musicState');
    var muteBtnEl = document.getElementById('muteBtn');
    var volumeSliderEl = document.getElementById('volumeSlider');
    var volumeValueEl = document.getElementById('volumeValue');
    var sceneCountEl = document.getElementById('sceneCount');
    var nextSceneBtnEl = document.getElementById('nextSceneBtn');
    var sceneProgressEl = document.getElementById('sceneProgress');
    var audioLiveEl = document.getElementById('audioLive');

    if (!videoA || !videoB || !musicToggleEl || !volumeSliderEl) return;

    var layers = [videoA, videoB];
    document.documentElement.style.setProperty('--fade-ms', crossfadeMs + 'ms');

    if (SOURCES.length === 0) {
      var attrSrc = videoA.getAttribute('src') || '/videos/scene-01.mp4';
      SOURCES.push({ id: 'scene-01', src: attrSrc, label: 'Scene 01' });
    }

    var bag = new Core.ShuffleBag(SOURCES);

    /* ---------- Persistent audio + motion state ---------- */

    var savedMusic = storageGet(STORAGE_MUSIC);
    var musicWanted = savedMusic === '1';
    var muted = storageGet(STORAGE_MUTED) === '1';

    var savedVolumeRaw = storageGet(STORAGE_VOLUME);
    var volume = defaultVolumePct / 100;
    if (savedVolumeRaw !== null && savedVolumeRaw !== '') {
      var parsedVol = parseFloat(savedVolumeRaw);
      if (isFinite(parsedVol)) volume = Core.clamp(parsedVol, 0, 1);
    }
    var lastNonZeroVolume = volume > 0 ? volume : defaultVolumePct / 100 || 0.65;

    var motionQuery = null;
    try {
      motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    } catch (_) {
      motionQuery = null;
    }
    var reducedMotion = !!(motionQuery && motionQuery.matches);
    document.body.classList.toggle('reduced-motion', reducedMotion);
    document.documentElement.classList.toggle('reduced-motion', reducedMotion);

    /* ---------- Web Audio graph state ---------- */

    var ctx = null;
    var masterGain = null;
    var analyser = null;
    var freqData = null;
    var lastEnergy = 0;
    var lastEnergyAt = 0;
    var layerGains = [null, null];
    var sourceNodes = [null, null];
    var webAudio = false;
    var audioGraphAttempted = false;

    function effectiveVolume() {
      return muted ? 0 : volume;
    }

    function targetMasterLevel() {
      if (!musicWanted) return 0;
      return Core.volumeToGain(effectiveVolume());
    }

    function isEffectivelyAudible() {
      return musicWanted && !muted && volume > 0;
    }

    function safePlay(video) {
      try {
        var p = video.play();
        if (p && typeof p.catch === 'function') {
          p.catch(function () {
            /* Autoplay policy can reject unmuted play outside a gesture; retry muted for visuals. */
            if (!webAudio) {
              try {
                video.muted = true;
                var retry = video.play();
                if (retry && typeof retry.catch === 'function') retry.catch(function () {});
              } catch (_) {}
            }
          });
        }
      } catch (_) {}
    }

    function rampParam(param, value, seconds) {
      if (!ctx || !param) return;
      var now = ctx.currentTime;
      try {
        param.cancelScheduledValues(now);
        param.setValueAtTime(param.value, now);
        param.linearRampToValueAtTime(value, now + Math.max(0.01, seconds));
      } catch (_) {
        try { param.value = value; } catch (__) {}
      }
    }

    function applyMasterGain(seconds) {
      if (webAudio && masterGain && ctx) {
        rampParam(masterGain.gain, targetMasterLevel(), seconds == null ? 0.4 : seconds);
      }
    }

    function applyFallbackLayerAudio() {
      if (webAudio) return;
      for (var i = 0; i < 2; i++) {
        var v = layers[i];
        var isActiveVisual = !transitioning ? (i === activeLayer) : (i === transitionFrom);
        if (!isActiveVisual && !transitioning) {
          v.muted = true;
          v.volume = 0;
        } else if (!transitioning) {
          v.muted = !isEffectivelyAudible();
          v.volume = isEffectivelyAudible() ? Core.volumeToGain(volume) : 0;
        }
      }
    }

    function ensureAudioGraph() {
      if (webAudio && ctx) {
        if (ctx.state === 'suspended') {
          try { ctx.resume().catch(function () {}); } catch (_) {}
        }
        return true;
      }
      if (audioGraphAttempted && !webAudio) return false;
      audioGraphAttempted = true;

      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) {
        audioGraphAttempted = false;
        return false;
      }

      try {
        var nextCtx = new AC();
        var nextMaster = nextCtx.createGain();
        var nextAnalyser = nextCtx.createAnalyser();
        nextAnalyser.fftSize = 64;
        nextAnalyser.smoothingTimeConstant = 0.8;
        nextMaster.gain.value = 0;
        nextMaster.connect(nextAnalyser);
        nextAnalyser.connect(nextCtx.destination);

        var nextSources = [
          nextCtx.createMediaElementSource(videoA),
          nextCtx.createMediaElementSource(videoB)
        ];
        var nextLayerGains = [nextCtx.createGain(), nextCtx.createGain()];
        for (var i = 0; i < 2; i++) {
          nextLayerGains[i].gain.value = 0;
          nextSources[i].connect(nextLayerGains[i]);
          nextLayerGains[i].connect(nextMaster);
        }

        ctx = nextCtx;
        masterGain = nextMaster;
        analyser = nextAnalyser;
        freqData = new Uint8Array(nextAnalyser.frequencyBinCount);
        sourceNodes = nextSources;
        layerGains = nextLayerGains;
        webAudio = true;

        for (var j = 0; j < 2; j++) {
          layers[j].muted = false;
          layers[j].volume = 1;
        }
        if (layerGains[activeLayer]) layerGains[activeLayer].gain.value = 1;
        if (ctx.state === 'suspended') {
          try { ctx.resume().catch(function () {}); } catch (_) {}
        }
        return true;
      } catch (_) {
        webAudio = false;
        ctx = null;
        masterGain = null;
        analyser = null;
        freqData = null;
        layerGains = [null, null];
        sourceNodes = [null, null];
        for (var k = 0; k < 2; k++) layers[k].muted = true;
        return false;
      }
    }

    /* ---------- Clock (HH:MM:SS + date, aligned to wall-clock second) ---------- */

    var clockTimer = null;

    function renderClock() {
      var now = new Date();
      var t = Core.formatClockTime(now);
      var d = Core.formatClockDate(now);
      if (clockTimeEl.textContent !== t) clockTimeEl.textContent = t;
      if (clockDateEl.textContent !== d) clockDateEl.textContent = d;
      clockTimeEl.setAttribute('datetime', Core.toLocalIso(now));
      if (clockWidgetEl) clockWidgetEl.setAttribute('aria-label', 'Local time ' + t + ', ' + d);
      if (clockTimer !== null) {
        window.clearTimeout(clockTimer);
        clockTimer = null;
      }
      clockTimer = window.setTimeout(renderClock, Core.nextSecondDelay(Date.now()));
    }

    /* ---------- Scene playback & sequential audio crossfade ---------- */

    var activeLayer = 0;
    var transitionFrom = -1;
    var transitionTo = -1;
    var transitioning = false;
    var switchToken = 0;
    var pendingManual = false;
    var transitionTimer = null;
    var fadeStartMs = 0;
    var fadeDurationMs = crossfadeMs;

    var currentTrack = null;
    var playHistory = [];
    var sceneElapsedMs = 0;
    var lastProgressRendered = -1;
    var lastFrameMs = 0;

    function trackIndexInSources(track) {
      if (!track) return 0;
      for (var i = 0; i < SOURCES.length; i++) {
        if (SOURCES[i].src === track.src) return i;
      }
      return 0;
    }

    var SCENE_TONES = ['#8f9db3', '#b4b4bc', '#c2ab96'];

    function applySceneTone(track) {
      var idx = trackIndexInSources(track) % SCENE_TONES.length;
      document.documentElement.style.setProperty('--scene-tone', SCENE_TONES[idx]);
    }

    function renderSceneReadout() {
      if (sceneCountEl) {
        sceneCountEl.textContent = Core.pad2(trackIndexInSources(currentTrack) + 1) + ' / ' + Core.pad2(SOURCES.length);
      }
      applySceneTone(currentTrack);
    }

    function setProgressBar(p) {
      var clamped = Core.clamp(p, 0, 1);
      if (Math.abs(clamped - lastProgressRendered) < 0.004 && clamped !== 0 && clamped !== 1) return;
      lastProgressRendered = clamped;
      if (sceneProgressEl) sceneProgressEl.style.transform = 'scaleX(' + clamped.toFixed(4) + ')';
    }

    function recordHistory(track, reason) {
      var info = bag.cycleInfo();
      playHistory.push({
        id: track.id,
        src: track.src,
        at: Date.now(),
        cycle: info.cycle,
        reason: reason || 'auto'
      });
      while (playHistory.length > HISTORY_LIMIT) playHistory.shift();
    }

    function renderAudioUI(liveMessage) {
      var effectiveMuted = muted || volume === 0;
      musicToggleEl.classList.toggle('is-on', musicWanted);
      musicToggleEl.setAttribute('aria-checked', musicWanted ? 'true' : 'false');

      var label = 'OFF';
      if (musicWanted) label = effectiveMuted ? 'MUTED' : 'ON';
      if (musicStateEl) musicStateEl.textContent = label;

      document.body.classList.toggle('audio-live', isEffectivelyAudible());

      if (muteBtnEl) {
        muteBtnEl.classList.toggle('is-muted', effectiveMuted);
        muteBtnEl.setAttribute('aria-pressed', effectiveMuted ? 'true' : 'false');
        muteBtnEl.setAttribute('aria-label', effectiveMuted ? 'Unmute audio' : 'Mute audio');
      }

      var pct = Math.round(volume * 100);
      if (volumeSliderEl.value !== String(pct)) volumeSliderEl.value = String(pct);
      volumeSliderEl.style.setProperty('--vol-pct', pct + '%');
      volumeSliderEl.setAttribute('aria-valuetext', pct + '%');
      if (volumeValueEl) volumeValueEl.textContent = pct + '%';

      if (liveMessage && audioLiveEl) audioLiveEl.textContent = liveMessage;
    }

    function finalizeTransition(token, reason, targetTrack, fromIdx, toIdx) {
      if (token !== switchToken) return;
      if (transitionTimer !== null) {
        window.clearTimeout(transitionTimer);
        transitionTimer = null;
      }

      var outgoing = layers[fromIdx];
      var incoming = layers[toIdx];

      outgoing.classList.remove('is-active');
      incoming.classList.add('is-active');

      try {
        outgoing.pause();
        outgoing.removeAttribute('src');
        outgoing.load();
      } catch (_) {}

      if (webAudio && layerGains[fromIdx] && layerGains[toIdx]) {
        try {
          layerGains[fromIdx].gain.cancelScheduledValues(ctx.currentTime);
          layerGains[fromIdx].gain.setValueAtTime(0, ctx.currentTime);
          layerGains[toIdx].gain.cancelScheduledValues(ctx.currentTime);
          layerGains[toIdx].gain.setValueAtTime(1, ctx.currentTime);
        } catch (_) {}
      }

      activeLayer = toIdx;
      transitionFrom = -1;
      transitionTo = -1;
      transitioning = false;
      currentTrack = targetTrack;
      sceneElapsedMs = 0;
      lastProgressRendered = -1;
      setProgressBar(0);

      recordHistory(targetTrack, reason);
      renderSceneReadout();

      if (document.hidden) {
        safePauseAll();
      } else {
        safePlay(incoming);
        applyMasterGain(0.15);
        applyFallbackLayerAudio();
      }

      if (pendingManual) {
        pendingManual = false;
        window.setTimeout(function () {
          if (!transitioning && !document.hidden) goNext('manual-queued');
        }, 60);
      }
    }

    function safePauseAll() {
      for (var i = 0; i < 2; i++) {
        try { layers[i].pause(); } catch (_) {}
      }
      if (webAudio && masterGain && ctx) {
        try {
          masterGain.gain.cancelScheduledValues(ctx.currentTime);
          masterGain.gain.setValueAtTime(0, ctx.currentTime);
        } catch (_) {}
      }
    }

    function startTransition(nextTrack, reason) {
      if (!nextTrack) return false;

      var fromIdx = activeLayer;
      var toIdx = 1 - activeLayer;
      var outgoing = layers[fromIdx];
      var incoming = layers[toIdx];

      var token = ++switchToken;
      transitionFrom = fromIdx;
      transitionTo = toIdx;
      transitioning = true;
      pendingManual = false;
      sceneElapsedMs = 0;
      setProgressBar(0);

      fadeDurationMs = reducedMotion ? Math.min(350, crossfadeMs) : crossfadeMs;
      fadeStartMs = performance.now();
      document.documentElement.style.setProperty(
        '--fade-ms',
        (reducedMotion ? 350 : crossfadeMs) + 'ms'
      );

      incoming.preload = 'auto';
      incoming.loop = true;
      incoming.setAttribute('playsinline', '');
      incoming.setAttribute('src', nextTrack.src);

      if (webAudio) {
        incoming.muted = false;
        incoming.volume = 1;
        outgoing.muted = false;
        outgoing.volume = 1;
        var nowA = ctx ? ctx.currentTime : 0;
        var durSec = fadeDurationMs / 1000;
        if (ctx && layerGains[fromIdx] && layerGains[toIdx]) {
          try {
            var gOut = layerGains[fromIdx].gain;
            var gIn = layerGains[toIdx].gain;
            var currentOutLevel = gOut.value;

            /* Sequential fade: outgoing reaches 0 by 45%, incoming starts at 48%. Never overlap. */
            gOut.cancelScheduledValues(nowA);
            gOut.setValueAtTime(currentOutLevel, nowA);
            gOut.linearRampToValueAtTime(0, nowA + durSec * 0.45);
            gOut.setValueAtTime(0, nowA + durSec);

            gIn.cancelScheduledValues(nowA);
            gIn.setValueAtTime(0, nowA);
            gIn.setValueAtTime(0, nowA + durSec * 0.48);
            gIn.linearRampToValueAtTime(1, nowA + durSec * 0.98);
            gIn.setValueAtTime(1, nowA + durSec);
          } catch (_) {}
        }
      } else {
        /* Fallback without Web Audio: keep incoming muted until outgoing is silent. */
        incoming.muted = true;
        incoming.volume = 0;
        outgoing.muted = !isEffectivelyAudible();
        outgoing.volume = outgoing.muted ? 0 : Core.volumeToGain(volume);
      }

      /* Force layout so the opacity transition always starts from 0 on incoming. */
      void incoming.offsetWidth;
      outgoing.classList.remove('is-active');
      incoming.classList.add('is-active');

      safePlay(incoming);
      applyMasterGain(0.2);

      transitionTimer = window.setTimeout(function () {
        finalizeTransition(token, reason, nextTrack, fromIdx, toIdx);
      }, fadeDurationMs + 120);

      return true;
    }

    function goNext(reason) {
      if (SOURCES.length <= 1) {
        var onlyVideo = layers[activeLayer];
        try { onlyVideo.currentTime = 0; } catch (_) {}
        safePlay(onlyVideo);
        sceneElapsedMs = 0;
        setProgressBar(0);
        return true;
      }
      if (transitioning) {
        if (reason === 'manual') pendingManual = true;
        return false;
      }
      var nextTrack = bag.next();
      if (!nextTrack) return false;
      return startTransition(nextTrack, reason || 'auto');
    }

    /* Auto scene timer uses real wall-clock deltas (immune to rAF frame throttling while visible). */
    var lastTimerTickMs = performance.now();
    function syncSceneTimer(nowMs) {
      var prev = lastTimerTickMs;
      lastTimerTickMs = nowMs;
      if (document.hidden || transitioning || reducedMotion || SOURCES.length <= 1) return;
      var dt = prev > 0 ? Core.clamp(nowMs - prev, 0, 5000) : 0;
      sceneElapsedMs += dt;
      var p = Core.clamp(sceneElapsedMs / switchIntervalMs, 0, 1);
      setProgressBar(p);
      if (sceneElapsedMs >= switchIntervalMs) {
        goNext('auto');
      }
    }

    /* Per-frame work: crossfade fallback envelopes, scene timer, audio-reactive glow. */
    function tick(nowMs) {
      lastFrameMs = nowMs;
      syncSceneTimer(nowMs);

      if (analyser && freqData && isEffectivelyAudible() && nowMs - lastEnergyAt > 32) {
        lastEnergyAt = nowMs;
        analyser.getByteFrequencyData(freqData);
        var sum = 0;
        var bins = Math.min(12, freqData.length);
        for (var b = 0; b < bins; b++) sum += freqData[b];
        var energy = Core.clamp((sum / (bins * 255)) * 1.9, 0, 1);
        if (Math.abs(energy - lastEnergy) > 0.015) {
          lastEnergy = energy;
          document.documentElement.style.setProperty('--audio-energy', energy.toFixed(3));
        }
      } else if (!isEffectivelyAudible() && lastEnergy !== 0) {
        lastEnergy = 0;
        document.documentElement.style.setProperty('--audio-energy', '0');
      }

      if (transitioning && !webAudio && transitionFrom >= 0 && transitionTo >= 0) {
        var t = Core.clamp((nowMs - fadeStartMs) / Math.max(1, fadeDurationMs), 0, 1);
        var outEnv = t < 0.45 ? 1 - Core.easeInOutCubic(t / 0.45) : 0;
        var inEnv = t < 0.48 ? 0 : Core.easeInOutCubic((t - 0.48) / 0.52);
        var outV = layers[transitionFrom];
        var inV = layers[transitionTo];
        if (isEffectivelyAudible()) {
          outV.muted = outEnv <= 0.001;
          outV.volume = Core.clamp(outEnv, 0, 1);
          inV.muted = inEnv <= 0.001;
          inV.volume = Core.clamp(inEnv, 0, 1);
        } else {
          outV.muted = true;
          outV.volume = 0;
          inV.muted = true;
          inV.volume = 0;
        }
      }

      window.requestAnimationFrame(tick);
    }

    window.setInterval(function () {
      syncSceneTimer(performance.now());
    }, 250);

    /* ---------- Controls ---------- */

    function setMusic(on, fromGesture) {
      var next = !!on;
      musicWanted = next;
      storageSet(STORAGE_MUSIC, musicWanted ? '1' : '0');

      if (musicWanted) {
        if (fromGesture !== false) {
          ensureAudioGraph();
        } else if (webAudio || !audioGraphAttempted) {
          ensureAudioGraph();
        }
        if (webAudio && ctx && ctx.state === 'suspended') {
          try { ctx.resume().catch(function () {}); } catch (_) {}
        }
        if (!transitioning && webAudio && layerGains[activeLayer]) {
          try {
            layerGains[activeLayer].gain.cancelScheduledValues(ctx.currentTime);
            layerGains[activeLayer].gain.setValueAtTime(1, ctx.currentTime);
          } catch (_) {}
        }
        if (!document.hidden) safePlay(layers[activeLayer]);
        applyMasterGain(0.45);
        applyFallbackLayerAudio();
      } else {
        applyMasterGain(0.35);
        if (!webAudio) {
          /* Ramp active fallback volume down smoothly, then mute. */
          var targetVideo = layers[transitioning ? transitionTo : activeLayer];
          var startVol = targetVideo.volume;
          var startAt = performance.now();
          var stepDown = function () {
            if (musicWanted) return;
            var k = Core.clamp((performance.now() - startAt) / 350, 0, 1);
            try {
              targetVideo.volume = Math.max(0, startVol * (1 - k));
            } catch (_) {}
            if (k < 1) {
              window.requestAnimationFrame(stepDown);
            } else if (!musicWanted) {
              targetVideo.muted = true;
            }
          };
          if (startVol > 0) {
            window.requestAnimationFrame(stepDown);
          } else {
            targetVideo.muted = true;
          }
          layers[1 - activeLayer].muted = true;
        }
      }

      renderAudioUI(
        !musicWanted
          ? 'Music off'
          : (muted || volume === 0 ? 'Music on, muted' : 'Music on, volume ' + Math.round(volume * 100) + '%')
      );
      return musicWanted;
    }

    function setVolume(value, liveMessage) {
      var v = Core.clamp(Number(value), 0, 1);
      if (!isFinite(v)) return volume;
      volume = v;
      if (volume > 0) {
        lastNonZeroVolume = volume;
        muted = false;
      }
      storageSet(STORAGE_VOLUME, String(volume));
      storageSet(STORAGE_MUTED, muted ? '1' : '0');
      applyMasterGain(0.12);
      if (!transitioning) applyFallbackLayerAudio();
      renderAudioUI(
        liveMessage || (volume === 0 || muted ? 'Volume ' + Math.round(volume * 100) + '%, muted' : 'Volume ' + Math.round(volume * 100) + '%')
      );
      return volume;
    }

    musicToggleEl.addEventListener('click', function () {
      setMusic(!musicWanted, true);
    });

    if (muteBtnEl) {
      muteBtnEl.addEventListener('click', function () {
        muted = !muted;
        if (!muted && volume === 0) {
          volume = lastNonZeroVolume || 0.65;
          storageSet(STORAGE_VOLUME, String(volume));
        }
        storageSet(STORAGE_MUTED, muted ? '1' : '0');
        applyMasterGain(0.3);
        if (!transitioning) applyFallbackLayerAudio();
        renderAudioUI(
          muted || volume === 0
            ? 'Muted'
            : (musicWanted ? 'Unmuted, volume ' + Math.round(volume * 100) + '%' : 'Unmuted, music off')
        );
      });
    }

    volumeSliderEl.addEventListener('input', function () {
      setVolume(parseFloat(volumeSliderEl.value) / 100);
    });

    volumeSliderEl.addEventListener('change', function () {
      setVolume(parseFloat(volumeSliderEl.value) / 100);
    });

    if (nextSceneBtnEl) {
      nextSceneBtnEl.addEventListener('click', function () {
        goNext('manual');
      });
    }

    /* Keyboard shortcut: Space toggles music when not focused on an interactive control? Keep native button keys only. */

    /* Resume AudioContext after autoplay-policy suspension on first user gesture. */
    function resumeContextOnGesture() {
      if (musicWanted && ctx && ctx.state === 'suspended') {
        try { ctx.resume().catch(function () {}); } catch (_) {}
      }
    }
    window.addEventListener('pointerdown', resumeContextOnGesture, { passive: true });
    window.addEventListener('keydown', resumeContextOnGesture);

    /* ---------- Visibility & reduced motion ---------- */

    document.addEventListener('visibilitychange', function () {
      lastTimerTickMs = performance.now();
      if (document.hidden) {
        safePauseAll();
      } else {
        lastFrameMs = performance.now();
        renderClock();
        var target = layers[transitioning && transitionTo >= 0 ? transitionTo : activeLayer];
        if (webAudio) {
          target.muted = false;
          target.volume = 1;
          layers[1 - (transitioning && transitionTo >= 0 ? transitionTo : activeLayer)].muted = false;
          layers[1 - (transitioning && transitionTo >= 0 ? transitionTo : activeLayer)].volume = 1;
        } else if (!transitioning) {
          target.muted = !isEffectivelyAudible();
          target.volume = target.muted ? 0 : Core.volumeToGain(volume);
        }
        safePlay(target);
        applyMasterGain(0.25);
      }
    });

    function onMotionChange() {
      reducedMotion = !!(motionQuery && motionQuery.matches);
      document.body.classList.toggle('reduced-motion', reducedMotion);
      document.documentElement.classList.toggle('reduced-motion', reducedMotion);
      if (reducedMotion) {
        sceneElapsedMs = 0;
        setProgressBar(0);
        resetAllTilt();
      }
    }
    if (motionQuery) {
      if (typeof motionQuery.addEventListener === 'function') {
        motionQuery.addEventListener('change', onMotionChange);
      } else if (typeof motionQuery.addListener === 'function') {
        motionQuery.addListener(onMotionChange);
      }
    }

    /* ---------- 3D surfaces, magnetic controls, cursor spotlight & scroll depth ---------- */

    var rootStyle = document.documentElement.style;
    var tiltState = [];
    var magState = [];
    var tiltRaf = 0;
    var canTilt = !!(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches);

    function measureBox(el) {
      var rect = el.getBoundingClientRect();
      return {
        left: rect.left + window.scrollX,
        top: rect.top + window.scrollY,
        width: el.offsetWidth || rect.width,
        height: el.offsetHeight || rect.height
      };
    }

    function renderPointerPhysics() {
      var active = false;
      for (var i = 0; i < tiltState.length; i++) {
        var s = tiltState[i];
        s.rx += (s.trx - s.rx) * 0.16;
        s.ry += (s.tryY - s.ry) * 0.16;
        s.lift += (s.tlift - s.lift) * 0.16;
        if (Math.abs(s.trx - s.rx) > 0.01 || Math.abs(s.tryY - s.ry) > 0.01 || Math.abs(s.tlift - s.lift) > 0.05) {
          active = true;
        } else {
          s.rx = s.trx;
          s.ry = s.tryY;
          s.lift = s.tlift;
        }
        if (s.hovered || s.rx !== 0 || s.ry !== 0 || s.lift !== 0) {
          s.el.style.transform = 'rotateX(' + s.rx.toFixed(3) + 'deg) rotateY(' + s.ry.toFixed(3) + 'deg) translate3d(0,' + s.lift.toFixed(2) + 'px,0)';
        } else {
          s.el.style.transform = '';
        }
      }
      for (var j = 0; j < magState.length; j++) {
        var m = magState[j];
        m.x += (m.tx - m.x) * 0.22;
        m.y += (m.ty - m.y) * 0.22;
        m.scale += (m.tscale - m.scale) * 0.28;
        if (Math.abs(m.tx - m.x) > 0.03 || Math.abs(m.ty - m.y) > 0.03 || Math.abs(m.tscale - m.scale) > 0.002) {
          active = true;
        } else {
          m.x = m.tx;
          m.y = m.ty;
          m.scale = m.tscale;
        }
        if (m.hovered || m.x !== 0 || m.y !== 0 || m.scale !== 1) {
          m.el.style.transform = 'translate3d(' + m.x.toFixed(2) + 'px,' + m.y.toFixed(2) + 'px,0) scale(' + m.scale.toFixed(3) + ')';
        } else {
          m.el.style.transform = '';
        }
      }
      tiltRaf = active ? window.requestAnimationFrame(renderPointerPhysics) : 0;
    }

    function kickTilt() {
      if (!tiltRaf) tiltRaf = window.requestAnimationFrame(renderPointerPhysics);
    }

    function resetAllTilt() {
      for (var i = 0; i < tiltState.length; i++) {
        var s = tiltState[i];
        s.hovered = false;
        s.trx = 0;
        s.tryY = 0;
        s.tlift = 0;
        s.base = null;
        s.el.classList.remove('is-tilting');
      }
      for (var j = 0; j < magState.length; j++) {
        var m = magState[j];
        m.hovered = false;
        m.tx = 0;
        m.ty = 0;
        m.tscale = 1;
        m.base = null;
        m.el.classList.remove('is-magnetic');
      }
      kickTilt();
    }

    if (canTilt && !reducedMotion) {
      document.body.classList.add('tilt-ready');
      var tiltTargets = [
        { selector: '.project-card', max: 11, lift: -6 },
        { selector: '.hero.glass-panel', max: 5, lift: -3 }
      ];
      for (var t = 0; t < tiltTargets.length; t++) {
        var spec = tiltTargets[t];
        var elements = document.querySelectorAll(spec.selector);
        for (var c = 0; c < elements.length; c++) {
          (function (el, max, lift) {
            var s = { el: el, rx: 0, ry: 0, lift: 0, trx: 0, tryY: 0, tlift: 0, hovered: false, base: null };
            tiltState.push(s);

            el.addEventListener('pointerenter', function () {
              if (reducedMotion) return;
              s.base = measureBox(el);
              s.hovered = true;
              s.tlift = lift;
              el.classList.add('is-tilting');
              kickTilt();
            });

            el.addEventListener('pointermove', function (ev) {
              if (reducedMotion) return;
              if (!s.base) s.base = measureBox(el);
              var w = s.base.width;
              var h = s.base.height;
              if (!w || !h) return;
              var nx = (ev.clientX - (s.base.left - window.scrollX)) / w;
              var ny = (ev.clientY - (s.base.top - window.scrollY)) / h;
              if (el.classList.contains('project-card')) {
                var mx = Math.max(0, Math.min(1, nx)) * 100;
                var my = Math.max(0, Math.min(1, ny)) * 100;
                el.style.setProperty('--mx', mx.toFixed(2) + '%');
                el.style.setProperty('--my', my.toFixed(2) + '%');
              }
              s.trx = (0.5 - Math.max(0, Math.min(1, ny))) * 2 * max;
              s.tryY = (Math.max(0, Math.min(1, nx)) - 0.5) * 2 * max;
              s.hovered = true;
              s.tlift = lift;
              el.classList.add('is-tilting');
              kickTilt();
            }, { passive: true });

            function leave() {
              s.hovered = false;
              s.trx = 0;
              s.tryY = 0;
              s.tlift = 0;
              s.base = null;
              el.classList.remove('is-tilting');
              kickTilt();
            }

            el.addEventListener('pointerleave', leave);
            el.addEventListener('pointercancel', leave);
          })(elements[c], spec.max, spec.lift);
        }
      }

      var magnetics = document.querySelectorAll('.terminal-chip, .icon-btn, .music-toggle, .terminal-run-btn');
      for (var k = 0; k < magnetics.length; k++) {
        (function (el) {
          var m = { el: el, x: 0, y: 0, tx: 0, ty: 0, scale: 1, tscale: 1, hovered: false, base: null };
          magState.push(m);

          el.addEventListener('pointerenter', function () {
            if (reducedMotion) return;
            m.base = measureBox(el);
            m.hovered = true;
            el.classList.add('is-magnetic');
            kickTilt();
          });

          el.addEventListener('pointermove', function (ev) {
            if (reducedMotion) return;
            if (!m.base) m.base = measureBox(el);
            if (!m.base.width || !m.base.height) return;
            var nx = (ev.clientX - (m.base.left - window.scrollX)) / m.base.width - 0.5;
            var ny = (ev.clientY - (m.base.top - window.scrollY)) / m.base.height - 0.5;
            m.tx = Math.max(-1, Math.min(1, nx * 2)) * 7;
            m.ty = Math.max(-1, Math.min(1, ny * 2)) * 5;
            m.hovered = true;
            el.classList.add('is-magnetic');
            kickTilt();
          }, { passive: true });

          function release() {
            m.hovered = false;
            m.tx = 0;
            m.ty = 0;
            m.tscale = 1;
            m.base = null;
            el.classList.remove('is-magnetic');
            kickTilt();
          }

          el.addEventListener('pointerdown', function () {
            m.tscale = 0.95;
            kickTilt();
          });
          el.addEventListener('pointerup', function () { m.tscale = 1; kickTilt(); });
          el.addEventListener('pointerleave', release);
          el.addEventListener('pointercancel', release);
        })(magnetics[k]);
      }

      window.addEventListener('blur', resetAllTilt);
    }

    /* Cursor spotlight across the fixed background stage */
    var pointerRaf = 0;
    var pointerX = 0;
    var pointerY = 0;
    window.addEventListener('pointermove', function (ev) {
      if (reducedMotion) return;
      pointerX = ev.clientX;
      pointerY = ev.clientY;
      document.body.classList.add('pointer-active');
      if (!pointerRaf) {
        pointerRaf = window.requestAnimationFrame(function () {
          pointerRaf = 0;
          rootStyle.setProperty('--cursor-x', pointerX.toFixed(1) + 'px');
          rootStyle.setProperty('--cursor-y', pointerY.toFixed(1) + 'px');
        });
      }
    }, { passive: true });

    document.addEventListener('pointerleave', function () {
      document.body.classList.remove('pointer-active');
    });
    window.addEventListener('blur', function () {
      document.body.classList.remove('pointer-active');
    });

    /* Scroll-linked parallax + top progress hairline */
    var scrollRaf = 0;
    function renderScroll() {
      scrollRaf = 0;
      var y = window.scrollY || window.pageYOffset || 0;
      var maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      rootStyle.setProperty('--scroll-progress', Core.clamp(y / maxScroll, 0, 1).toFixed(4));
      rootStyle.setProperty('--scroll-shift', Core.clamp(y, 0, 240).toFixed(1) + 'px');
    }
    window.addEventListener('scroll', function () {
      if (!scrollRaf) scrollRaf = window.requestAnimationFrame(renderScroll);
    }, { passive: true });
    window.addEventListener('resize', renderScroll, { passive: true });
    renderScroll();

    /* ---------- Initial video & graph state ---------- */

    videoA.muted = true;
    videoB.muted = true;
    videoA.volume = 1;
    videoB.volume = 1;
    videoB.preload = 'none';
    videoA.loop = true;

    var initialAttr = videoA.getAttribute('src');
    var initialTrack = null;
    if (initialAttr) {
      for (var initIdx = 0; initIdx < SOURCES.length; initIdx++) {
        if (SOURCES[initIdx].src === initialAttr) { initialTrack = SOURCES[initIdx]; break; }
      }
    }
    currentTrack = initialTrack ? bag.primeFirst(initialTrack) : (bag.next() || SOURCES[0]);
    if (currentTrack && currentTrack.src && initialAttr !== currentTrack.src) {
      videoA.setAttribute('src', currentTrack.src);
    }
    videoA.preload = 'auto';

    if (musicWanted) {
      /* Session-restored Music ON: build graph immediately (gains 0 until resumed). */
      var builtOnInit = ensureAudioGraph();
      if (builtOnInit && layerGains[activeLayer]) {
        try { layerGains[activeLayer].gain.value = 1; } catch (_) {}
        layers[activeLayer].muted = false;
      }
      if (ctx && masterGain) {
        try { masterGain.gain.value = targetMasterLevel(); } catch (_) {}
      }
    }

    safePlay(layers[activeLayer]);
    recordHistory(currentTrack, 'initial');
    renderSceneReadout();
    renderClock();
    renderAudioUI();
    setProgressBar(0);
    applyFallbackLayerAudio();

    window.requestAnimationFrame(tick);

    /* ---------- Boot sequence & reveal choreography ---------- */

    /* Blood's html template leaves style="" interpolations empty; assign stagger from data. */
    var staggered = document.querySelectorAll('[data-reveal-order]');
    for (var st = 0; st < staggered.length; st++) {
      staggered[st].style.setProperty('--reveal-order', staggered[st].getAttribute('data-reveal-order'));
    }

    var bootVeil = document.getElementById('bootVeil');
    var bootWindow = document.getElementById('bootWindow');
    var bootBar = document.getElementById('bootBar');
    var bootPct = document.getElementById('bootPct');
    var bootStatus = document.getElementById('bootStatus');
    var bootLines = document.querySelectorAll('[data-boot-line]');
    var bootStages = ['INITIALIZING', 'MOUNTING', 'LINKING', 'SYSTEM READY'];
    var revealed = false;

    /* Pointer-reactive 3D loading window */
    var bootRx = -8;
    var bootRy = 13;
    var bootTrx = -8;
    var bootTry = 13;
    var bootRaf = 0;

    function renderBootTilt() {
      if (revealed || !bootWindow) { bootRaf = 0; return; }
      bootRx += (bootTrx - bootRx) * 0.14;
      bootRy += (bootTry - bootRy) * 0.14;
      bootWindow.style.setProperty('--boot-rx', bootRx.toFixed(2) + 'deg');
      bootWindow.style.setProperty('--boot-ry', bootRy.toFixed(2) + 'deg');
      if (Math.abs(bootTrx - bootRx) > 0.02 || Math.abs(bootTry - bootRy) > 0.02) {
        bootRaf = window.requestAnimationFrame(renderBootTilt);
      } else {
        bootRaf = 0;
      }
    }

    function onBootPointer(ev) {
      if (revealed || reducedMotion || !bootWindow) return;
      var nx = ev.clientX / Math.max(1, window.innerWidth) - 0.5;
      var ny = ev.clientY / Math.max(1, window.innerHeight) - 0.5;
      bootTrx = -8 - ny * 18;
      bootTry = 13 + nx * 24;
      if (!bootRaf) bootRaf = window.requestAnimationFrame(renderBootTilt);
    }

    function setBootProgress(p) {
      var pct = Math.round(Core.clamp(p, 0, 1) * 100);
      if (bootBar) bootBar.style.width = pct + '%';
      if (bootPct) bootPct.textContent = (pct < 10 ? '0' : '') + pct + '%';
      var step = pct < 25 ? 0 : pct < 55 ? 1 : pct < 85 ? 2 : 3;
      for (var i = 0; i < bootLines.length; i++) {
        bootLines[i].classList.toggle('is-on', i <= step);
      }
      if (bootStatus) bootStatus.textContent = bootStages[step];
    }

    function reveal() {
      if (revealed) return;
      revealed = true;
      window.removeEventListener('pointermove', onBootPointer);
      setBootProgress(1);
      document.body.classList.remove('is-loading');
      document.body.classList.add('is-ready');
      window.setTimeout(function () {
        document.body.classList.add('reveal-done');
      }, 1550);
      if (bootVeil) {
        window.setTimeout(function () {
          if (bootVeil.parentNode) bootVeil.parentNode.removeChild(bootVeil);
        }, 1300);
      }
    }

    if (reducedMotion) {
      setBootProgress(1);
      window.requestAnimationFrame(function () { window.requestAnimationFrame(reveal); });
    } else {
      window.addEventListener('pointermove', onBootPointer, { passive: true });
      var bootStart = performance.now();
      var BOOT_MS = 1050;
      function bootTick(now) {
        var p = Core.clamp((now - bootStart) / BOOT_MS, 0, 1);
        setBootProgress(Core.easeInOutCubic(p));
        if (p < 1) {
          window.requestAnimationFrame(bootTick);
        } else {
          window.setTimeout(reveal, 180);
        }
      }
      window.requestAnimationFrame(bootTick);
      window.setTimeout(reveal, 1900);
    }

    /* ---------- Inspection / test API (non-visual) ---------- */

    window.VantaPlayer = {
      version: '1.0.0',
      getState: function () {
        var g0 = 0;
        var g1 = 0;
        if (webAudio && layerGains[0] && layerGains[1] && masterGain) {
          g0 = layerGains[0].gain.value * masterGain.gain.value;
          g1 = layerGains[1].gain.value * masterGain.gain.value;
        } else {
          g0 = layers[0].muted ? 0 : layers[0].volume;
          g1 = layers[1].muted ? 0 : layers[1].volume;
        }
        return {
          musicWanted: musicWanted,
          muted: muted,
          effectiveMuted: muted || volume === 0,
          volume: volume,
          stateLabel: musicStateEl ? musicStateEl.textContent : '',
          musicChecked: musicToggleEl.getAttribute('aria-checked'),
          mutePressed: muteBtnEl ? muteBtnEl.getAttribute('aria-pressed') : null,
          audioLiveClass: document.body.classList.contains('audio-live'),
          webAudio: webAudio,
          audioContextState: ctx ? ctx.state : null,
          masterGainValue: masterGain ? masterGain.gain.value : null,
          targetMasterLevel: targetMasterLevel(),
          rawLayerGainValues: [
            layerGains[0] ? layerGains[0].gain.value : null,
            layerGains[1] ? layerGains[1].gain.value : null
          ],
          effectiveLayerGains: [g0, g1],
          activeLayer: activeLayer,
          transitionTo: transitionTo,
          transitioning: transitioning,
          pendingManual: pendingManual,
          currentSrc: currentTrack ? currentTrack.src : null,
          currentTrackId: currentTrack ? currentTrack.id : null,
          currentSrcIndex: trackIndexInSources(currentTrack),
          videoSrcs: [videoA.getAttribute('src') || '', videoB.getAttribute('src') || ''],
          playing: [!videoA.paused && !videoA.ended, !videoB.paused && !videoB.ended],
          currentTimes: [videoA.currentTime, videoB.currentTime],
          readyStates: [videoA.readyState, videoB.readyState],
          mutedFlags: [videoA.muted, videoB.muted],
          activeOpacities: [
            parseFloat(window.getComputedStyle(videoA).opacity) || 0,
            parseFloat(window.getComputedStyle(videoB).opacity) || 0
          ],
          clockTime: clockTimeEl ? clockTimeEl.textContent : '',
          clockDate: clockDateEl ? clockDateEl.textContent : '',
          reducedMotion: reducedMotion,
          hidden: document.hidden,
          switchIntervalMs: switchIntervalMs,
          crossfadeMs: crossfadeMs,
          sceneElapsedMs: sceneElapsedMs,
          playHistory: playHistory.slice(),
          cycleInfo: bag.cycleInfo(),
          sourcesCount: SOURCES.length,
          sources: SOURCES.map(function (s) { return { id: s.id, src: s.src }; })
        };
      },
      nextScene: function () { return goNext('manual'); },
      setMusic: function (on) { return setMusic(on, false); },
      setVolume: function (v) { return setVolume(v); }
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
