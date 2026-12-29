// Zero-dependency Node tests for web/player-core.js (UMD pure logic).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const Core = require(path.join(here, '..', 'web', 'player-core.js'));

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('ShuffleBag: thousands of draws — every cycle is a permutation, zero adjacent repeats even at seams', () => {
  const items = ['a', 'b', 'c'];
  const bag = new Core.ShuffleBag(items, mulberry32(20261229));
  const draws = 30_000;
  const seen = [];
  for (let i = 0; i < draws; i++) seen.push(bag.next());

  for (let i = 1; i < draws; i++) {
    assert.notEqual(seen[i], seen[i - 1], `adjacent repeat at index ${i}`);
  }

  for (let start = 0; start + items.length <= draws; start += items.length) {
    const block = seen.slice(start, start + items.length).sort();
    assert.deepEqual(block, ['a', 'b', 'c']);
  }

  const info = bag.cycleInfo();
  assert.equal(info.size, 3);
  assert.ok(info.cycle >= 9999);
});

test('ShuffleBag: varying order across cycles (not a fixed permutation loop)', () => {
  const bag = new Core.ShuffleBag([0, 1, 2, 3], mulberry32(99));
  const orders = new Set();
  for (let c = 0; c < 50; c++) {
    orders.add(JSON.stringify([bag.next(), bag.next(), bag.next(), bag.next()]));
  }
  assert.ok(orders.size > 20, `expected diverse cycle permutations, got ${orders.size}`);

  bag.reset();
  assert.deepEqual(bag.cycleInfo(), { cycle: 1, position: 0, size: 4, remaining: 0 });
});

test('ShuffleBag: deterministic with seeded rng and edge cases (0 and 1 item)', () => {
  const b1 = new Core.ShuffleBag(['x', 'y', 'z'], mulberry32(7));
  const b2 = new Core.ShuffleBag(['x', 'y', 'z'], mulberry32(7));
  for (let i = 0; i < 60; i++) assert.equal(b1.next(), b2.next());

  const empty = new Core.ShuffleBag([]);
  assert.equal(empty.next(), null);

  const single = new Core.ShuffleBag(['only'], mulberry32(1));
  assert.equal(single.next(), 'only');
  assert.equal(single.next(), 'only');
});

test('ShuffleBag.primeFirst: keeps pre-rendered first item, still plays rest of cycle once with no seam repeat', () => {
  for (let seed = 1; seed <= 500; seed++) {
    const items = ['a', 'b', 'c'];
    const bag = new Core.ShuffleBag(items, mulberry32(seed));
    const first = bag.primeFirst('b');
    assert.equal(first, 'b');
    assert.deepEqual(bag.cycleInfo(), { cycle: 1, position: 1, size: 3, remaining: 2 });

    const seq = [first];
    for (let i = 0; i < 299; i++) seq.push(bag.next());
    for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1]);
    for (let start = 0; start + 3 <= seq.length; start += 3) {
      assert.deepEqual(seq.slice(start, start + 3).sort(), ['a', 'b', 'c']);
    }
  }
});

test('ShuffleBag: consecutive cycles never repeat the exact previous permutation (n >= 3)', () => {
  for (const n of [3, 4, 5]) {
    const items = Array.from({ length: n }, (_, i) => i);
    const bag = new Core.ShuffleBag(items, mulberry32(1234 + n));
    let prev = null;
    for (let c = 0; c < 600; c++) {
      const cycle = [];
      for (let k = 0; k < n; k++) cycle.push(bag.next());
      assert.equal(new Set(cycle).size, n, `cycle ${c} must be a permutation of size ${n}`);
      if (prev !== null) {
        assert.notEqual(cycle.join(','), prev, `repeated permutation at cycle ${c} for n=${n}`);
      }
      prev = cycle.join(',');
    }
  }
});

test('ShuffleBag.primeFirst: later cycles still never repeat the previous permutation or seam item', () => {
  const items = ['a', 'b', 'c'];
  const bag = new Core.ShuffleBag(items, mulberry32(4242));
  const seq = [bag.primeFirst('b')];
  for (let i = 1; i < 30 * 3; i++) seq.push(bag.next());
  for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1]);
  for (let start = 3; start + 3 <= seq.length; start += 3) {
    assert.deepEqual(seq.slice(start, start + 3).slice().sort(), ['a', 'b', 'c']);
  }
  for (let start = 3; start + 6 <= seq.length; start += 3) {
    assert.notEqual(seq.slice(start, start + 3).join(''), seq.slice(start + 3, start + 6).join(''));
  }
});

test('createNameGlitchEngine: clean hold -> glitch deletion -> empty -> glitch typing -> clean hold loop', () => {
  const word = 'Vanta';
  const eng = Core.createNameGlitchEngine(word, mulberry32(777));
  const first = eng.next();
  assert.deepEqual(first, { text: word, phase: 'hold', delayMs: 1800, glitch: false });

  const frames = [];
  for (let i = 0; i < 200; i++) {
    const f = eng.next();
    frames.push(f);
    if (i > 10 && f.phase === 'hold' && f.text === word) break;
  }

  const last = frames[frames.length - 1];
  assert.equal(last.text, word);
  assert.equal(last.phase, 'hold');
  assert.equal(last.glitch, false);
  assert.ok(frames.some((f) => f.phase === 'empty' && f.text === ''));

  const phases = new Set(frames.map((f) => f.phase));
  assert.ok(phases.has('deleting'), 'has deleting phase');
  assert.ok(phases.has('typing'), 'has typing phase');

  let sawDeleteGlitch = 0;
  let sawTypeGlitch = 0;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    assert.ok(f.delayMs > 0);
    if (f.glitch) {
      assert.notEqual(f.text, word.slice(0, f.text.length), `glitch frame must differ from real prefix: ${f.text}`);
      const lastChar = f.text.charAt(f.text.length - 1);
      assert.match(lastChar, /^[A-Z]$/, `glitch char must be A-Z, got ${lastChar}`);
    }
    if (f.phase === 'deleting') {
      assert.ok(f.text.length <= word.length);
      for (let p = 0; p < f.text.length - 1; p++) {
        assert.equal(f.text.charAt(p), word.charAt(p), 'prefix before deleting cursor stays clean');
      }
      if (f.glitch) {
        sawDeleteGlitch++;
        const realAtPos = word.charAt(f.text.length - 1);
        assert.notEqual(f.text.charAt(f.text.length - 1), realAtPos, 'deletion glitch char differs from real char');
      }
    }
    if (f.phase === 'typing') {
      assert.ok(f.text.length >= 1 && f.text.length <= word.length);
      const idx = f.text.length - 1;
      for (let p = 0; p < idx; p++) {
        assert.equal(f.text.charAt(p), word.charAt(p), 'already-typed prefix stays resolved');
      }
      if (f.glitch) {
        sawTypeGlitch++;
        assert.notEqual(f.text.charAt(idx), word.charAt(idx), 'typing glitch char differs from target char');
      } else {
        assert.equal(f.text, word.slice(0, f.text.length), 'non-glitch typing frame resolves to real letter');
      }
    }
  }
  assert.ok(sawDeleteGlitch >= word.length * 2, `expected >=${word.length * 2} delete glitches, got ${sawDeleteGlitch}`);
  assert.ok(sawTypeGlitch >= word.length * 2, `expected >=${word.length * 2} typing glitches, got ${sawTypeGlitch}`);

  // Resolve frames immediately follow their own glitch frames at the same cursor length.
  for (let i = 0; i < frames.length - 1; i++) {
    const cur = frames[i];
    const nextF = frames[i + 1];
    if ((cur.phase === 'typing' || cur.phase === 'deleting') && cur.glitch) {
      if (nextF.phase === cur.phase && !nextF.glitch) {
        if (cur.phase === 'typing') {
          assert.equal(nextF.text.length, cur.text.length, 'typing resolves in place, then shrinks not');
        } else {
          assert.equal(nextF.text.length, cur.text.length - 1, 'delete shrinks after glitch at current length');
        }
      }
    }
  }
});

test('createNameGlitchEngine: custom target and deterministic rng', () => {
  const a = Core.createNameGlitchEngine('VANTA', mulberry32(42));
  const b = Core.createNameGlitchEngine('VANTA', mulberry32(42));
  for (let i = 0; i < 80; i++) assert.deepEqual(a.next(), b.next());
  const fallback = Core.createNameGlitchEngine('', mulberry32(1));
  assert.equal(fallback.target, 'Vanta');
});

test('volume curve: bounded, monotonic, smooth quadratic taper', () => {
  assert.equal(Core.volumeToGain(0), 0);
  assert.equal(Core.volumeToGain(1), 1);
  assert.equal(Core.volumeToGain(-4), 0);
  assert.equal(Core.volumeToGain(12), 1);
  assert.equal(Core.volumeToGain(NaN), 0);
  let prev = -1;
  for (let i = 0; i <= 100; i++) {
    const g = Core.volumeToGain(i / 100);
    assert.ok(g >= prev);
    assert.ok(g >= 0 && g <= 1);
    prev = g;
  }
  assert.ok(Core.volumeToGain(0.5) < 0.5);
});

test('equalPowerFade: endpoints, bounds and constant-power curve', () => {
  const start = Core.equalPowerFade(0);
  const end = Core.equalPowerFade(1);
  assert.ok(Math.abs(start.outgoing - 1) < 1e-12 && start.incoming === 0);
  assert.ok(Math.abs(end.incoming - 1) < 1e-12 && end.outgoing < 1e-12);
  for (let i = 0; i <= 100; i++) {
    const f = Core.equalPowerFade(i / 100);
    const sumSq = f.outgoing * f.outgoing + f.incoming * f.incoming;
    assert.ok(Math.abs(sumSq - 1) < 1e-9);
  }
});

test('local clock formatting and second-aligned scheduling', () => {
  const d = new Date(2026, 11, 29, 9, 5, 7); // Tue 29 Dec 2026 09:05:07 local
  assert.equal(Core.formatClockTime(d), '09:05:07');
  assert.equal(Core.formatClockDate(d), 'Tue, 29 Dec 2026');
  assert.equal(Core.toLocalIso(d), '2026-12-29T09:05:07');

  const midnight = new Date(2026, 0, 1, 0, 0, 0);
  assert.equal(Core.formatClockTime(midnight), '00:00:00');
  assert.equal(Core.formatClockDate(midnight), 'Thu, 01 Jan 2026');

  assert.equal(Core.nextSecondDelay(1000), 1000);
  assert.equal(Core.nextSecondDelay(1500), 500);
  assert.equal(Core.nextSecondDelay(1995), 20);
  for (let ms = 0; ms < 20000; ms += 13) {
    const delay = Core.nextSecondDelay(ms);
    assert.ok(delay >= 20 && delay <= 1000);
  }
});

test('easing helpers clamp and hit endpoints', () => {
  assert.equal(Core.easeInOutCubic(-1), 0);
  assert.equal(Core.easeInOutCubic(0), 0);
  assert.equal(Core.easeInOutCubic(1), 1);
  assert.equal(Core.easeInOutCubic(2), 1);
  assert.equal(Core.easeInOutCubic(0.5), 0.5);
  assert.equal(Core.easeOutCubic(0), 0);
  assert.equal(Core.easeOutCubic(1), 1);
});
