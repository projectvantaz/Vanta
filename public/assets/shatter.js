/* Vanta's Profile — glass shatter intro. */
(function () {
  'use strict';

  var veil = document.getElementById('shatterVeil');
  var pane = document.getElementById('glassPane');
  var canvas = document.getElementById('shatterCanvas');
  var flash = document.getElementById('glassFlash');
  var hint = document.getElementById('glassHint');
  var replayBtn = document.getElementById('replayIntroBtn');
  if (!veil || !canvas || !canvas.getContext) return;

  var ctx = canvas.getContext('2d');
  if (!ctx) return;

  var REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var CRACK_MS = 640;
  var FALL_MS = 1850;
  var AUTO_MS = 2200;
  var GRAVITY = 1450;

  var phase = 'intact';
  var startAt = 0;
  var raf = 0;
  var autoTimer = 0;
  var W = 0;
  var H = 0;
  var impact = { x: 0, y: 0 };
  var pts = [];
  var shards = [];

  /* ---------- Radial fracture geometry ---------- */

  function centroid(poly) {
    var cx = 0;
    var cy = 0;
    for (var i = 0; i < poly.length; i++) {
      cx += poly[i].x;
      cy += poly[i].y;
    }
    return { x: cx / poly.length, y: cy / poly.length };
  }

  function buildFracture() {
    W = window.innerWidth;
    H = window.innerHeight;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    impact = {
      x: W * (0.46 + Math.random() * 0.08),
      y: H * (0.42 + Math.random() * 0.08)
    };
    var maxR = Math.hypot(Math.max(impact.x, W - impact.x), Math.max(impact.y, H - impact.y)) * 1.12;
    var count = 16;
    var ringFracs = [0.055, 0.12, 0.21, 0.32, 0.46, 0.63, 0.84, 1.06];
    var angles = [];
    for (var a = 0; a < count; a++) {
      angles.push((a / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.22);
    }
    angles.sort(function (x, y) { return x - y; });

    pts = [];
    for (var r = 0; r < ringFracs.length; r++) {
      pts[r] = [];
      for (var k = 0; k < count; k++) {
        var jitter = r === 0 ? 1 : 0.82 + Math.random() * 0.36;
        var rad = maxR * ringFracs[r] * jitter;
        var ang = angles[k] + (r === 0 ? 0 : (Math.random() - 0.5) * 0.09);
        pts[r][k] = {
          x: impact.x + Math.cos(ang) * rad,
          y: impact.y + Math.sin(ang) * rad
        };
      }
    }

    /* Outer boundary ring keeps outermost shards beyond the viewport */
    pts[ringFracs.length] = [];
    for (var o = 0; o < count; o++) {
      var outerR = maxR * 1.35;
      pts[ringFracs.length][o] = {
        x: impact.x + Math.cos(angles[o]) * outerR,
        y: impact.y + Math.sin(angles[o]) * outerR
      };
    }

    shards = [];
    for (var band = 0; band < ringFracs.length; band++) {
      for (var s = 0; s < count; s++) {
        var next = (s + 1) % count;
        var poly = band === 0
          ? [{ x: impact.x, y: impact.y }, pts[0][s], pts[0][next]]
          : [pts[band][s], pts[band][next], pts[band + 1][next], pts[band + 1][s]];
        var c = centroid(poly);
        var dx = c.x - impact.x;
        var dy = c.y - impact.y;
        var dist = Math.hypot(dx, dy) || 1;
        var ang2 = Math.atan2(dy, dx);
        var speed = 85 + 260 * (1 - Math.min(1, dist / maxR)) + Math.random() * 95;
        shards.push({
          poly: poly,
          cx: c.x,
          cy: c.y,
          delay: band * 82 + Math.random() * 65,
          vx: Math.cos(ang2) * speed,
          vy: Math.sin(ang2) * speed - 55 - Math.random() * 85,
          vr: (Math.random() - 0.5) * 7.5,
          tint: 0.04 + Math.random() * 0.09,
          edge: 0.3 + Math.random() * 0.4
        });
      }
    }
  }

  /* ---------- Crack & shard rendering ---------- */

  function drawPolylineProgress(points, fraction, color, width) {
    if (fraction <= 0 || points.length < 2) return;
    var total = 0;
    var segs = [];
    for (var i = 1; i < points.length; i++) {
      var len = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
      segs.push(len);
      total += len;
    }
    var remaining = total * Math.min(1, fraction);
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (var j = 1; j < points.length && remaining > 0; j++) {
      var seg = segs[j - 1];
      if (remaining >= seg) {
        ctx.lineTo(points[j].x, points[j].y);
        remaining -= seg;
      } else {
        var t = seg > 0 ? remaining / seg : 0;
        ctx.lineTo(
          points[j - 1].x + (points[j].x - points[j - 1].x) * t,
          points[j - 1].y + (points[j].y - points[j - 1].y) * t
        );
        remaining = 0;
      }
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function drawCracks(elapsed) {
    ctx.save();
    ctx.shadowColor = 'rgba(255, 255, 255, 0.7)';
    ctx.shadowBlur = 4;
    var count = pts[0].length;

    for (var k = 0; k < count; k++) {
      var ray = [{ x: impact.x, y: impact.y }];
      for (var r = 0; r < pts.length; r++) ray.push(pts[r][k]);
      var p = Math.max(0, Math.min(1, (elapsed - k * 8) / 390));
      drawPolylineProgress(ray, p, 'rgba(255, 255, 255, 0.85)', 1.15);
      drawPolylineProgress(ray, p, 'rgba(10, 12, 18, 0.45)', 0.5);
    }

    for (var ring = 0; ring < pts.length; ring++) {
      var rp = Math.max(0, Math.min(1, (elapsed - 110 - ring * 62) / 220));
      if (rp <= 0) continue;
      var loop = pts[ring].concat([pts[ring][0]]);
      drawPolylineProgress(loop, rp, 'rgba(255, 255, 255, 0.58)', 0.9);
    }

    /* Short secondary hairlines off the main rays */
    for (var b = 0; b < count; b++) {
      var bp = Math.max(0, Math.min(1, (elapsed - 210 - b * 12) / 180));
      if (bp <= 0) continue;
      var ringIdx = 2 + (b % 3);
      var base = pts[ringIdx][b];
      var ang = Math.atan2(base.y - impact.y, base.x - impact.x) + (b % 2 ? 0.32 : -0.32);
      var branch = [base, {
        x: base.x + Math.cos(ang) * (34 + (b * 13) % 46),
        y: base.y + Math.sin(ang) * (34 + (b * 13) % 46)
      }];
      drawPolylineProgress(branch, bp, 'rgba(255, 255, 255, 0.42)', 0.75);
    }

    var flashAlpha = Math.max(0, 1 - elapsed / 140);
    if (flashAlpha > 0) {
      var grad = ctx.createRadialGradient(impact.x, impact.y, 0, impact.x, impact.y, 110);
      grad.addColorStop(0, 'rgba(255, 255, 255, ' + (0.9 * flashAlpha).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(impact.x - 110, impact.y - 110, 220, 220);
    }
    ctx.restore();
  }

  function drawShards(elapsed) {
    var sinceBreak = elapsed - CRACK_MS;
    ctx.save();
    for (var i = 0; i < shards.length; i++) {
      var sh = shards[i];
      var local = Math.max(0, (sinceBreak - sh.delay) / 1000);
      var alpha = Math.max(0, Math.min(1, 1 - Math.max(0, local - 0.5) / 1.05));
      if (alpha <= 0.01) continue;

      ctx.save();
      ctx.translate(sh.cx + sh.vx * local, sh.cy + sh.vy * local + 0.5 * GRAVITY * local * local);
      ctx.rotate(sh.vr * local);
      ctx.translate(-sh.cx, -sh.cy);

      ctx.beginPath();
      ctx.moveTo(sh.poly[0].x, sh.poly[0].y);
      for (var p = 1; p < sh.poly.length; p++) ctx.lineTo(sh.poly[p].x, sh.poly[p].y);
      ctx.closePath();

      ctx.fillStyle = 'rgba(228, 234, 246, ' + (sh.tint * alpha).toFixed(3) + ')';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, ' + (sh.edge * alpha).toFixed(3) + ')';
      ctx.lineWidth = 1;
      ctx.stroke();

      if (sh.poly.length === 4) {
        ctx.beginPath();
        ctx.moveTo(sh.poly[0].x, sh.poly[0].y);
        ctx.lineTo(sh.poly[1].x, sh.poly[1].y);
        ctx.strokeStyle = 'rgba(255, 255, 255, ' + (0.32 * alpha).toFixed(3) + ')';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  /* ---------- Sequence ---------- */

  function finish() {
    if (phase === 'done') return;
    phase = 'done';
    if (raf) {
      window.cancelAnimationFrame(raf);
      raf = 0;
    }
    ctx.clearRect(0, 0, W, H);
    veil.classList.add('is-gone', 'is-cleared');
    if (window.VantaIntro) {
      window.VantaIntro.reveal();
      window.setTimeout(function () { window.VantaIntro.finish(); }, 1550);
    }
  }

  function frame(now) {
    if (phase !== 'cracking' && phase !== 'shattering') {
      raf = 0;
      return;
    }
    var elapsed = now - startAt;
    ctx.clearRect(0, 0, W, H);

    if (phase === 'cracking') {
      drawCracks(elapsed);
      if (elapsed >= CRACK_MS) {
        phase = 'shattering';
        if (pane) pane.style.opacity = '0';
        veil.classList.add('is-cleared');
        if (flash) {
          flash.classList.add('is-flashing');
          window.setTimeout(function () { flash.classList.remove('is-flashing'); }, 400);
        }
        if (window.VantaIntro) window.VantaIntro.reveal();
      }
    } else {
      drawShards(elapsed);
      if (elapsed >= CRACK_MS + FALL_MS) {
        finish();
        return;
      }
    }
    raf = window.requestAnimationFrame(frame);
  }

  function start() {
    if (phase !== 'intact') return;
    if (autoTimer) {
      window.clearTimeout(autoTimer);
      autoTimer = 0;
    }
    buildFracture();
    phase = 'cracking';
    startAt = performance.now();
    if (hint) hint.style.opacity = '0';
    raf = window.requestAnimationFrame(frame);
    window.setTimeout(function () {
      if (phase !== 'done') finish();
    }, 3400);
  }

  function replay() {
    if (REDUCED) return;
    if (raf) {
      window.cancelAnimationFrame(raf);
      raf = 0;
    }
    if (window.VantaIntro) window.VantaIntro.hide();
    veil.classList.remove('is-gone', 'is-cleared');
    if (pane) pane.style.opacity = '';
    if (hint) hint.style.opacity = '';
    phase = 'intact';
    start();
  }

  if (REDUCED) {
    veil.classList.add('is-gone', 'is-cleared');
    if (window.VantaIntro) {
      window.VantaIntro.reveal();
      window.VantaIntro.finish();
    }
  } else {
    veil.addEventListener('click', start);
    document.addEventListener('keydown', function (ev) {
      if (phase === 'intact' && (ev.code === 'Space' || ev.code === 'Enter')) {
        ev.preventDefault();
        start();
      }
    });
    autoTimer = window.setTimeout(start, AUTO_MS);
  }

  if (replayBtn) replayBtn.addEventListener('click', replay);
})();
