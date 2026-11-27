/* ==========================================================================
   Impact globe — dotted orthographic Earth on <canvas>
   Uses d3 (geoPath for rasterising land, geoInterpolate for arcs)
   ========================================================================== */
(function () {
  'use strict';

  var D2R = Math.PI / 180;
  var LIME = '212,255,58';
  var INK = '233,232,227';
  var LAND_URL = 'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/land-110m.json';

  // Places where the work had impact (from bonfocchi.com)
  var CITIES = [
    { name: 'Lisbon', ja: 'リスボン', lat: 38.72, lon: -9.14, home: true },
    { name: 'Copenhagen', ja: 'コペンハーゲン', lat: 55.68, lon: 12.57 },
    { name: 'London', ja: 'ロンドン', lat: 51.51, lon: -0.13 },
    { name: 'Amsterdam', ja: 'アムステルダム', lat: 52.37, lon: 4.90 },
    { name: 'Chicago', ja: 'シカゴ', lat: 41.88, lon: -87.63 },
    { name: 'Philadelphia', ja: 'フィラデルフィア', lat: 39.95, lon: -75.16 },
    { name: 'Ventura, CA', ja: 'ベンチュラ、CA', lat: 34.28, lon: -119.30 },
    { name: 'Los Altos, CA', ja: 'ロスアルトス、CA', lat: 37.39, lon: -122.11 },
    { name: 'Salvador', ja: 'サルバドール', lat: -12.97, lon: -38.51 },
    { name: 'Florianópolis', ja: 'フロリアノーポリス', lat: -27.60, lon: -48.55 },
    { name: 'Tokyo', ja: '東京', lat: 35.68, lon: 139.69 },
    { name: 'Myanmar', ja: 'ミャンマー', lat: 16.87, lon: 96.20 },
    { name: 'Da Nang', ja: 'ダナン', lat: 16.05, lon: 108.20 }
  ];

  // Display names follow the page language (<html lang="ja"> → Japanese)
  var LANG = (document.documentElement.lang || 'en').toLowerCase().slice(0, 2);
  function cityName(c) { return LANG === 'ja' && c.ja ? c.ja : c.name; }

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function norm180(x) { return ((x % 360) + 540) % 360 - 180; }
  function easeInOut(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
  function fmtCoord(lat, lon) {
    return Math.abs(lat).toFixed(2) + '°' + (lat >= 0 ? 'N' : 'S') + ' ' +
           Math.abs(lon).toFixed(2) + '°' + (lon >= 0 ? 'E' : 'W');
  }

  /* ---------- Land → dot field (shared between globes) ---------- */
  var landPromise = null;
  function loadLand() {
    if (!landPromise) {
      landPromise = fetch(LAND_URL)
        .then(function (r) { if (!r.ok) throw new Error('land'); return r.json(); })
        .then(function (topo) { return window.topojson.feature(topo, topo.objects.land); })
        .catch(function () { return null; });
    }
    return landPromise;
  }

  var dotCache = {};
  function landDots(step) {
    if (dotCache[step]) return dotCache[step];
    dotCache[step] = loadLand().then(function (land) {
      if (!land || !window.d3) return null;
      var W = 1440, H = 720;
      var c = document.createElement('canvas');
      c.width = W; c.height = H;
      var ctx = c.getContext('2d', { willReadFrequently: true });
      var proj = d3.geoEquirectangular().scale(W / (2 * Math.PI)).translate([W / 2, H / 2]);
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      d3.geoPath(proj, ctx)(land);
      ctx.fill();
      var data = ctx.getImageData(0, 0, W, H).data;
      var lon = [], cp = [], sp = [];
      var row = 0;
      for (var lat = -82; lat <= 84; lat += step, row++) {
        var n = Math.max(1, Math.round(360 * Math.cos(lat * D2R) / step));
        var off = (row % 2) * 0.5;
        for (var i = 0; i < n; i++) {
          var lo = -180 + (i + off) * 360 / n;
          var x = Math.min(W - 1, Math.floor((lo + 180) / 360 * W));
          var y = Math.min(H - 1, Math.floor((90 - lat) / 180 * H));
          if (data[(y * W + x) * 4 + 3] > 110) {
            lon.push(lo * D2R); cp.push(Math.cos(lat * D2R)); sp.push(Math.sin(lat * D2R));
          }
        }
      }
      return { lon: Float32Array.from(lon), cp: Float32Array.from(cp), sp: Float32Array.from(sp), n: lon.length };
    });
    return dotCache[step];
  }

  /* ---------- Globe ---------- */
  function Globe(canvas, opts) {
    var o = this.o = Object.assign({
      mode: 'hero',          // 'hero' (spin + random arcs) | 'focus' (driven by focusTo)
      step: 1.6,             // dot spacing in degrees
      spin: 4,               // deg / second
      lambda: 20, phi: 24,   // initial view centre
      ring: true,            // HUD ring with ticks
      labelHome: true,
      labels: true,
      arcEvery: 2.3,
      backDots: true,
      onTarget: null,
      layout: function (w, h) { return { cx: w / 2, cy: h / 2, r: Math.min(w, h) * 0.4 }; }
    }, opts || {});

    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.lambda = o.lambda;
    this.phi = o.phi;
    this.reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.cities = CITIES.map(function (c, i) { return Object.assign({ seed: (i * 0.377) % 1 }, c); });
    this.dots = null;
    this.arcs = [];
    this.time = 0;
    this.nextArc = 0.8;
    this.alpha = this.reduce ? 1 : 0;
    this.spinOn = o.mode === 'hero';
    this.focus = null;
    this.target = null;
    this.hover = null;
    this.drag = null;
    this.vel = 0;
    this.tween = null;
    this.inView = true;
    this.paused = false;
    this.running = false;
    this.last = 0;
    this._frame = this._frame.bind(this);

    var self = this;
    landDots(o.step).then(function (d) { self.dots = d; self.redraw(); });

    this.resize();
    if ('ResizeObserver' in window) new ResizeObserver(function () { self.resize(); }).observe(canvas);
    else window.addEventListener('resize', function () { self.resize(); });

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) {
        self.inView = es[0].isIntersecting; self._sync();
      }, { rootMargin: '80px' }).observe(canvas);
    }
    document.addEventListener('visibilitychange', function () { self._sync(); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { self.redraw(); });

    this._bindPointer();

    if (this.reduce && o.mode === 'hero') {
      // Static constellation: every place linked back to Lisbon
      var home = this.cities[0];
      this.cities.slice(1).forEach(function (c) { self.addArc(home, c, { life: Infinity, instant: true }); });
    }
    this._sync();
  }

  Globe.prototype.setPaused = function (p) { if (p !== this.paused) { this.paused = p; this._sync(); } };

  Globe.prototype._sync = function () {
    var want = this.inView && !this.paused && !document.hidden;
    if (this.reduce) { if (want) this.redraw(); return; }
    if (want && !this.running) { this.running = true; this.last = 0; this.raf = requestAnimationFrame(this._frame); }
    else if (!want && this.running) { this.running = false; cancelAnimationFrame(this.raf); }
  };

  Globe.prototype.redraw = function () {
    if (this.running || this._pending) return;
    var self = this;
    this._pending = true;
    requestAnimationFrame(function () { self._pending = false; self._draw(); });
  };

  Globe.prototype.resize = function () {
    var w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = w; this.h = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var L = this.o.layout(w, h);
    this.cx = L.cx; this.cy = L.cy; this.r = L.r;
    this.redraw();
  };

  Globe.prototype.project = function (lon, lat, alt) {
    var l = (lon - this.lambda) * D2R, p = lat * D2R, p0 = this.phi * D2R;
    var cp = Math.cos(p), sp = Math.sin(p), cl = Math.cos(l);
    var ux = cp * Math.sin(l);
    var uy = Math.cos(p0) * sp - Math.sin(p0) * cp * cl;
    var uz = Math.sin(p0) * sp + Math.cos(p0) * cp * cl;
    var s = this.r * (1 + (alt || 0));
    return { x: this.cx + s * ux, y: this.cy - s * uy, z: uz, vis: uz > 0 || s * Math.sqrt(ux * ux + uy * uy) > this.r };
  };

  Globe.prototype.addArc = function (a, b, o) {
    o = o || {};
    var ip = d3.geoInterpolate([a.lon, a.lat], [b.lon, b.lat]);
    var dist = d3.geoDistance([a.lon, a.lat], [b.lon, b.lat]);
    var N = Math.max(18, Math.round(dist * 46));
    var pts = [];
    for (var i = 0; i <= N; i++) pts.push(ip(i / N));
    this.arcs.push({
      a: a, b: b, pts: pts,
      h: 0.04 + 0.3 * dist / Math.PI,
      born: o.instant ? -100 : this.time,
      dur: 0.9 + dist * 0.45,
      life: o.life || 6.5
    });
    if (this.arcs.length > 14) this.arcs.shift();
  };

  /* focus mode: f = {lon, lat, title, sub} or null for "worldwide" */
  Globe.prototype.focusTo = function (f) {
    var prev = this.focus;
    this.focus = f;
    if (!f) {
      this.spinOn = true; this.nextArc = 0.2; this.arcs = [];
      this.redraw(); return;
    }
    this.spinOn = false;
    if (prev && (prev.lon !== f.lon || prev.lat !== f.lat)) {
      this.arcs = [];
      this.addArc(prev, f, { life: Infinity, instant: this.reduce });
    } else if (!prev) {
      this.arcs = [];
    }
    var tl = f.lon, tp = clamp(f.lat * 0.72, -20, 38);
    if (this.reduce) { this.lambda = tl; this.phi = tp; this.redraw(); return; }
    this.tween = { l0: this.lambda, dl: norm180(tl - this.lambda), p0: this.phi, dp: tp - this.phi, t: 0, dur: 1.4 };
  };

  Globe.prototype._spawnArc = function () {
    var self = this;
    var vis = this.cities.filter(function (c) { return self.project(c.lon, c.lat, 0).z > 0.2; });
    if (vis.length < 2) return;
    var home = vis.filter(function (c) { return c.home; })[0];
    var a = home && Math.random() < 0.7 ? home : vis[Math.floor(Math.random() * vis.length)];
    var pool = vis.filter(function (c) { return c !== a && c !== self.target; });
    if (!pool.length) pool = vis.filter(function (c) { return c !== a; });
    var b = pool[Math.floor(Math.random() * pool.length)];
    this.addArc(a, b, { life: 6.5 });
    this.target = b;
    if (this.o.onTarget) this.o.onTarget(b);
  };

  Globe.prototype._frame = function (now) {
    if (!this.running) return;
    var dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0.016;
    this.last = now;
    this.time += dt;
    this._update(dt);
    this._draw();
    this.raf = requestAnimationFrame(this._frame);
  };

  Globe.prototype._update = function (dt) {
    if (this.dots && this.alpha < 1) this.alpha = Math.min(1, this.alpha + dt / 1.6);
    if (this.tween) {
      var tw = this.tween;
      tw.t += dt / tw.dur;
      var k = easeInOut(Math.min(1, tw.t));
      this.lambda = tw.l0 + tw.dl * k;
      this.phi = tw.p0 + tw.dp * k;
      if (tw.t >= 1) this.tween = null;
    } else if (!this.drag) {
      if (Math.abs(this.vel) > 0.05) { this.lambda -= this.vel * dt; this.vel *= Math.pow(0.05, dt); }
      if (this.spinOn) this.lambda -= this.o.spin * dt;
    }
    if (this.spinOn) {
      this.nextArc -= dt;
      if (this.nextArc <= 0) { this._spawnArc(); this.nextArc = this.o.arcEvery; }
    }
    var t = this.time;
    this.arcs = this.arcs.filter(function (a) { return t - a.born < a.life; });
  };

  /* ---------- Rendering ---------- */
  Globe.prototype._draw = function () {
    var ctx = this.ctx, cx = this.cx, cy = this.cy, r = this.r;
    if (!r) return;
    ctx.clearRect(0, 0, this.w, this.h);
    var g;

    // atmosphere glow
    g = ctx.createRadialGradient(cx, cy, r * 0.92, cx, cy, r * 1.32);
    g.addColorStop(0, 'rgba(' + LIME + ',0.075)');
    g.addColorStop(0.4, 'rgba(' + LIME + ',0.02)');
    g.addColorStop(1, 'rgba(' + LIME + ',0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, r * 1.32, 0, Math.PI * 2); ctx.fill();

    // sphere body
    g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.45, r * 0.05, cx, cy, r);
    g.addColorStop(0, 'rgba(30,33,38,0.96)');
    g.addColorStop(0.7, 'rgba(12,14,17,0.97)');
    g.addColorStop(1, 'rgba(7,8,10,0.98)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();

    this._drawGraticule();
    if (this.dots) this._drawDots();

    // rim
    ctx.strokeStyle = 'rgba(' + INK + ',0.2)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    // lit limb (top-left)
    ctx.strokeStyle = 'rgba(' + LIME + ',0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI * 1.05, Math.PI * 1.45); ctx.stroke();

    if (this.o.ring) this._drawRing();
    for (var i = 0; i < this.arcs.length; i++) this._drawArc(this.arcs[i]);
    this._drawMarkers();
    if (this.focus) this._drawReticle();
    if (this.o.labels) this._drawLabels();
  };

  Globe.prototype._drawGraticule = function () {
    var ctx = this.ctx;
    ctx.strokeStyle = 'rgba(' + INK + ',0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    var self = this;
    function line(getPt, n) {
      var pen = false;
      for (var i = 0; i <= n; i++) {
        var q = getPt(i / n), P = self.project(q[0], q[1], 0);
        if (P.z > 0) { if (pen) ctx.lineTo(P.x, P.y); else ctx.moveTo(P.x, P.y); pen = true; } else pen = false;
      }
    }
    for (var lat = -60; lat <= 60; lat += 30) line(function (t) { return [-180 + 360 * t, lat]; }, 90);
    for (var lon = -180; lon < 180; lon += 30) line(function (t) { return [lon, -80 + 160 * t]; }, 50);
    ctx.stroke();
  };

  Globe.prototype._drawDots = function () {
    var ctx = this.ctx, d = this.dots, n = d.n;
    if (!this._bx || this._bx.length !== n * 7) {
      this._bx = new Float32Array(n * 7); this._by = new Float32Array(n * 7); this._bs = new Float32Array(n * 7);
    }
    var bx = this._bx, by = this._by, bs = this._bs;
    var counts = [0, 0, 0, 0, 0, 0, 0];
    var p0 = this.phi * D2R, cP = Math.cos(p0), sP = Math.sin(p0), lam = this.lambda * D2R;
    var cx = this.cx, cy = this.cy, r = this.r;
    var base = clamp(r / 210, 0.9, 2.4);
    var back = this.o.backDots;
    for (var i = 0; i < n; i++) {
      var l = d.lon[i] - lam, cp = d.cp[i], sp = d.sp[i], cl = Math.cos(l);
      var z = sP * sp + cP * cp * cl;
      var b;
      if (z > 0) { b = Math.min(5, (z * 6) | 0); }
      else if (back && z < -0.15) { b = 6; }
      else continue;
      var x = cx + r * cp * Math.sin(l);
      var y = cy - r * (cP * sp - sP * cp * cl);
      var k = b * n + counts[b]++;
      bx[k] = x; by[k] = y; bs[k] = b === 6 ? base * 0.6 : base * (0.5 + 0.55 * z);
    }
    var a = this.alpha;
    for (b = 0; b < 7; b++) {
      var cnt = counts[b];
      if (!cnt) continue;
      var alpha = b === 6 ? 0.06 : 0.12 + 0.8 * Math.pow((b + 0.5) / 6, 0.85);
      ctx.fillStyle = 'rgba(' + INK + ',' + (alpha * a).toFixed(3) + ')';
      var off = b * n;
      for (var j = 0; j < cnt; j++) {
        var s = bs[off + j];
        ctx.fillRect(bx[off + j] - s / 2, by[off + j] - s / 2, s, s);
      }
    }
  };

  Globe.prototype._drawRing = function () {
    var ctx = this.ctx, r = this.r;
    var R1 = r * 1.075;
    ctx.save();
    ctx.translate(this.cx, this.cy);
    ctx.strokeStyle = 'rgba(' + INK + ',0.09)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, 0, R1, 0, Math.PI * 2); ctx.stroke();

    var rot = this.lambda * D2R;
    var minor = new Path2D(), major = new Path2D();
    for (var i = 0; i < 120; i++) {
      var ang = i * 3 * D2R + rot, c = Math.cos(ang), s = Math.sin(ang);
      var isMajor = i % 10 === 0, len = isMajor ? 10 : 4;
      var p = isMajor ? major : minor;
      p.moveTo(c * R1, s * R1); p.lineTo(c * (R1 + len), s * (R1 + len));
    }
    ctx.strokeStyle = 'rgba(' + INK + ',0.14)'; ctx.stroke(minor);
    ctx.strokeStyle = 'rgba(' + LIME + ',0.5)'; ctx.stroke(major);

    // counter-rotating brackets
    var R2 = r * 1.16, br = -this.time * 0.12;
    ctx.strokeStyle = 'rgba(' + LIME + ',0.4)';
    ctx.lineWidth = 1.2;
    for (var q = 0; q < 4; q++) {
      var a0 = br + q * Math.PI / 2;
      ctx.beginPath(); ctx.arc(0, 0, R2, a0 - 0.09, a0 + 0.09); ctx.stroke();
    }
    ctx.restore();
  };

  Globe.prototype._drawArc = function (arc) {
    var ctx = this.ctx;
    var age = this.time - arc.born;
    var p = easeOut(clamp(age / arc.dur, 0, 1));
    var fade = arc.life === Infinity ? 1 : 1 - clamp((age - (arc.life - 1.4)) / 1.4, 0, 1);
    if (fade <= 0) return;
    var N = arc.pts.length - 1, endF = p * N, end = Math.floor(endF);
    var pen = false, last = null, tail = [];
    ctx.beginPath();
    for (var i = 0; i <= end + 1 && i <= N; i++) {
      var t = Math.min(i, endF) / N;
      var q = i <= end ? arc.pts[i] : null;
      if (!q) {
        // interpolate fractional head
        var a = arc.pts[end], b = arc.pts[Math.min(N, end + 1)], f = endF - end;
        q = [a[0] + norm180(b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      }
      var P = this.project(q[0], q[1], arc.h * Math.sin(Math.PI * t));
      if (P.vis) { if (pen) ctx.lineTo(P.x, P.y); else ctx.moveTo(P.x, P.y); pen = true; last = P; }
      else pen = false;
      if (t > p - 0.12) tail.push(P.vis ? P : null);
    }
    ctx.strokeStyle = 'rgba(' + LIME + ',' + (0.5 * fade).toFixed(3) + ')';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    if (p < 1 && last) {
      // bright travelling segment + head
      ctx.beginPath(); pen = false;
      for (var k = 0; k < tail.length; k++) {
        var T = tail[k];
        if (T) { if (pen) ctx.lineTo(T.x, T.y); else ctx.moveTo(T.x, T.y); pen = true; } else pen = false;
      }
      ctx.strokeStyle = 'rgba(' + LIME + ',' + (0.95 * fade).toFixed(3) + ')';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = 'rgba(' + LIME + ',' + fade + ')';
      ctx.fillRect(last.x - 2.5, last.y - 2.5, 5, 5);
      var g = ctx.createRadialGradient(last.x, last.y, 0, last.x, last.y, 16);
      g.addColorStop(0, 'rgba(' + LIME + ',0.35)'); g.addColorStop(1, 'rgba(' + LIME + ',0)');
      ctx.fillStyle = g; ctx.fillRect(last.x - 16, last.y - 16, 32, 32);
    } else if (age - arc.dur < 1.2) {
      // impact ring on arrival
      var B = this.project(arc.b.lon, arc.b.lat, 0);
      if (B.z > 0) {
        var ph = clamp((age - arc.dur) / 1.2, 0, 1);
        ctx.strokeStyle = 'rgba(' + LIME + ',' + ((1 - ph) * 0.9 * fade).toFixed(3) + ')';
        ctx.lineWidth = 1;
        var rr = 4 + ph * 26;
        ctx.strokeRect(B.x - rr, B.y - rr, rr * 2, rr * 2);
      }
    }
  };

  Globe.prototype._drawMarkers = function () {
    var ctx = this.ctx, t = this.time;
    for (var i = 0; i < this.cities.length; i++) {
      var c = this.cities[i];
      var P = c._p = this.project(c.lon, c.lat, 0);
      if (P.z <= 0.02) continue;
      var a = Math.min(1, P.z * 3) * this.alpha;
      var s = c.home ? 6 : 4;
      ctx.fillStyle = 'rgba(' + LIME + ',' + a.toFixed(3) + ')';
      ctx.fillRect(P.x - s / 2, P.y - s / 2, s, s);
      if (c.home) {
        ctx.save();
        ctx.translate(P.x, P.y); ctx.rotate(t * 0.8);
        ctx.strokeStyle = 'rgba(' + LIME + ',' + (a * 0.85).toFixed(3) + ')';
        ctx.lineWidth = 1;
        ctx.strokeRect(-7, -7, 14, 14);
        ctx.restore();
      }
      if (!this.reduce) {
        var ph = (t * 0.55 + c.seed) % 1;
        ctx.strokeStyle = 'rgba(' + LIME + ',' + ((1 - ph) * 0.45 * a).toFixed(3) + ')';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(P.x, P.y, 3 + ph * 15, 0, Math.PI * 2); ctx.stroke();
      }
    }
  };

  Globe.prototype._drawReticle = function () {
    var f = this.focus, P = this.project(f.lon, f.lat, 0);
    if (P.z <= 0) return;
    var ctx = this.ctx, s = 16 + Math.sin(this.time * 3) * 2, k = 6;
    ctx.strokeStyle = 'rgba(' + LIME + ',0.95)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (q) {
      var x = P.x + q[0] * s, y = P.y + q[1] * s;
      ctx.moveTo(x - q[0] * k, y); ctx.lineTo(x, y); ctx.lineTo(x, y - q[1] * k);
    });
    ctx.stroke();
    ctx.fillStyle = 'rgba(' + LIME + ',1)';
    ctx.fillRect(P.x - 3, P.y - 3, 6, 6);
  };

  Globe.prototype._label = function (x, y, title, sub, a) {
    var ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = a;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '1.2px';
    var tf = '500 11px "Geist Mono", "Noto Sans JP", ui-monospace, monospace', sf = '400 10px "Geist Mono", "Noto Sans JP", ui-monospace, monospace';
    title = title.toUpperCase();
    ctx.font = tf; var tw = ctx.measureText(title).width;
    if (sub) { ctx.font = sf; tw = Math.max(tw, ctx.measureText(sub).width); }
    var dir = x + 30 + tw > this.w - 12 ? -1 : 1;
    var x1 = x + dir * 18, y1 = y - 18, x2 = x1 + dir * (tw + 12);
    ctx.strokeStyle = 'rgba(' + LIME + ',0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x1, y1); ctx.lineTo(x2, y1); ctx.stroke();
    ctx.textAlign = dir > 0 ? 'left' : 'right';
    ctx.shadowColor = 'rgba(0,0,0,0.9)'; ctx.shadowBlur = 6;
    ctx.font = tf; ctx.fillStyle = 'rgba(' + INK + ',1)';
    ctx.fillText(title, x1 + dir * 6, y1 - 7);
    if (sub) { ctx.font = sf; ctx.fillStyle = 'rgba(' + INK + ',0.55)'; ctx.fillText(sub, x1 + dir * 6, y1 + 14); }
    ctx.restore();
  };

  Globe.prototype._drawLabels = function () {
    var done = {}, self = this;
    function cityLabel(c, a) {
      if (!c || done[c.name]) return;
      var P = c._p || self.project(c.lon, c.lat, 0);
      if (P.z <= 0.18) return;
      done[c.name] = 1;
      self._label(P.x, P.y, cityName(c), fmtCoord(c.lat, c.lon), Math.min(1, (P.z - 0.18) * 4) * a * self.alpha);
    }
    if (this.focus) {
      var f = this.focus, P = this.project(f.lon, f.lat, 0);
      if (P.z > 0.15) this._label(P.x + 4, P.y - 4, f.title, f.sub, Math.min(1, (P.z - 0.15) * 4));
    }
    if (this.hover) cityLabel(this.hover, 1);
    if (this.o.labelHome) cityLabel(this.cities[0], 0.9);
    if (this.o.mode === 'hero' && this.target) cityLabel(this.target, 1);
  };

  /* ---------- Interaction ---------- */
  Globe.prototype._bindPointer = function () {
    var self = this, c = this.canvas;
    c.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      self.drag = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, moved: false };
      self.vel = 0;
    });
    window.addEventListener('pointermove', function (e) {
      var d = self.drag;
      if (d && e.pointerId === d.id) {
        var dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (!d.moved) {
          if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
          d.moved = true; self.tween = null; c.style.cursor = 'grabbing';
          try { c.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
        }
        var k = 1 / (self.r * D2R) * 0.9;
        self.lambda -= dx * k;
        self.phi = clamp(self.phi + dy * k, -55, 65);
        var now = performance.now();
        self.vel = (dx * k) / Math.max(0.008, (now - d.t) / 1000);
        d.x = e.clientX; d.y = e.clientY; d.t = now;
        self.redraw();
        return;
      }
      if (e.pointerType !== 'mouse' || !self.inView) return;
      var rect = c.getBoundingClientRect();
      var mx = e.clientX - rect.left, my = e.clientY - rect.top;
      var best = null;
      if (mx >= 0 && my >= 0 && mx <= rect.width && my <= rect.height) {
        var bd = 16;
        for (var i = 0; i < self.cities.length; i++) {
          var P = self.cities[i]._p;
          if (!P || P.z <= 0.1) continue;
          var dd = Math.hypot(P.x - mx, P.y - my);
          if (dd < bd) { bd = dd; best = self.cities[i]; }
        }
      }
      if (best !== self.hover) { self.hover = best; c.style.cursor = best ? 'crosshair' : ''; self.redraw(); }
    }, { passive: true });
    function end(e) {
      var d = self.drag;
      if (d && e.pointerId === d.id) {
        if (performance.now() - d.t > 90 || !d.moved) self.vel = 0;
        self.vel = clamp(self.vel, -120, 120);
        self.drag = null; c.style.cursor = '';
      }
    }
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  window.BFGlobe = { Globe: Globe, CITIES: CITIES, fmtCoord: fmtCoord, cityName: cityName, lang: LANG };
})();
