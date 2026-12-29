/* Vanta's Profile — pure, dependency-free core logic (browser + Node tests). */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.VantaCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function clamp(value, min, max) {
    var n = typeof value === 'number' && isFinite(value) ? value : min;
    return Math.min(max, Math.max(min, n));
  }

  function pad2(n) {
    var v = Math.floor(Math.abs(Number(n) || 0));
    return v < 10 ? '0' + v : String(v);
  }

  function easeInOutCubic(t) {
    var x = clamp(t, 0, 1);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }

  function easeOutCubic(t) {
    var x = clamp(t, 0, 1);
    return 1 - Math.pow(1 - x, 3);
  }

  function volumeToGain(volume) {
    var v = clamp(volume, 0, 1);
    return v * v;
  }

  function equalPowerFade(progress) {
    var p = clamp(progress, 0, 1);
    var angle = p * (Math.PI / 2);
    return {
      outgoing: Math.cos(angle),
      incoming: Math.sin(angle)
    };
  }

  function formatClockTime(date) {
    var d = date instanceof Date ? date : new Date(date);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function formatClockDate(date) {
    var d = date instanceof Date ? date : new Date(date);
    return WEEKDAYS[d.getDay()] + ', ' + pad2(d.getDate()) + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }

  function toLocalIso(date) {
    var d = date instanceof Date ? date : new Date(date);
    return (
      d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds())
    );
  }

  function nextSecondDelay(nowMs) {
    var rem = ((nowMs % 1000) + 1000) % 1000;
    return clamp(1000 - rem, 20, 1000);
  }

  function ShuffleBag(items, rng) {
    if (!(this instanceof ShuffleBag)) return new ShuffleBag(items, rng);
    this.items = Array.isArray(items) ? items.slice() : [];
    this.rng = typeof rng === 'function' ? rng : Math.random;
    this.bag = [];
    this.lastIndex = -1;
    this.cycleNumber = 0;
    this.cycleDraws = 0;
    this.cycleOrder = [];
    this.lastCycleKey = null;
  }

  ShuffleBag.prototype._shuffleIndices = function (indices) {
    for (var j = indices.length - 1; j > 0; j--) {
      var k = Math.floor(this.rng() * (j + 1));
      if (k < 0) k = 0;
      if (k > j) k = j;
      var tmp = indices[j];
      indices[j] = indices[k];
      indices[k] = tmp;
    }
  };

  ShuffleBag.prototype._stackKey = function (indices) {
    return indices.slice().reverse().join(',');
  };

  ShuffleBag.prototype._refill = function () {
    var n = this.items.length;
    var indices = [];
    for (var i = 0; i < n; i++) indices.push(i);

    this._shuffleIndices(indices);

    var attempts = 0;
    while (n > 2 && attempts < 24) {
      var seamOk = this.lastIndex === -1 || indices[n - 1] !== this.lastIndex;
      var orderOk = this.lastCycleKey === null || this._stackKey(indices) !== this.lastCycleKey;
      if (seamOk && orderOk) break;
      this._shuffleIndices(indices);
      attempts++;
    }

    if (n > 1 && this.lastIndex !== -1 && indices[n - 1] === this.lastIndex) {
      var swapWith = Math.floor(this.rng() * (n - 1));
      if (swapWith < 0) swapWith = 0;
      if (swapWith > n - 2) swapWith = n - 2;
      var tmpTop = indices[n - 1];
      indices[n - 1] = indices[swapWith];
      indices[swapWith] = tmpTop;
    }

    this.bag = indices;
    this.cycleNumber += 1;
    this.cycleDraws = 0;
    this.cycleOrder = [];
  };

  ShuffleBag.prototype.next = function () {
    var n = this.items.length;
    if (n === 0) return null;
    if (this.bag.length === 0) this._refill();
    var idx = this.bag.pop();
    this.lastIndex = idx;
    this.cycleDraws += 1;
    this.cycleOrder.push(idx);
    if (this.bag.length === 0) {
      this.lastCycleKey = this.cycleOrder.join(',');
      this.cycleOrder = [];
    }
    return this.items[idx];
  };

  /* Marks an already-rendered initial item as draw #1 of cycle 1 so boot never swaps src. */
  ShuffleBag.prototype.primeFirst = function (item) {
    var idx = -1;
    for (var i = 0; i < this.items.length; i++) {
      if (this.items[i] === item) { idx = i; break; }
    }
    if (idx === -1) return this.next();
    if (this.cycleDraws > 0 || this.bag.length > 0) return item;
    this._refill();
    var pos = this.bag.indexOf(idx);
    if (pos !== -1) this.bag.splice(pos, 1);
    this.lastIndex = idx;
    this.cycleDraws = 1;
    this.cycleOrder = [idx];
    return this.items[idx];
  };

  ShuffleBag.prototype.reset = function () {
    this.bag = [];
    this.lastIndex = -1;
    this.cycleNumber = 0;
    this.cycleDraws = 0;
    this.cycleOrder = [];
    this.lastCycleKey = null;
  };

  ShuffleBag.prototype.cycleInfo = function () {
    return {
      cycle: Math.max(1, this.cycleNumber),
      position: this.cycleDraws,
      size: this.items.length,
      remaining: this.bag.length
    };
  };

  var GLITCH_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  /* Pure glitch-typing state machine: scrambles the slot before locking/deleting each character. */
  function createNameGlitchEngine(target, rng) {
    var word = typeof target === 'string' && target.length ? target : 'Vanta';
    var rand = typeof rng === 'function' ? rng : Math.random;

    function pickGlitch(excludeChar) {
      var idx = Math.floor(rand() * GLITCH_ALPHABET.length);
      if (idx < 0) idx = 0;
      if (idx >= GLITCH_ALPHABET.length) idx = GLITCH_ALPHABET.length - 1;
      var c = GLITCH_ALPHABET.charAt(idx);
      var guard = 0;
      while (c === excludeChar && guard < 16) {
        idx = Math.floor(rand() * GLITCH_ALPHABET.length);
        if (idx < 0) idx = 0;
        if (idx >= GLITCH_ALPHABET.length) idx = GLITCH_ALPHABET.length - 1;
        c = GLITCH_ALPHABET.charAt(idx);
        guard++;
      }
      return c === excludeChar ? (c === 'X' ? 'Z' : 'X') : c;
    }

    function twoGlitches(excludeChar, notEqualTo) {
      var a = pickGlitch(excludeChar);
      var b = pickGlitch(excludeChar);
      var guard = 0;
      while (b === a && guard < 16) {
        b = pickGlitch(excludeChar);
        guard++;
      }
      if (b === a) {
        var idx = (GLITCH_ALPHABET.indexOf(a) + 1) % GLITCH_ALPHABET.length;
        b = GLITCH_ALPHABET.charAt(idx);
        if (b === excludeChar) b = GLITCH_ALPHABET.charAt((idx + 1) % GLITCH_ALPHABET.length);
      }
      return notEqualTo && a === b ? [a, (a === 'X' ? 'Z' : 'X')] : [a, b];
    }

    var frames = [];
    for (var len = word.length; len > 0; len--) {
      var base = word.slice(0, len - 1);
      var lastReal = word.charAt(len - 1);
      pushDel(base, lastReal);
    }
    function pushDel(b, lastRealChar) {
      var pair = twoGlitches(lastRealChar, true);
      frames.push({ text: b + pair[0], phase: 'deleting', delayMs: 60, glitch: true });
      frames.push({ text: b + pair[1], phase: 'deleting', delayMs: 60, glitch: true });
      frames.push({ text: b, phase: 'deleting', delayMs: 75, glitch: false });
    }
    frames.push({ text: '', phase: 'empty', delayMs: 340, glitch: false });
    for (var i = 0; i < word.length; i++) {
      var prefix = word.slice(0, i);
      var realCh = word.charAt(i);
      var tpair = twoGlitches(realCh, true);
      frames.push({ text: prefix + tpair[0], phase: 'typing', delayMs: 65, glitch: true });
      frames.push({ text: prefix + tpair[1], phase: 'typing', delayMs: 65, glitch: true });
      frames.push({ text: prefix + realCh, phase: 'typing', delayMs: 85, glitch: false });
    }
    frames.push({ text: word, phase: 'hold', delayMs: 2600, glitch: false });

    var cursor = 0;
    var initialHoldDone = false;

    return {
      target: word,
      next: function () {
        if (!initialHoldDone) {
          initialHoldDone = true;
          return { text: word, phase: 'hold', delayMs: 1800, glitch: false };
        }
        var f = frames[cursor];
        cursor = (cursor + 1) % frames.length;
        return { text: f.text, phase: f.phase, delayMs: f.delayMs, glitch: f.glitch };
      }
    };
  }

  return {
    ShuffleBag: ShuffleBag,
    createNameGlitchEngine: createNameGlitchEngine,
    clamp: clamp,
    pad2: pad2,
    easeInOutCubic: easeInOutCubic,
    easeOutCubic: easeOutCubic,
    volumeToGain: volumeToGain,
    equalPowerFade: equalPowerFade,
    formatClockTime: formatClockTime,
    formatClockDate: formatClockDate,
    toLocalIso: toLocalIso,
    nextSecondDelay: nextSecondDelay
  };
});
